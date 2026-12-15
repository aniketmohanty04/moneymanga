-- Phase 5/6: recurring cycle persistence, immutable payment history, receipt
-- documents, UPI-reference uniqueness, and an authenticated ledger clear RPC.
-- Run only after reviewing the duplicate-reference preflight below.

-- The existing recurring_expenses table already provides recurring_id,
-- merchant, expected_amount, frequency, category_id, and next_due_date. Add
-- the auxiliary fields the existing UI and Phase 6 workflows model.
ALTER TABLE public.recurring_expenses
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS last_payment_date date,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS billing_day smallint,
  ADD COLUMN IF NOT EXISTS billing_month smallint,
  ADD COLUMN IF NOT EXISTS pending_amount numeric,
  ADD COLUMN IF NOT EXISTS pending_date date,
  ADD COLUMN IF NOT EXISTS pending_transaction_id uuid,
  ADD COLUMN IF NOT EXISTS overdue_confirmed_through date,
  ADD COLUMN IF NOT EXISTS legacy_local_id text,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS recurring_due_date date,
  ADD COLUMN IF NOT EXISTS legacy_local_id text,
  ADD COLUMN IF NOT EXISTS submission_id uuid;

ALTER TABLE public.recurring_expense_history
  ADD COLUMN IF NOT EXISTS legacy_local_id text;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.transactions WHERE amount <= 0) THEN
    RAISE EXCEPTION 'Transactions contain non-positive amounts. Review those rows before enabling the positive amount constraint.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_amount_positive_check' AND conrelid = 'public.transactions'::regclass) THEN
    ALTER TABLE public.transactions ADD CONSTRAINT transactions_amount_positive_check CHECK (amount > 0);
  END IF;
END $$;

UPDATE public.recurring_expenses
SET billing_day = COALESCE(billing_day, EXTRACT(day FROM next_due_date)::smallint),
    billing_month = COALESCE(billing_month, EXTRACT(month FROM next_due_date)::smallint)
WHERE billing_day IS NULL OR billing_month IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_expenses_frequency_check' AND conrelid = 'public.recurring_expenses'::regclass) THEN
    ALTER TABLE public.recurring_expenses ADD CONSTRAINT recurring_expenses_frequency_check
      CHECK (lower(frequency) IN ('weekly', 'monthly', 'yearly'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_expenses_expected_amount_check' AND conrelid = 'public.recurring_expenses'::regclass) THEN
    ALTER TABLE public.recurring_expenses ADD CONSTRAINT recurring_expenses_expected_amount_check
      CHECK (expected_amount > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_expenses_pending_amount_check' AND conrelid = 'public.recurring_expenses'::regclass) THEN
    ALTER TABLE public.recurring_expenses ADD CONSTRAINT recurring_expenses_pending_amount_check
      CHECK (pending_amount IS NULL OR pending_amount > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_expenses_status_check' AND conrelid = 'public.recurring_expenses'::regclass) THEN
    ALTER TABLE public.recurring_expenses ADD CONSTRAINT recurring_expenses_status_check
      CHECK (status IN ('active', 'confirmation_needed', 'paused', 'cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_expenses_billing_day_check' AND conrelid = 'public.recurring_expenses'::regclass) THEN
    ALTER TABLE public.recurring_expenses ADD CONSTRAINT recurring_expenses_billing_day_check
      CHECK (billing_day IS NULL OR billing_day BETWEEN 1 AND 31);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_expenses_billing_month_check' AND conrelid = 'public.recurring_expenses'::regclass) THEN
    ALTER TABLE public.recurring_expenses ADD CONSTRAINT recurring_expenses_billing_month_check
      CHECK (billing_month IS NULL OR billing_month BETWEEN 1 AND 12);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_expenses_payment_method_check' AND conrelid = 'public.recurring_expenses'::regclass) THEN
    ALTER TABLE public.recurring_expenses ADD CONSTRAINT recurring_expenses_payment_method_check
      CHECK (payment_method IS NULL OR payment_method = ANY (ARRAY['UPI - PhonePe','UPI - GPay','UPI - Paytm','Debit Card','Bank Transfer','Cash']::text[]));
  END IF;
END $$;

-- Every future baseline change receives one immutable amount-history row,
-- including edits made outside the current React page.
CREATE OR REPLACE FUNCTION public.record_recurring_amount_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text;
BEGIN
  IF NEW.expected_amount IS DISTINCT FROM OLD.expected_amount THEN
    owner_id := auth.jwt() ->> 'sub';
    IF owner_id IS NULL OR owner_id IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'Recurring rule owner does not match the authenticated user';
    END IF;
    INSERT INTO public.recurring_expense_history (
      user_id, recurring_id, old_amount, new_amount, effective_from, confirmed_at
    ) VALUES (
      NEW.user_id, NEW.recurring_id, OLD.expected_amount, NEW.expected_amount, CURRENT_DATE, now()
    );
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS recurring_expenses_record_amount_change ON public.recurring_expenses;
CREATE TRIGGER recurring_expenses_record_amount_change
  BEFORE UPDATE OF expected_amount ON public.recurring_expenses
  FOR EACH ROW EXECUTE FUNCTION public.record_recurring_amount_change();

CREATE OR REPLACE FUNCTION public.record_recurring_expense_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL OR owner_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'Recurring rule owner does not match the authenticated user';
  END IF;
  INSERT INTO public.recurring_expense_history (
    user_id, recurring_id, old_amount, new_amount, effective_from, confirmed_at, legacy_local_id
  ) VALUES (
    NEW.user_id, NEW.recurring_id, NEW.expected_amount, NEW.expected_amount, CURRENT_DATE, now(),
    CASE WHEN NEW.legacy_local_id IS NULL THEN NULL ELSE NEW.legacy_local_id || ':initial' END
  );
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS recurring_expenses_record_initial_history ON public.recurring_expenses;
CREATE TRIGGER recurring_expenses_record_initial_history
  AFTER INSERT ON public.recurring_expenses
  FOR EACH ROW EXECUTE FUNCTION public.record_recurring_expense_created();

ALTER TABLE public.recurring_expenses ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.recurring_expenses TO authenticated;
DROP POLICY IF EXISTS recurring_expenses_owner_only ON public.recurring_expenses;
CREATE POLICY recurring_expenses_owner_only ON public.recurring_expenses
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK (user_id = (SELECT auth.jwt() ->> 'sub'));

-- Preserve actual payments independently of rule lifetime and transaction
-- deletion. A single transaction can be recorded only once.
CREATE TABLE IF NOT EXISTS public.recurring_expense_payments (
  payment_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  recurring_id uuid,
  transaction_id uuid UNIQUE,
  merchant_snapshot text NOT NULL,
  due_date date NOT NULL,
  payment_date date NOT NULL,
  expected_amount numeric NOT NULL CHECK (expected_amount > 0),
  actual_amount numeric NOT NULL CHECK (actual_amount > 0),
  variance numeric NOT NULL,
  confirmation_decision text NOT NULL DEFAULT 'pending'
    CHECK (confirmation_decision IN ('pending', 'matched', 'manual', 'confirmed_new', 'kept_existing')),
  idempotency_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recurring_expense_payments_variance_check
    CHECK (variance = actual_amount - expected_amount),
  CONSTRAINT recurring_expense_payments_recurring_fkey
    FOREIGN KEY (recurring_id) REFERENCES public.recurring_expenses(recurring_id) ON DELETE SET NULL,
  CONSTRAINT recurring_expense_payments_transaction_fkey
    FOREIGN KEY (transaction_id) REFERENCES public.transactions(transaction_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS recurring_expense_payments_owner_date_idx
  ON public.recurring_expense_payments(user_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS recurring_expense_payments_rule_due_idx
  ON public.recurring_expense_payments(user_id, recurring_id, due_date);
ALTER TABLE public.recurring_expense_payments
  ADD COLUMN IF NOT EXISTS legacy_local_id text;
CREATE UNIQUE INDEX IF NOT EXISTS recurring_expenses_user_legacy_local_id_key
  ON public.recurring_expenses(user_id, legacy_local_id);
CREATE UNIQUE INDEX IF NOT EXISTS transactions_user_legacy_local_id_key
  ON public.transactions(user_id, legacy_local_id);
CREATE UNIQUE INDEX IF NOT EXISTS transactions_user_submission_id_key
  ON public.transactions(user_id, submission_id);
CREATE UNIQUE INDEX IF NOT EXISTS recurring_expense_history_user_legacy_local_id_key
  ON public.recurring_expense_history(user_id, legacy_local_id);
CREATE UNIQUE INDEX IF NOT EXISTS recurring_expense_payments_user_legacy_local_id_key
  ON public.recurring_expense_payments(user_id, legacy_local_id);
ALTER TABLE public.recurring_expense_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recurring_expense_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.recurring_expense_payments TO authenticated;
DROP POLICY IF EXISTS recurring_expense_payments_owner_only ON public.recurring_expense_payments;
CREATE POLICY recurring_expense_payments_owner_only ON public.recurring_expense_payments
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.jwt() ->> 'sub'))
;

-- Payment snapshots are created only by the transaction trigger and their
-- decision is changed only by the owner-checked confirmation RPC. Reject any
-- mismatched owner relationship even if a future grant is added accidentally.
CREATE OR REPLACE FUNCTION public.validate_recurring_payment_ownership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL OR NEW.user_id IS DISTINCT FROM owner_id THEN
    RAISE EXCEPTION 'Recurring payment owner does not match the authenticated user';
  END IF;
  IF NEW.recurring_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.recurring_expenses r
    WHERE r.recurring_id = NEW.recurring_id AND r.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Recurring payment rule belongs to another user';
  END IF;
  IF NEW.transaction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.transactions t
    WHERE t.transaction_id = NEW.transaction_id AND t.user_id = NEW.user_id
      AND t.recurring_expense_id = NEW.recurring_id
  ) THEN
    RAISE EXCEPTION 'Recurring payment transaction belongs to another user or rule';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS recurring_expense_payments_owner_check ON public.recurring_expense_payments;
CREATE TRIGGER recurring_expense_payments_owner_check
  BEFORE INSERT OR UPDATE ON public.recurring_expense_payments
  FOR EACH ROW EXECUTE FUNCTION public.validate_recurring_payment_ownership();

-- The existing receipts table already supports many documents for one
-- transaction. Add only a timestamp; keep its existing relationship.
ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS receipts_owner_transaction_idx ON public.receipts(user_id, transaction_id);

-- Enforce that receipt and item metadata can only reference the same user's
-- transaction and receipt. Existing inconsistent rows stop the migration so
-- they can be reviewed instead of silently reassigned.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.receipts r
    LEFT JOIN public.transactions t ON t.transaction_id = r.transaction_id AND t.user_id = r.user_id
    WHERE t.transaction_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Receipts contain a transaction owned by a different or missing user; review before adding ownership constraints';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.receipt_items i
    LEFT JOIN public.receipts r ON r.receipt_id = i.receipt_id AND r.user_id = i.user_id
    WHERE r.receipt_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Receipt items contain a receipt owned by a different or missing user; review before adding ownership constraints';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS receipt_items_owner_receipt_idx
  ON public.receipt_items(user_id, receipt_id);

CREATE OR REPLACE FUNCTION public.validate_receipt_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL OR NEW.user_id IS DISTINCT FROM owner_id OR NOT EXISTS (
    SELECT 1 FROM public.transactions t WHERE t.transaction_id = NEW.transaction_id AND t.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Receipt transaction must belong to the authenticated user';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS receipts_owner_check ON public.receipts;
CREATE TRIGGER receipts_owner_check
  BEFORE INSERT OR UPDATE ON public.receipts
  FOR EACH ROW EXECUTE FUNCTION public.validate_receipt_owner();

CREATE OR REPLACE FUNCTION public.validate_receipt_item_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL OR NEW.user_id IS DISTINCT FROM owner_id OR NOT EXISTS (
    SELECT 1 FROM public.receipts r WHERE r.receipt_id = NEW.receipt_id AND r.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Receipt item must belong to the authenticated user receipt';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS receipt_items_owner_check ON public.receipt_items;
CREATE TRIGGER receipt_items_owner_check
  BEFORE INSERT OR UPDATE ON public.receipt_items
  FOR EACH ROW EXECUTE FUNCTION public.validate_receipt_item_owner();

-- There was no goal-contribution table in the inspected schema; provide the
-- ledger-owned child table the existing goals UI models locally.
CREATE TABLE IF NOT EXISTS public.financial_goal_contributions (
  contribution_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  goal_id uuid NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  contribution_date date NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS financial_goals_user_goal_id_key
  ON public.financial_goals(user_id, goal_id);
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.financial_goal_contributions c
    LEFT JOIN public.financial_goals g ON g.goal_id = c.goal_id AND g.user_id = c.user_id
    WHERE g.goal_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Goal contributions contain a goal owned by a different or missing user; review before adding ownership constraints';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_goal_contributions_user_goal_fkey' AND conrelid = 'public.financial_goal_contributions'::regclass) THEN
    ALTER TABLE public.financial_goal_contributions ADD CONSTRAINT financial_goal_contributions_user_goal_fkey
      FOREIGN KEY (user_id, goal_id) REFERENCES public.financial_goals(user_id, goal_id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS financial_goal_contributions_owner_goal_idx
  ON public.financial_goal_contributions(user_id, goal_id, contribution_date DESC);
ALTER TABLE public.financial_goal_contributions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.financial_goal_contributions TO authenticated;
DROP POLICY IF EXISTS financial_goal_contributions_owner_only ON public.financial_goal_contributions;
CREATE POLICY financial_goal_contributions_owner_only ON public.financial_goal_contributions
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK (user_id = (SELECT auth.jwt() ->> 'sub'));

-- Refuse the unique index if existing references collide. This preserves every
-- transaction and tells the operator to review collisions explicitly.
DO $$
DECLARE duplicate_count bigint;
BEGIN
  SELECT count(*) INTO duplicate_count FROM (
    SELECT user_id, lower(btrim(upi_ref))
    FROM public.transactions
    WHERE upi_ref IS NOT NULL AND btrim(upi_ref) <> ''
    GROUP BY user_id, lower(btrim(upi_ref))
    HAVING count(*) > 1
  ) duplicate_refs;
  IF duplicate_count > 0 THEN
    RAISE EXCEPTION 'Found % duplicate non-empty UPI references. Review these transactions before applying transactions_user_upi_ref_unique.', duplicate_count;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS transactions_user_upi_ref_unique
  ON public.transactions(user_id, lower(btrim(upi_ref)))
  WHERE upi_ref IS NOT NULL AND btrim(upi_ref) <> '';

CREATE INDEX IF NOT EXISTS transactions_recurring_expense_id_idx
  ON public.transactions(recurring_expense_id)
  WHERE recurring_expense_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.next_recurring_due_date(
  p_frequency text,
  p_due_date date,
  p_billing_day smallint,
  p_billing_month smallint
) RETURNS date
LANGUAGE plpgsql IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE anchor_day integer; target_month date; target_year integer; anchor_month integer; month_days integer;
BEGIN
  IF lower(p_frequency) = 'weekly' THEN RETURN p_due_date + 7; END IF;
  anchor_day := LEAST(31, GREATEST(1, COALESCE(p_billing_day, EXTRACT(day FROM p_due_date)::integer)));
  IF lower(p_frequency) = 'monthly' THEN
    target_month := (date_trunc('month', p_due_date)::date + INTERVAL '1 month')::date;
    month_days := EXTRACT(day FROM (target_month + INTERVAL '1 month - 1 day'))::integer;
    RETURN target_month + LEAST(anchor_day, month_days) - 1;
  END IF;
  IF lower(p_frequency) = 'yearly' THEN
    target_year := EXTRACT(year FROM p_due_date)::integer + 1;
    anchor_month := LEAST(12, GREATEST(1, COALESCE(p_billing_month, EXTRACT(month FROM p_due_date)::integer)));
    month_days := EXTRACT(day FROM (make_date(target_year, anchor_month, 1) + INTERVAL '1 month - 1 day'))::integer;
    RETURN make_date(target_year, anchor_month, LEAST(anchor_day, month_days));
  END IF;
  RAISE EXCEPTION 'Unsupported recurring frequency: %', p_frequency;
END $$;

CREATE OR REPLACE FUNCTION public.match_recurring_transaction_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE matched public.recurring_expenses%ROWTYPE; transaction_day date; tolerance integer;
BEGIN
  IF NEW.transaction_type <> 'EXPENSE' THEN
    IF NEW.recurring_expense_id IS NOT NULL OR NEW.recurring_due_date IS NOT NULL THEN
      RAISE EXCEPTION 'Only expense transactions can reference a recurring rule';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.recurring_expense_id IS NULL AND NEW.recurring_due_date IS NOT NULL THEN
    RAISE EXCEPTION 'A recurring due date requires a recurring expense rule';
  END IF;
  transaction_day := (NEW.transaction_date AT TIME ZONE 'UTC')::date;
  IF NEW.recurring_expense_id IS NULL AND nullif(btrim(NEW.merchant), '') IS NOT NULL THEN
    SELECT r.* INTO matched
    FROM public.recurring_expenses r
    WHERE r.user_id = NEW.user_id
      AND r.status = 'active'
      AND regexp_replace(lower(COALESCE(r.merchant, '')), '[^a-z0-9]', '', 'g') = regexp_replace(lower(NEW.merchant), '[^a-z0-9]', '', 'g')
      AND (NEW.category_id IS NULL OR r.category_id IS NULL OR r.category_id = NEW.category_id)
      AND transaction_day BETWEEN r.next_due_date - CASE lower(r.frequency) WHEN 'weekly' THEN 2 WHEN 'monthly' THEN 5 ELSE 7 END
        AND r.next_due_date + CASE lower(r.frequency) WHEN 'weekly' THEN 2 WHEN 'monthly' THEN 5 ELSE 7 END
      AND NOT EXISTS (
        SELECT 1 FROM public.recurring_expense_payments p
        WHERE p.user_id = r.user_id AND p.recurring_id = r.recurring_id AND p.due_date = r.next_due_date
      )
    ORDER BY abs(r.expected_amount - NEW.amount), abs(transaction_day - r.next_due_date)
    LIMIT 1
    FOR UPDATE OF r SKIP LOCKED;
    IF FOUND THEN
      NEW.recurring_expense_id := matched.recurring_id;
      NEW.recurring_due_date := matched.next_due_date;
    END IF;
  ELSIF NEW.recurring_expense_id IS NOT NULL THEN
    SELECT r.* INTO matched FROM public.recurring_expenses r
    WHERE r.recurring_id = NEW.recurring_expense_id AND r.user_id = NEW.user_id AND r.status IN ('active', 'confirmation_needed')
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Recurring rule is unavailable for this user'; END IF;
    IF NEW.recurring_due_date IS NULL THEN NEW.recurring_due_date := matched.next_due_date; END IF;
    IF NEW.recurring_due_date <> matched.next_due_date AND EXISTS (
      SELECT 1 FROM public.recurring_expense_payments p WHERE p.user_id = NEW.user_id AND p.recurring_id = matched.recurring_id AND p.due_date = NEW.recurring_due_date
    ) THEN
      RAISE EXCEPTION 'This recurring due date already has a confirmed payment';
    END IF;
    IF NEW.recurring_due_date <> matched.next_due_date THEN
      RAISE EXCEPTION 'The recurring due date changed before this payment was saved. Refresh and review the rule.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.recurring_expense_payments p WHERE p.user_id = NEW.user_id AND p.recurring_id = matched.recurring_id AND p.due_date = matched.next_due_date) THEN
      RAISE EXCEPTION 'This recurring due date already has a confirmed payment';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.record_recurring_transaction_after_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE rule public.recurring_expenses%ROWTYPE; due_day date; paid_day date; variance_amount numeric; next_day date; owner_id text;
BEGIN
  IF NEW.recurring_expense_id IS NULL OR NEW.transaction_type <> 'EXPENSE' THEN RETURN NEW; END IF;
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL OR owner_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'Transaction owner does not match the authenticated recurring-payment owner';
  END IF;
  SELECT r.* INTO rule FROM public.recurring_expenses r
  WHERE r.recurring_id = NEW.recurring_expense_id AND r.user_id = NEW.user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recurring rule ownership check failed'; END IF;
  due_day := COALESCE(NEW.recurring_due_date, rule.next_due_date);
  paid_day := (NEW.transaction_date AT TIME ZONE 'UTC')::date;
  variance_amount := NEW.amount - rule.expected_amount;
  next_day := public.next_recurring_due_date(rule.frequency, due_day, rule.billing_day, rule.billing_month);
  INSERT INTO public.recurring_expense_payments (
    user_id, recurring_id, transaction_id, merchant_snapshot, due_date, payment_date,
    expected_amount, actual_amount, variance, confirmation_decision
  ) VALUES (
    NEW.user_id, rule.recurring_id, NEW.transaction_id, rule.merchant, due_day, paid_day,
    rule.expected_amount, NEW.amount, variance_amount,
    CASE WHEN abs(variance_amount) > 0.01 THEN 'pending' ELSE 'matched' END
  );
  UPDATE public.recurring_expenses SET
    last_payment_date = paid_day,
    next_due_date = next_day,
    status = CASE WHEN abs(variance_amount) > 0.01 THEN 'confirmation_needed' ELSE status END,
    pending_amount = CASE WHEN abs(variance_amount) > 0.01 THEN NEW.amount ELSE NULL END,
    pending_date = CASE WHEN abs(variance_amount) > 0.01 THEN paid_day ELSE NULL END,
    pending_transaction_id = CASE WHEN abs(variance_amount) > 0.01 THEN NEW.transaction_id ELSE NULL END,
    overdue_confirmed_through = NULL
  WHERE recurring_id = rule.recurring_id AND user_id = NEW.user_id;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS transactions_match_recurring_before_insert ON public.transactions;
CREATE TRIGGER transactions_match_recurring_before_insert
  BEFORE INSERT ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.match_recurring_transaction_before_insert();
DROP TRIGGER IF EXISTS transactions_record_recurring_after_insert ON public.transactions;
CREATE TRIGGER transactions_record_recurring_after_insert
  AFTER INSERT ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.record_recurring_transaction_after_insert();

CREATE OR REPLACE FUNCTION public.protect_recurring_transaction_link()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.recurring_expense_id IS DISTINCT FROM OLD.recurring_expense_id OR NEW.recurring_due_date IS DISTINCT FROM OLD.recurring_due_date)
    AND EXISTS (SELECT 1 FROM public.recurring_expense_payments p WHERE p.transaction_id = OLD.transaction_id AND p.user_id = OLD.user_id) THEN
    RAISE EXCEPTION 'A transaction with recurring payment history cannot be relinked';
  END IF;
  IF NEW.transaction_type IS DISTINCT FROM OLD.transaction_type
    AND EXISTS (SELECT 1 FROM public.recurring_expense_payments p WHERE p.transaction_id = OLD.transaction_id AND p.user_id = OLD.user_id) THEN
    RAISE EXCEPTION 'A transaction with recurring payment history cannot be converted to another transaction type';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS transactions_protect_recurring_link ON public.transactions;
CREATE TRIGGER transactions_protect_recurring_link
  BEFORE UPDATE OF recurring_expense_id, recurring_due_date, transaction_type ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.protect_recurring_transaction_link();

CREATE OR REPLACE FUNCTION public.sync_recurring_payment_after_transaction_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text; payment_row public.recurring_expense_payments%ROWTYPE; paid_day date; new_variance numeric;
BEGIN
  IF NEW.recurring_expense_id IS NULL OR NEW.transaction_type <> 'EXPENSE' THEN RETURN NEW; END IF;
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL OR owner_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'Transaction owner does not match the authenticated recurring-payment owner';
  END IF;
  SELECT p.* INTO payment_row FROM public.recurring_expense_payments p
    WHERE p.transaction_id = NEW.transaction_id AND p.user_id = NEW.user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  paid_day := (NEW.transaction_date AT TIME ZONE 'UTC')::date;
  new_variance := NEW.amount - payment_row.expected_amount;
  UPDATE public.recurring_expense_payments SET
    merchant_snapshot = COALESCE(NEW.merchant, payment_row.merchant_snapshot),
    payment_date = paid_day,
    actual_amount = NEW.amount,
    variance = new_variance,
    confirmation_decision = CASE WHEN abs(new_variance) > 0.01 THEN 'pending' ELSE 'matched' END
    WHERE payment_id = payment_row.payment_id AND user_id = NEW.user_id;
  UPDATE public.recurring_expenses SET
    last_payment_date = paid_day,
    status = CASE WHEN abs(new_variance) > 0.01 THEN 'confirmation_needed'
      WHEN status = 'confirmation_needed' THEN 'active' ELSE status END,
    pending_amount = CASE WHEN abs(new_variance) > 0.01 THEN NEW.amount ELSE NULL END,
    pending_date = CASE WHEN abs(new_variance) > 0.01 THEN paid_day ELSE NULL END,
    pending_transaction_id = CASE WHEN abs(new_variance) > 0.01 THEN NEW.transaction_id ELSE NULL END
    WHERE recurring_id = payment_row.recurring_id AND user_id = NEW.user_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS transactions_sync_recurring_payment_after_update ON public.transactions;
CREATE TRIGGER transactions_sync_recurring_payment_after_update
  AFTER UPDATE OF amount, transaction_date, merchant ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.sync_recurring_payment_after_transaction_update();

CREATE OR REPLACE FUNCTION public.confirm_recurring_payment_change(p_payment_id uuid, p_decision text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text; payment_row public.recurring_expense_payments%ROWTYPE; rule public.recurring_expenses%ROWTYPE;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Authenticated Clerk subject is required'; END IF;
  IF p_decision NOT IN ('confirmed_new', 'kept_existing') THEN RAISE EXCEPTION 'Unsupported payment decision'; END IF;
  SELECT p.* INTO payment_row FROM public.recurring_expense_payments p
  WHERE p.payment_id = p_payment_id AND p.user_id = owner_id AND p.confirmation_decision = 'pending'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pending recurring payment was not found'; END IF;
  SELECT r.* INTO rule FROM public.recurring_expenses r
  WHERE r.recurring_id = payment_row.recurring_id AND r.user_id = owner_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recurring rule was not found'; END IF;
  UPDATE public.recurring_expense_payments SET confirmation_decision = p_decision
  WHERE payment_id = payment_row.payment_id AND user_id = owner_id;
  IF p_decision = 'confirmed_new' AND rule.expected_amount <> payment_row.actual_amount THEN
    UPDATE public.recurring_expenses SET expected_amount = payment_row.actual_amount
    WHERE recurring_id = rule.recurring_id AND user_id = owner_id;
  END IF;
  UPDATE public.recurring_expenses SET
    status = CASE WHEN rule.status IN ('paused', 'cancelled') THEN rule.status ELSE 'active' END,
    pending_amount = NULL, pending_date = NULL, pending_transaction_id = NULL
  WHERE recurring_id = rule.recurring_id AND user_id = owner_id;
END $$;
REVOKE ALL ON FUNCTION public.confirm_recurring_payment_change(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.confirm_recurring_payment_change(uuid, text) TO authenticated;

-- Guest-to-Clerk sync imports already-real payments as immutable snapshots.
-- It does not replay the recurring schedule because the guest rule already
-- contains its current next due date.
CREATE OR REPLACE FUNCTION public.import_recurring_payment_history(
  p_recurring_id uuid,
  p_transaction_id uuid,
  p_legacy_local_id text,
  p_due_date date,
  p_payment_date date,
  p_expected_amount numeric,
  p_actual_amount numeric,
  p_decision text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  owner_id text;
  rule public.recurring_expenses%ROWTYPE;
  tx public.transactions%ROWTYPE;
  saved_id uuid;
  actual_value numeric;
  paid_day date;
  decision_value text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Authenticated Clerk subject is required'; END IF;
  IF nullif(btrim(p_legacy_local_id), '') IS NULL THEN RAISE EXCEPTION 'A stable local payment id is required'; END IF;
  IF p_due_date IS NULL OR p_payment_date IS NULL OR p_expected_amount <= 0 OR p_actual_amount <= 0 THEN
    RAISE EXCEPTION 'Imported payment dates and amounts must be valid and positive';
  END IF;
  IF p_decision NOT IN ('pending', 'matched', 'manual', 'confirmed_new', 'kept_existing') THEN
    RAISE EXCEPTION 'Unsupported imported payment decision';
  END IF;
  SELECT p.payment_id INTO saved_id FROM public.recurring_expense_payments p
    WHERE p.user_id = owner_id AND p.legacy_local_id = p_legacy_local_id;
  IF saved_id IS NOT NULL THEN RETURN saved_id; END IF;

  SELECT r.* INTO rule FROM public.recurring_expenses r
    WHERE r.recurring_id = p_recurring_id AND r.user_id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recurring rule was not found for this account'; END IF;
  actual_value := p_actual_amount;
  paid_day := p_payment_date;
  IF p_transaction_id IS NOT NULL THEN
    SELECT t.* INTO tx FROM public.transactions t
      WHERE t.transaction_id = p_transaction_id AND t.user_id = owner_id FOR UPDATE;
    IF NOT FOUND OR tx.transaction_type <> 'EXPENSE' THEN RAISE EXCEPTION 'Imported payment transaction was not found for this account'; END IF;
    IF tx.recurring_expense_id IS NOT NULL AND tx.recurring_expense_id <> p_recurring_id THEN
      RAISE EXCEPTION 'Imported transaction is already linked to another recurring rule';
    END IF;
    actual_value := tx.amount;
    paid_day := (tx.transaction_date AT TIME ZONE 'UTC')::date;
  END IF;

  decision_value := CASE WHEN p_transaction_id IS NULL AND p_decision = 'pending' THEN 'manual' ELSE p_decision END;
  IF p_transaction_id IS NOT NULL THEN
    UPDATE public.transactions SET recurring_expense_id = p_recurring_id, recurring_due_date = p_due_date
      WHERE transaction_id = p_transaction_id AND user_id = owner_id;
  END IF;
  INSERT INTO public.recurring_expense_payments (
    user_id, recurring_id, transaction_id, merchant_snapshot, due_date, payment_date,
    expected_amount, actual_amount, variance, confirmation_decision, legacy_local_id
  ) VALUES (
    owner_id, p_recurring_id, p_transaction_id, rule.merchant, p_due_date, paid_day,
    p_expected_amount, actual_value, actual_value - p_expected_amount, decision_value, p_legacy_local_id
  ) ON CONFLICT (user_id, legacy_local_id) DO NOTHING RETURNING payment_id INTO saved_id;
  IF saved_id IS NULL THEN
    SELECT p.payment_id INTO saved_id FROM public.recurring_expense_payments p
      WHERE p.user_id = owner_id AND p.legacy_local_id = p_legacy_local_id;
  END IF;
  IF abs(actual_value - p_expected_amount) > 0.01 AND decision_value = 'pending' AND p_transaction_id IS NOT NULL THEN
    UPDATE public.recurring_expenses SET status = 'confirmation_needed', pending_amount = actual_value,
      pending_date = paid_day, pending_transaction_id = p_transaction_id
      WHERE recurring_id = p_recurring_id AND user_id = owner_id;
  END IF;
  RETURN saved_id;
END $$;
REVOKE ALL ON FUNCTION public.import_recurring_payment_history(uuid, uuid, text, date, date, numeric, numeric, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.import_recurring_payment_history(uuid, uuid, text, date, date, numeric, numeric, text) TO authenticated;

-- A private, per-user document folder in Storage. The first path segment must
-- equal the authenticated Clerk subject on every Storage operation.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('financial-documents', 'financial-documents', false, 10485760,
  ARRAY['image/jpeg','image/png','image/webp','application/pdf']::text[])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','application/pdf']::text[];

DROP POLICY IF EXISTS financial_documents_owner_select ON storage.objects;
CREATE POLICY financial_documents_owner_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'financial-documents' AND (storage.foldername(name))[1] = (SELECT auth.jwt() ->> 'sub'));
DROP POLICY IF EXISTS financial_documents_owner_insert ON storage.objects;
CREATE POLICY financial_documents_owner_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'financial-documents' AND (storage.foldername(name))[1] = (SELECT auth.jwt() ->> 'sub'));
DROP POLICY IF EXISTS financial_documents_owner_update ON storage.objects;
CREATE POLICY financial_documents_owner_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'financial-documents' AND (storage.foldername(name))[1] = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK (bucket_id = 'financial-documents' AND (storage.foldername(name))[1] = (SELECT auth.jwt() ->> 'sub'));
DROP POLICY IF EXISTS financial_documents_owner_delete ON storage.objects;
CREATE POLICY financial_documents_owner_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'financial-documents' AND (storage.foldername(name))[1] = (SELECT auth.jwt() ->> 'sub'));

-- The authenticated caller cannot choose a user id or provide deletion scope.
-- SECURITY DEFINER makes the multi-table delete atomic; every table predicate
-- is derived from the Clerk subject in the verified request JWT.
CREATE OR REPLACE FUNCTION public.clear_user_financial_data()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Authenticated Clerk subject is required'; END IF;
  DELETE FROM public.receipt_items WHERE user_id = owner_id;
  DELETE FROM public.receipts WHERE user_id = owner_id;
  DELETE FROM public.recurring_expense_payments WHERE user_id = owner_id;
  DELETE FROM public.recurring_expense_history WHERE user_id = owner_id;
  DELETE FROM public.recurring_expense_suggestions WHERE user_id = owner_id;
  DELETE FROM public.financial_goal_contributions WHERE user_id = owner_id;
  DELETE FROM public.transactions WHERE user_id = owner_id;
  DELETE FROM public.recurring_expenses WHERE user_id = owner_id;
  DELETE FROM public.category_budgets WHERE user_id = owner_id;
  DELETE FROM public.budgets WHERE user_id = owner_id;
  DELETE FROM public.financial_goals WHERE user_id = owner_id;
END $$;
REVOKE ALL ON FUNCTION public.clear_user_financial_data() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.clear_user_financial_data() TO authenticated;
