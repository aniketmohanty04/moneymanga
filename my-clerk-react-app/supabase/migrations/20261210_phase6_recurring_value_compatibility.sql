-- The original recurring_expenses table had uppercase-only frequency/status
-- checks. The Phase 6 application and its database triggers use lowercase
-- values, so replace those legacy checks and normalize any existing rows.
BEGIN;

ALTER TABLE public.recurring_expenses
  DROP CONSTRAINT IF EXISTS recurring_expenses_frequency_check,
  DROP CONSTRAINT IF EXISTS recurring_expenses_status_check;

UPDATE public.recurring_expenses
SET frequency = lower(frequency),
    status = lower(status)
WHERE frequency <> lower(frequency)
   OR status <> lower(status);

ALTER TABLE public.recurring_expenses
  ALTER COLUMN status SET DEFAULT 'active',
  ADD CONSTRAINT recurring_expenses_frequency_check
    CHECK (frequency IN ('weekly', 'monthly', 'yearly')),
  ADD CONSTRAINT recurring_expenses_status_check
    CHECK (status IN ('active', 'confirmation_needed', 'paused', 'cancelled'));

COMMIT;
