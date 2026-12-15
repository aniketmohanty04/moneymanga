# MoneyManga Phase 5 — File Map

This document records the Phase 5 financial calculation work. It does not implement Phase 6.

## Calculation and data files

- `src/domain/financeCalculations.ts` — Pure, deterministic budget-cycle calculations. It builds a selected monthly cycle from the profile's cycle start day, filters future/out-of-period transactions, sums rupee values in paise, and calculates income, fixed and variable expenses, savings reserve, spendable and remaining budget, safe daily spending, utilization, projection and projected status.
- `src/domain/financeTypes.ts` — Shared types for a selected budget period, threshold values, projected status and the financial calculation result.
- `src/domain/types.ts` — Existing transaction, profile and preference types, with an optional marker for database savings-contribution rows and state fields for a planned reserve and projected thresholds.
- `src/services/financialDataService.ts` — Existing Supabase transaction mapper. It identifies rows whose existing database `transaction_type` is `SAVINGS`; the engine excludes them from consumption totals while the available cash balance still accounts for the recorded outflow. No database schema or RLS change was made.
- `src/services/financeService.ts` — Existing query facade. Its dashboard query returns the store's metrics, which are now calculated through the new engine; no new service hook was needed.

## Dashboard and settings

- `src/domain/financeEngine.ts` — Connects calculation results to the existing dashboard model, category budgets and runway chart data. It recomputes from the current transaction state, excludes future transactions, keeps savings contributions out of consumption spending, and projects variable spending only.
- `src/store/FinanceStoreContext.tsx` — Supplies the default reserve, saves the selected reserve in the existing per-user/browser state, and recomputes dashboard metrics when state changes.
- `src/store/useFinanceStore.ts` — Adds the store interface for updating the reserve.
- `src/pages/SettingsPage.tsx` — Lets the user set planned savings per cycle, a cycle start day, and configurable warning/overspending thresholds.
- `src/pages/DashboardPage.tsx` — Displays the current budget-cycle totals, planned reserve, daily allowance, variable-spending utilization and projection. Recent entries use the selected cycle's actual transactions.
- `src/pages/AnalyticsPage.tsx` — Describes utilization against the spendable budget.
- `src/components/charts/RunwayChart.tsx` — Labels the chart as a budget-cycle view and compares variable expenses with the spendable budget ceiling.

## Tests and commands

- `src/domain/financeCalculations.test.mjs` — Node's built-in test runner coverage for normal and edge-case calculations, custom cycles, future transactions, refunds, savings reserve, paise precision, threshold configuration, and recalculation from changed transaction snapshots.
- `package.json` — Adds `npm test`, using Node's built-in TypeScript stripping and test runner because the project had no existing unit-test framework.

Run `npm test`, `npm run build`, and `npm run lint` from the project directory to verify the current result.
