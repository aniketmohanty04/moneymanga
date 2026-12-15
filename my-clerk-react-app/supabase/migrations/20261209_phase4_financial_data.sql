-- Phase 4: persist transaction fields used by the current UI and category
-- budgets while keeping row ownership enforced by RLS.

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS upi_ref text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'transactions_payment_method_check'
      AND conrelid = 'public.transactions'::regclass
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_payment_method_check
      CHECK (
        payment_method IS NULL OR payment_method = ANY (
          ARRAY[
            'UPI - PhonePe',
            'UPI - GPay',
            'UPI - Paytm',
            'Debit Card',
            'Bank Transfer',
            'Cash'
          ]::text[]
        )
      );
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.category_budgets (
  category_budget_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  category_id uuid NOT NULL,
  period_start date NOT NULL,
  monthly_limit numeric NOT NULL CHECK (monthly_limit > 0),
  alert_threshold_pct integer NOT NULL DEFAULT 80
    CHECK (alert_threshold_pct BETWEEN 50 AND 99),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT category_budgets_period_start_check
    CHECK (EXTRACT(day FROM period_start) = 1),
  CONSTRAINT category_budgets_user_period_category_key
    UNIQUE (user_id, period_start, category_id),
  CONSTRAINT category_budgets_category_user_fkey
    FOREIGN KEY (category_id, user_id)
    REFERENCES public.categories(category_id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS category_budgets_user_period_idx
  ON public.category_budgets(user_id, period_start);

ALTER TABLE public.category_budgets ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.category_budgets TO authenticated;

DROP POLICY IF EXISTS category_budgets_owner_only ON public.category_budgets;
CREATE POLICY category_budgets_owner_only
  ON public.category_budgets
  FOR ALL
  USING (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK (user_id = (SELECT auth.jwt() ->> 'sub'));
