# Phase 4 File Map

This document describes the files involved in Phase 4: signed-in financial data synchronization, transaction and category persistence, monthly category budgets, guest data import, and related UI feedback. Guest mode continues to use browser storage.

## Storage and data flow

- `src/store/FinanceStoreContext.tsx` — Owns the app's finance state. It loads signed-in records from Supabase, keeps guest records in local storage, routes signed-in transaction and budget changes to the remote services, imports guest records with per-record progress, retries failed hydration, and protects reset/import and account changes from stale writes.
- `src/store/useFinanceStore.ts` — Defines the typed context API used by pages and components, including asynchronous mutations, synchronization state, retry, and guest-import status.
- `src/services/financialDataService.ts` — Converts transaction and budget models to Supabase rows and back. It loads the signed-in ledger, saves/updates/deletes transactions, manages category budgets and monthly income targets, and clears the signed-in user's finance rows.
- `src/services/categoryService.ts` — Finds or creates a user's category row so transactions and budgets can refer to the correct owner-scoped category ID.
- `src/services/financeService.ts` — Provides the UI-facing storage mode and query adapters, using the current finance sync status when describing Supabase connectivity.
- `supabase/migrations/20261209_phase4_financial_data.sql` — Adds transaction payment/reference columns and creates `category_budgets`, including ownership relationships, validation constraints, and row-level security.

## Screens and interaction points

- `src/pages/DashboardPage.tsx` — Shows the active ledger summary and storage mode, starts a guest import, and requires confirmation before clearing finance data.
- `src/pages/TransactionsPage.tsx` — Displays the transaction ledger and routes edits/deletes through the asynchronous finance store.
- `src/components/shared/TransactionFormModal.tsx` — Provides transaction create/edit fields, waits for persistence, and prevents a pending save from closing a different modal session.
- `src/pages/BudgetsPage.tsx` — Creates, edits, and removes monthly category budgets, with a pending state while saves complete.
- `src/pages/ScannerPage.tsx` — Keeps receipt images as local previews, captures the verified transaction details, checks possible duplicates, and saves the transaction through the same store.
- `src/pages/SettingsPage.tsx` — Saves profile and monthly allowance data, offers guest import and data export, shows finance sync errors with retry, and confirms destructive clearing with an accurate remote/local description.
- `src/App.tsx` — Mounts the application routes and shared providers without the temporary Supabase connection test screen.

## Database additions

The Phase 4 migration is additive: it adds nullable payment/reference fields to `transactions` and creates the owner-scoped `category_budgets` table. It does not create sample financial records or delete existing rows.
