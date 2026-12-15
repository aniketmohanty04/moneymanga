# MoneyManga Phase 5 and Phase 6 — File Map

This map describes the financial calculation work from Phase 5 and recurring-expense work from Phase 6. It records the implemented code, applied Supabase migrations, and verification limits for live authenticated operations.

## Phase 5: budget period and dashboard calculations

- `src/domain/financeCalculations.ts` — Shared, date-only budget period function and the pure calculation engine. It supports calendar months and custom monthly cycles, clamps short months to the saved anchor day, counts both endpoints, filters transactions to the selected period, and calculates income, expenses, reserve, remaining budget, daily safe-to-spend, utilization and variable-only projections.
- `src/domain/financeTypes.ts` — Types for budget periods, calculation results, risk availability and budget condition states.
- `src/domain/financeEngine.ts` — Builds the dashboard model from the shared calculation result. It computes category use and fixed/variable cumulative chart series from the same period transaction set.
- `src/domain/advisorEngine.ts` — Uses the calculation result and represents insufficient spending history without inventing a risk score.
- `src/domain/types.ts` — Shared application data types, including the selected budget-period preference, recurring records and transaction linkage/idempotency fields.
- `src/pages/SettingsPage.tsx` — Existing settings UI extended with calendar/custom cycle selection and a custom cycle day.
- `src/pages/DashboardPage.tsx` — Shows the selected period, separate balance and spendable-budget figures, accurate budget state messaging, risk availability and the existing ledger clear confirmation.
- `src/pages/AnalyticsPage.tsx` — Uses the budget utilization model and describes it against the spendable budget.
- `src/components/charts/RunwayChart.tsx` — Shows actual total, fixed and variable cumulative expenses; gives a clear empty state when there is no variable-spending history.
- `src/store/FinanceStoreContext.tsx` — Stores the period preference and reserve with the existing guest/account state and recomputes metrics after ledger changes.
- `src/domain/financeCalculations.test.mjs` — Covers the screenshot case, leap years, custom cycles, inclusive dates, period boundaries, no elapsed/remaining days, refunds, reserves, paise precision and projection behavior.

## Phase 6: recurring expenses, matching and documents

- `src/domain/recurringCalculations.ts` — Date-only recurring frequency arithmetic for weekly, monthly and yearly schedules; merchant normalization; due-state calculation; a deterministic amount tolerance for automatic matching; and selected-period obligation forecasting.
- `src/domain/recurringCalculations.test.mjs` — Covers end-of-month and leap-year schedules, normalized matching, paid-due exclusion, manual matching, overdue confirmation and forecasts.
- `src/domain/duplicateDetector.ts` — Deterministic exact-UPI and merchant/amount/date duplicate warnings. It flags possible duplicates for user review and never deletes or suppresses a payment.
- `src/domain/duplicateDetector.test.mjs` — Covers UPI reference matching, normalization, possible duplicate warnings, income exclusion and explicit keep-both behavior.
- `src/services/recurringExpenseService.ts` — Supabase reads and writes for recurring rules, payment snapshots, amount-change history, pause/resume, safe cancellation and manual overdue confirmation. It paginates rule and history reads, validates amounts/frequencies/dates/payment methods, and includes the selected first due date as required `effective_from` on inserts.
- `src/services/financialDataService.ts` — User-scoped transaction CRUD, mapping of recurring and submission IDs, UPI uniqueness errors, same-request retry recovery, paginated transaction/receipt reads, budget persistence, and atomic transaction/ledger deletion calls.
- `src/services/supabasePagination.ts` and `src/services/supabasePagination.test.mjs` — Fetch all Supabase result pages and fail on any page error instead of silently returning truncated ledger data.
- `src/services/financialDataService.test.mjs` — Regression tests for retrying the same submission, a concurrent retry whose uniqueness conflict is reported first by the UPI index, paginated Storage cleanup and stopping ledger clear when Storage deletion fails.
- `src/services/receiptService.ts` — Validates receipt files, stores them in a private user folder, writes receipt metadata/items, creates short-lived signed URLs, and processes durable per-user Storage cleanup queue entries in bounded batches.
- `src/pages/RecurringPage.tsx` — Connects the existing recurring screen to CRUD, actual payment entry, amount-variance decisions, payment history, due states, pause/resume/cancel and selected-period forecasts.
- `src/pages/ScannerPage.tsx` — Keeps the existing scanner workbench and adds duplicate review, attach-to-existing, explicit keep-both confirmation and stable retry IDs.
- `src/components/shared/TransactionFormModal.tsx` — Adds transaction references and supporting documents, duplicate actions and stable retry IDs to the existing manual-entry form.
- `src/store/FinanceStoreContext.tsx` — Coordinates guest and Clerk-backed state, recurring matching/history refresh, retry-safe transaction saves, guest-to-account import and clear-ledger cache handling.
- `src/pages/SettingsPage.tsx` and `src/pages/DashboardPage.tsx` — Describe the actual ledger clear scope, preserve Clerk identity and non-ledger preferences, and report success only after backend/cache steps succeed.
- `supabase/migrations/20261209_phase5_phase6_recurring_and_ledger.sql` — Prepared migration for recurring-rule fields and owner policy, immutable payment snapshots, transaction matching and history triggers, stable transaction idempotency, UPI uniqueness preflight, receipt ownership checks, private Storage policies, goal contributions and an authenticated owner-scoped ledger-clear RPC.
- `supabase/migrations/20261210_phase6_recurring_value_compatibility.sql` — Corrects legacy uppercase-only frequency/status checks to match the lowercase values written by the app and triggers, normalizes existing values, and sets the `active` status default. This corrective migration has been applied to Supabase.
- `supabase/migrations/20261210_phase6_data_integrity_fixes.sql` — Adds a bounded amount rule to automatic recurring matching; adds an owner-scoped cleanup queue and atomic RPCs for transaction-document deletion and ledger clearing, so failed Storage cleanup can be retried without deleting files before PostgreSQL confirms.
- `src/services/recurringExpenseService.test.mjs` — Covers required `effective_from` insert payload and the fallback that keeps a rule visible when its category row is unavailable.
- `src/services/errorMessage.ts` and `src/services/errorMessage.test.mjs` — Extract useful messages from both JavaScript `Error` objects and Supabase/PostgREST error objects, so backend failures are visible instead of collapsing to a generic toast; tests cover both shapes and the fallback.

## Existing schema inspected

The inspected Supabase project had `recurring_expenses`, `recurring_expense_history`, `recurring_expense_suggestions`, `transactions`, `receipts`, `receipt_items`, `budgets`, `category_budgets`, `financial_goals` and `user_profiles`. No `recurring_expense_subscriptions` table was present. The recurrence table was empty and had RLS enabled without an owner policy, so the screen's sample/guest state did not prove remote persistence. The existing receipt table supports multiple records per transaction, so this work reuses it rather than creating a competing document table.

The migration comment that described legacy `amount` and `category` fields was inaccurate. Read-only live PostgREST column checks on 10 December 2026 confirmed that `recurring_id`, `category_id`, `expected_amount`, `effective_from`, and the service's other required recurring fields exist; `amount` and `category` do not. No rename or compatibility migration is needed for those names. The live insert error separately confirmed `effective_from` is required, so the service now sends the selected first payment date.

The user ran the original Phase 6 migration in Supabase. A read-only catalog check on 10 December 2026 confirmed that all expected Phase 6 tables exist with RLS enabled; recurring rules, recurring history, receipts, receipt items, and goal contributions have owner policies; payment history is owner-readable with writes reserved for database functions/triggers; the private `financial-documents` bucket and owner-folder Storage policies exist; the recurring/payment/receipt triggers and required functions exist; the UPI, request-id and legacy-id unique indexes exist; and the clear-ledger RPC is executable by `authenticated` but not `anon`. The migration's UPI-reference preflight stops with an error if existing duplicate non-empty references need manual review.

The recurring-expense save failure shown in the 10 December screenshot was caused by legacy uppercase-only database checks (`MONTHLY` and `ACTIVE`) conflicting with the app's lowercase values (`monthly` and `active`). The corrective migration above was applied successfully. A read-only post-migration query confirmed the frequency check permits `weekly`, `monthly`, and `yearly`; the status check permits `active`, `confirmation_needed`, `paused`, and `cancelled`; the status default is `active`; and the recurring table remains empty. No sample bill or other financial record was created during verification. The new `20261210_phase6_data_integrity_fixes.sql` is prepared locally but has not been applied: this checkout has no Supabase CLI or linked Supabase project configuration, and no migration runner is available here.

## Verification record

- `npm test` — 51 tests pass, including Phase 5 calculations, recurring date rules, duplicate detection, transaction retry idempotency, pagination, amount-tolerance matching, required recurring effective dates, and Storage clear failure handling.
- `npm run build` — TypeScript project build and Vite production build pass. Vite reports a large output chunk warning.
- `npm run lint` — passes with existing React-hook/compiler warnings.
- The recurring page was open in an authenticated Clerk session when the failure was reported. The database correction was verified directly, but the form was not resubmitted to avoid creating a real recurring bill, so authenticated CRUD has not been end-to-end verified. No financial test records were created. Catalog checks confirm the database objects, policies and corrected constraints, but do not replace authenticated insert/read/delete integration tests. The new data-integrity migration must be applied before its cleanup-queue RPCs are available to the app. CodeRabbit was not run because this checkout has no Git repository for its review workflow.
