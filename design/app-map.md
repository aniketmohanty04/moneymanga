# MoneyManga — Application Map & Architecture

## 1. Repository & Project Location

The workspace currently contains:
- `/design/` — Architecture, product, and design system documentation.
- `/my-clerk-react-app/` — Existing Vite 8 + React 19 + TypeScript + `@clerk/react` frontend scaffold (target application directory).

---

## 2. Route & Navigation Map

| Route | Page | Nav Group | Primary User Question / Action |
| --- | --- | --- | --- |
| `/` | Dashboard | Overview | "Am I spending too much, and will my money last the month?" |
| `/analytics` | Analytics | Overview | "How are my spending habits changing over weeks and months?" |
| `/transactions` | Transactions | Money Flow | "Where did every rupee go, and how do I log or edit entries?" |
| `/budgets` | Budgets | Money Flow | "Which categories are approaching or exceeding their monthly limits?" |
| `/recurring` | Recurring Expenses | Money Flow | "What fixed bills are coming up, and did my hostel/rent change?" |
| `/scanner` | Smart Scanner | Tools | "Log a PhonePe/GPay screenshot or receipt without duplicating it" |
| `/advisor` | AI Financial Advisor | Tools | "What does my burn rate predict, and what should I adjust?" |
| `/goals` | Savings Goals | Tools | "How close am I to my laptop, trip, or emergency fund target?" |
| `/settings` | Settings | System | "Manage profile, theme, demo state, and Clerk auth status" |
| `*` | Not Found | — | Clean fallback redirect/link back to Dashboard |

---

## 3. Responsive Navigation Architecture

### Desktop (`>= 1024px`)
- **Fixed Left Sidebar (`256px`)**:
  - Top: MoneyManga wordmark + flat ledger mark + subtle `Demo` indicator.
  - Grouped nav links (`36px` row height, `16px` Lucide icons with `1.5` stroke):
    - *Overview*: Dashboard, Analytics
    - *Money flow*: Transactions, Budgets, Recurring
    - *Tools*: Smart Scanner, Advisor, Savings Goals
  - Bottom sticky footer: Settings link + Student identity row (Clerk `UserButton` when active, or Demo Student badge).
- **Top Context Header (`60px`)**:
  - Left: Current page title + active billing period (`December 2026` / live month context).
  - Right: Quick `+ Add transaction` primary CTA + Quick `Scan slip` secondary button.

### Tablet (`768px – 1023px`)
- Top bar with drawer menu button (`Menu` icon), page title, and quick `+ Add` button.
- Slide-over navigation drawer with full 9-page menu.

### Mobile (`< 768px`)
- Top bar (`56px`) with menu button, page title, and `+ Add` icon button.
- Bottom tab bar (`64px`) for the 4 highest-frequency student routes:
  1. Dashboard (`/`)
  2. Transactions (`/transactions`)
  3. Scanner (`/scanner`)
  4. Budgets (`/budgets`)
  5. More (opens full navigation sheet with Analytics, Recurring, Advisor, Goals, Settings)

---

## 4. Frontend Module Architecture (`src/`)

```text
src/
├── app/
│   ├── App.tsx                  # Root providers (QueryClient, Theme, AuthAdapter, Store, Router)
│   ├── routes.tsx               # Route table for all 9 pages
│   └── shell/
│       ├── AppShell.tsx         # Responsive sidebar + header + mobile bottom nav
│       ├── Sidebar.tsx
│       └── MobileNav.tsx
├── components/
│   ├── ui/                      # Reusable primitives (Button, Input, Select, Dialog, Drawer, Badge, etc.)
│   ├── shared/
│   │   ├── PageHeader.tsx
│   │   ├── StatBlock.tsx        # Clean metric block (label, tabular INR figure, comparative delta)
│   │   ├── DemoBanner.tsx       # Transparent simulation/demo notice
│   │   ├── ConfirmDialog.tsx    # Destructive action confirmation
│   │   ├── EmptyState.tsx
│   │   └── CurrencyText.tsx     # Consistent INR tabular formatter
│   └── charts/
│       ├── ChartTooltip.tsx     # Shared paper-ink themed Recharts tooltip
│       └── RunwayChart.tsx      # Primary Dashboard Actual vs Projected chart
├── data/
│   ├── demoTransactions.ts      # Realistic Indian student INR transactions (hostel, UPI, canteen, stipend)
│   ├── demoBudgets.ts           # Category monthly limits & 4-month history
│   ├── demoRecurring.ts         # ABC Hostel (₹4,000 -> ₹4,500 prompt), Metro Pass, Broadband, Laundry
│   ├── demoGoals.ts             # Laptop, Emergency Fund, Semester Trip, Books
│   └── demoScannerPresets.ts    # PhonePe, GPay, Grocery Receipt, Hostel Receipt, Duplicate scenarios
├── domain/
│   ├── types.ts                 # Strict TypeScript interfaces for all entities
│   ├── financeEngine.ts         # Pure deterministic calculators (balances, burn rate, runway, warnings)
│   ├── duplicateDetector.ts     # Deterministic duplicate matching for Smart Scanner
│   ├── advisorEngine.ts         # Deterministic risk scoring + clearly labeled simulated advisor responses
│   └── formatters.ts            # INR currency (`₹18,000`), dates, percentages
├── services/
│   ├── apiClient.ts             # Typed HTTP client shell (ready for real backend base URL + Clerk token)
│   ├── endpoints.ts             # Future API endpoint definitions matching api-contract.md
│   └── financeService.ts        # Dual-mode facade: currently delegates to local demo store; swappable to HTTP
├── auth/
│   ├── AuthAdapter.tsx          # Modular Clerk wrapper: uses Clerk if VITE_CLERK_PUBLISHABLE_KEY is valid, else Demo Auth
│   └── useAppAuth.ts            # Unified hook returning user profile, isDemoMode, signOut
├── store/
│   └── FinanceStoreContext.tsx  # Centralized reactive state + localStorage persistence (`moneymanager_demo_v1`)
└── pages/
    ├── DashboardPage.tsx
    ├── TransactionsPage.tsx
    ├── BudgetsPage.tsx
    ├── RecurringPage.tsx
    ├── ScannerPage.tsx
    ├── AdvisorPage.tsx
    ├── AnalyticsPage.tsx
    ├── GoalsPage.tsx
    └── SettingsPage.tsx
```

---

## 5. Cross-Page Reactive Data Flow

1. **Add / Edit / Delete Transaction** (from Transactions page, Dashboard quick-add, or Smart Scanner confirmation):
   - Updates `transactions` in `FinanceStoreContext` and persists to `localStorage`.
   - `financeEngine` automatically recomputes:
     - Dashboard balances, daily safe-to-spend, actual vs. projected curve, recent list.
     - Budgets spent amount, % consumed, and approaching/exceeded warnings.
     - Analytics monthly/weekly/category charts.
     - AI Advisor risk probability, projected month-end balance, and category notes.
2. **Confirm Recurring Amount Change** (`ABC Hostel: ₹4,000 → ₹4,500`):
   - Updates `expectedAmount` on the recurring rule to `4500`, clears `pendingAmountChange`, appends an entry to `recurring.changeHistory`.
   - Does **not** mutate historical transactions and does **not** create a duplicate transaction.
3. **Smart Scanner Duplicate Resolution**:
   - If user selects *"Attach as supporting proof"*, appends receipt metadata to the existing transaction's `supportingDocs` array rather than inserting a second expense.
