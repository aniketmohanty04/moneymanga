BEGIN;

-- Automatic transaction matching only links amounts that are close to the
-- expected recurring amount. Larger differences remain ordinary expenses
-- until the user explicitly links them to a recurring rule.
CREATE OR REPLACE FUNCTION public.match_recurring_transaction_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE matched public.recurring_expenses%ROWTYPE; transaction_day date;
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
      AND abs(r.expected_amount - NEW.amount) <= GREATEST(
        25::numeric,
        LEAST(500::numeric, round(LEAST(r.expected_amount, NEW.amount) * 0.15, 2))
      )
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
    WHERE r.recurring_id = NEW.recurring_expense_id
      AND r.user_id = NEW.user_id
      AND r.status IN ('active', 'confirmation_needed')
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Recurring rule is unavailable for this user'; END IF;
    IF NEW.recurring_due_date IS NULL THEN NEW.recurring_due_date := matched.next_due_date; END IF;
    IF NEW.recurring_due_date <> matched.next_due_date AND EXISTS (
      SELECT 1 FROM public.recurring_expense_payments p
      WHERE p.user_id = NEW.user_id AND p.recurring_id = matched.recurring_id AND p.due_date = NEW.recurring_due_date
    ) THEN
      RAISE EXCEPTION 'This recurring due date already has a confirmed payment';
    END IF;
    IF NEW.recurring_due_date <> matched.next_due_date THEN
      RAISE EXCEPTION 'The recurring due date changed before this payment was saved. Refresh and review the rule.';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.recurring_expense_payments p
      WHERE p.user_id = NEW.user_id AND p.recurring_id = matched.recurring_id AND p.due_date = matched.next_due_date
    ) THEN
      RAISE EXCEPTION 'This recurring due date already has a confirmed payment';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Keep Storage paths durably queued while PostgreSQL metadata is removed. The
-- queue lets a later retry finish file deletion if Storage is temporarily down.
CREATE TABLE IF NOT EXISTS public.financial_document_cleanup_queue (
  cleanup_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  storage_path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT financial_document_cleanup_queue_user_path_key UNIQUE (user_id, storage_path)
);
CREATE INDEX IF NOT EXISTS financial_document_cleanup_queue_owner_created_idx
  ON public.financial_document_cleanup_queue(user_id, created_at, cleanup_id);
ALTER TABLE public.financial_document_cleanup_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financial_document_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.financial_document_cleanup_queue TO authenticated;
DROP POLICY IF EXISTS financial_document_cleanup_queue_owner_select ON public.financial_document_cleanup_queue;
CREATE POLICY financial_document_cleanup_queue_owner_select
  ON public.financial_document_cleanup_queue FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE OR REPLACE FUNCTION public.delete_financial_transaction_with_documents(p_transaction_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Authenticated Clerk subject is required'; END IF;

  PERFORM 1 FROM public.transactions
  WHERE transaction_id = p_transaction_id AND user_id = owner_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.financial_document_cleanup_queue (user_id, storage_path)
  SELECT owner_id, r.storage_path
  FROM public.receipts r
  WHERE r.user_id = owner_id AND r.transaction_id = p_transaction_id
  ON CONFLICT (user_id, storage_path) DO NOTHING;

  DELETE FROM public.receipt_items i
  USING public.receipts r
  WHERE i.receipt_id = r.receipt_id AND i.user_id = owner_id
    AND r.user_id = owner_id AND r.transaction_id = p_transaction_id;
  DELETE FROM public.receipts
  WHERE user_id = owner_id AND transaction_id = p_transaction_id;
  DELETE FROM public.transactions
  WHERE transaction_id = p_transaction_id AND user_id = owner_id;
END $$;
REVOKE ALL ON FUNCTION public.delete_financial_transaction_with_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_financial_transaction_with_documents(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.queue_receipt_document_cleanup(p_receipt_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text; receipt_path text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Authenticated Clerk subject is required'; END IF;

  SELECT r.storage_path INTO receipt_path FROM public.receipts r
  WHERE r.receipt_id = p_receipt_id AND r.user_id = owner_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.financial_document_cleanup_queue (user_id, storage_path)
  VALUES (owner_id, receipt_path)
  ON CONFLICT (user_id, storage_path) DO NOTHING;
  DELETE FROM public.receipt_items WHERE user_id = owner_id AND receipt_id = p_receipt_id;
  DELETE FROM public.receipts WHERE user_id = owner_id AND receipt_id = p_receipt_id;
END $$;
REVOKE ALL ON FUNCTION public.queue_receipt_document_cleanup(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.queue_receipt_document_cleanup(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_financial_document_cleanup(p_cleanup_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner_id text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Authenticated Clerk subject is required'; END IF;
  IF p_cleanup_ids IS NULL OR cardinality(p_cleanup_ids) = 0 THEN RETURN; END IF;
  DELETE FROM public.financial_document_cleanup_queue
  WHERE user_id = owner_id AND cleanup_id = ANY (p_cleanup_ids);
END $$;
REVOKE ALL ON FUNCTION public.complete_financial_document_cleanup(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_financial_document_cleanup(uuid[]) TO authenticated;

-- Recreate the clear RPC so receipt paths are queued in the same transaction
-- that removes their metadata. A failed RPC leaves both metadata and files
-- untouched; a failed Storage cleanup leaves retryable queue rows.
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

  INSERT INTO public.financial_document_cleanup_queue (user_id, storage_path)
  SELECT owner_id, r.storage_path FROM public.receipts r WHERE r.user_id = owner_id
  ON CONFLICT (user_id, storage_path) DO NOTHING;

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
REVOKE ALL ON FUNCTION public.clear_user_financial_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_user_financial_data() TO authenticated;

COMMIT;
