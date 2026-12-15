-- Phase 6 Performance Optimization: RLS initPlan scalar subselects & covering FK indexes
-- Safe, additive, and reversible migration

-- 1. Evaluate (SELECT auth.jwt()) once per statement across all 14 public RLS policies
ALTER POLICY profile_owner_only ON public.user_profiles
  USING (clerk_user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (clerk_user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY categories_owner_only ON public.categories
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY budgets_owner_only ON public.budgets
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY category_budgets_owner_only ON public.category_budgets
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY transactions_owner_only ON public.transactions
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY recurring_expenses_owner_only ON public.recurring_expenses
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY recurring_expense_payments_owner_only ON public.recurring_expense_payments
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY recurring_history_owner_only ON public.recurring_expense_history
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY recurring_suggestions_owner_only ON public.recurring_expense_suggestions
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY receipts_owner_only ON public.receipts
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY receipt_items_owner_only ON public.receipt_items
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY financial_goals_owner_only ON public.financial_goals
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY financial_goal_contributions_owner_only ON public.financial_goal_contributions
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'))
  WITH CHECK (user_id = ((SELECT auth.jwt()) ->> 'sub'));

ALTER POLICY financial_document_cleanup_queue_owner_select ON public.financial_document_cleanup_queue
  USING (user_id = ((SELECT auth.jwt()) ->> 'sub'));

-- 2. Add covering indexes for all unindexed foreign keys
CREATE INDEX IF NOT EXISTS idx_category_budgets_category_user
  ON public.category_budgets (category_id, user_id);

CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt_id
  ON public.receipt_items (receipt_id);

CREATE INDEX IF NOT EXISTS idx_receipts_tx_user
  ON public.receipts (transaction_id, user_id);

CREATE INDEX IF NOT EXISTS idx_recurring_history_recurring_user
  ON public.recurring_expense_history (recurring_id, user_id);

CREATE INDEX IF NOT EXISTS idx_recurring_payments_recurring_id
  ON public.recurring_expense_payments (recurring_id);

CREATE INDEX IF NOT EXISTS idx_recurring_suggestions_recurring_user
  ON public.recurring_expense_suggestions (recurring_id, user_id);

CREATE INDEX IF NOT EXISTS idx_recurring_expenses_category_user
  ON public.recurring_expenses (category_id, user_id);

CREATE INDEX IF NOT EXISTS idx_transactions_category_user
  ON public.transactions (category_id, user_id);

CREATE INDEX IF NOT EXISTS idx_transactions_recurring_user
  ON public.transactions (recurring_expense_id, user_id);
