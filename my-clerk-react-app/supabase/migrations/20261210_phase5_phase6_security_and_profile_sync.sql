-- Phase 5 & Phase 6 Security Hardening, Profile Persistence, and Recurring Delete Integrity
-- Reversible & non-destructive migration

-- 1. Scope category_budgets RLS policy strictly to authenticated role
DROP POLICY IF EXISTS category_budgets_owner_only ON public.category_budgets;
CREATE POLICY category_budgets_owner_only ON public.category_budgets
  AS PERMISSIVE FOR ALL TO authenticated
  USING (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK (user_id = (SELECT auth.jwt() ->> 'sub'));

-- 2. Revoke direct PostgREST RPC execution from internal SECURITY DEFINER trigger functions
REVOKE ALL ON FUNCTION public.record_recurring_amount_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_recurring_expense_created() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_recurring_transaction_after_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_recurring_payment_after_transaction_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_receipt_item_owner() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_receipt_owner() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_recurring_payment_ownership() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- 3. Restrict user-callable RPCs to authenticated role only (never anon / PUBLIC)
REVOKE ALL ON FUNCTION public.clear_user_financial_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_user_financial_data() TO authenticated;

REVOKE ALL ON FUNCTION public.complete_financial_document_cleanup(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_financial_document_cleanup(uuid[]) TO authenticated;

REVOKE ALL ON FUNCTION public.confirm_recurring_payment_change(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_recurring_payment_change(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_financial_transaction_with_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_financial_transaction_with_documents(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.import_recurring_payment_history(uuid, uuid, text, date, date, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_recurring_payment_history(uuid, uuid, text, date, date, numeric, numeric, text) TO authenticated;

REVOKE ALL ON FUNCTION public.queue_receipt_document_cleanup(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.queue_receipt_document_cleanup(uuid) TO authenticated;

-- 4. Safely extend user_profiles and financial_goals with persisted Phase 5/6 fields
ALTER TABLE public.financial_goals
  ADD COLUMN IF NOT EXISTS category_tag text NOT NULL DEFAULT 'Savings';

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS university text,
  ADD COLUMN IF NOT EXISTS semester text,
  ADD COLUMN IF NOT EXISTS opening_balance numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cycle_start_day smallint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS budget_period_mode text NOT NULL DEFAULT 'calendar',
  ADD COLUMN IF NOT EXISTS projected_budget_warning_pct numeric(5, 2) NOT NULL DEFAULT 80,
  ADD COLUMN IF NOT EXISTS projected_budget_overspend_pct numeric(5, 2) NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'light';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_profiles_opening_balance_check') THEN
    ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_opening_balance_check CHECK (opening_balance >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_profiles_cycle_start_day_check') THEN
    ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_cycle_start_day_check CHECK (cycle_start_day BETWEEN 1 AND 31);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_profiles_budget_period_mode_check') THEN
    ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_budget_period_mode_check CHECK (budget_period_mode IN ('calendar', 'custom'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_profiles_warning_pct_check') THEN
    ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_warning_pct_check CHECK (projected_budget_warning_pct >= 0 AND projected_budget_warning_pct <= 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_profiles_overspend_pct_check') THEN
    ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_overspend_pct_check CHECK (projected_budget_overspend_pct > projected_budget_warning_pct);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_profiles_theme_check') THEN
    ALTER TABLE public.user_profiles ADD CONSTRAINT user_profiles_theme_check CHECK (theme IN ('light', 'dark'));
  END IF;
END $$;

-- 5. Keep recurring_expenses & recurring_expense_payments consistent if a linked transaction is deleted
CREATE OR REPLACE FUNCTION public.delete_financial_transaction_with_documents(p_transaction_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  owner_id text;
  tx_row public.transactions%ROWTYPE;
  payment_row public.recurring_expense_payments%ROWTYPE;
  rule_row public.recurring_expenses%ROWTYPE;
  has_newer_payment boolean;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated Clerk subject is required';
  END IF;

  SELECT * INTO tx_row
  FROM public.transactions
  WHERE transaction_id = p_transaction_id AND user_id = owner_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT * INTO payment_row
  FROM public.recurring_expense_payments p
  WHERE p.transaction_id = p_transaction_id AND p.user_id = owner_id
  FOR UPDATE;

  IF FOUND AND payment_row.recurring_id IS NOT NULL THEN
    SELECT * INTO rule_row
    FROM public.recurring_expenses r
    WHERE r.recurring_id = payment_row.recurring_id AND r.user_id = owner_id
    FOR UPDATE;

    IF FOUND THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.recurring_expense_payments p2
        WHERE p2.user_id = owner_id
          AND p2.recurring_id = rule_row.recurring_id
          AND p2.payment_id <> payment_row.payment_id
          AND (p2.due_date > payment_row.due_date OR p2.created_at > payment_row.created_at)
      ) INTO has_newer_payment;

      IF payment_row.confirmation_decision = 'pending' THEN
        DELETE FROM public.recurring_expense_payments
        WHERE payment_id = payment_row.payment_id AND user_id = owner_id;
      END IF;

      UPDATE public.recurring_expenses
      SET
        status = CASE
          WHEN status = 'confirmation_needed' AND pending_transaction_id = p_transaction_id THEN 'active'
          ELSE status
        END,
        pending_amount = CASE WHEN pending_transaction_id = p_transaction_id THEN NULL ELSE pending_amount END,
        pending_date = CASE WHEN pending_transaction_id = p_transaction_id THEN NULL ELSE pending_date END,
        pending_transaction_id = CASE WHEN pending_transaction_id = p_transaction_id THEN NULL ELSE pending_transaction_id END,
        next_due_date = CASE
          WHEN NOT has_newer_payment AND payment_row.confirmation_decision = 'pending' THEN payment_row.due_date
          ELSE next_due_date
        END,
        last_payment_date = CASE
          WHEN NOT has_newer_payment AND payment_row.confirmation_decision = 'pending' THEN (
            SELECT max(p3.payment_date)
            FROM public.recurring_expense_payments p3
            WHERE p3.user_id = owner_id AND p3.recurring_id = rule_row.recurring_id
          )
          ELSE last_payment_date
        END
      WHERE recurring_id = rule_row.recurring_id AND user_id = owner_id;
    END IF;
  END IF;

  INSERT INTO public.financial_document_cleanup_queue (user_id, storage_path)
  SELECT owner_id, r.storage_path
  FROM public.receipts r
  WHERE r.user_id = owner_id AND r.transaction_id = p_transaction_id
  ON CONFLICT (user_id, storage_path) DO NOTHING;

  DELETE FROM public.receipt_items i
  USING public.receipts r
  WHERE i.receipt_id = r.receipt_id
    AND i.user_id = owner_id
    AND r.user_id = owner_id
    AND r.transaction_id = p_transaction_id;

  DELETE FROM public.receipts
  WHERE user_id = owner_id AND transaction_id = p_transaction_id;

  DELETE FROM public.transactions
  WHERE transaction_id = p_transaction_id AND user_id = owner_id;
END
$function$;

REVOKE ALL ON FUNCTION public.delete_financial_transaction_with_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_financial_transaction_with_documents(uuid) TO authenticated;

-- 6. Reset ledger opening_balance in clear_user_financial_data while preserving profile identity & preferences
CREATE OR REPLACE FUNCTION public.clear_user_financial_data()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  owner_id text;
BEGIN
  owner_id := auth.jwt() ->> 'sub';
  IF owner_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated Clerk subject is required';
  END IF;

  INSERT INTO public.financial_document_cleanup_queue (user_id, storage_path)
  SELECT owner_id, r.storage_path
  FROM public.receipts r
  WHERE r.user_id = owner_id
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

  UPDATE public.user_profiles
  SET opening_balance = 0, updated_at = now()
  WHERE clerk_user_id = owner_id;
END
$function$;

REVOKE ALL ON FUNCTION public.clear_user_financial_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_user_financial_data() TO authenticated;
