# MoneyManga

An INR (`₹`) personal ledger for university students to track monthly allowances, fixed commitments, variable daily spending, recurring bill changes, savings goals, and UPI or receipt scans.

MoneyManga separates deterministic financial arithmetic from UI presentation, supports local Guest mode out of the box, and connects to Clerk, Supabase PostgreSQL/Storage, and a Python RapidOCR service when configured.

---

## Architecture Overview

| Layer | Directory | Responsibility |
| --- | --- | --- |
| Web Frontend | `my-clerk-react-app/` | React 19, TypeScript, Vite 8, Tailwind CSS v4, Recharts, React Hook Form + Zod, TanStack Query |
| Auth & Database | `my-clerk-react-app/supabase/` | Clerk JWT authentication (`@clerk/react`) + Supabase PostgreSQL RLS & private Storage |
| OCR Service | `ocr-service/` | Python FastAPI service using RapidOCR, OpenCV, PyMuPDF, and Clerk JWKS token verification |
| Design Docs | `design/` | Product scope, app map, visual direction, design tokens, and API contract notes |

---

## Features & Screens

1. **Dashboard (`/`)** — Summarizes available balance, cycle expenditure, remaining spendable budget, daily safe-to-spend, fixed vs. variable expense trajectory, and category pace across calendar-month or custom billing cycles.
2. **Analytics (`/analytics`)** — Monthly income vs. expenditure trends, fixed vs. variable split, weekly cadence, and category distribution.
3. **Transactions (`/transactions`)** — Full ledger with search, type/category/period filters, sorting, pagination, edit/delete confirmations, supporting-document attachments, and duplicate-payment detection.
4. **Budgets (`/budgets`)** — Overall spendable budget tracking, per-category limits, savings reserve separation, configurable warning thresholds, and cycle history.
5. **Recurring (`/recurring`)** — Weekly, monthly, and yearly bills with month-end/leap-year scheduling, pause/resume controls, overdue/upcoming statuses, and expected-vs.-actual variance confirmation without double-counting transactions.
6. **Smart Scanner (`/scanner`)** — Extracts single receipts, digital PDFs (`pymupdf-text`), and multi-row UPI payment history screenshots (`opencv+rapidocr`) into an editable verification view before saving or linking proof to existing transactions.
7. **Advisor (`/advisor`)** — Deterministic month-end projections, category warnings, and rule-based Q&A grounded directly in ledger totals (no synthetic balances or hidden ML claims).
8. **Savings Goals (`/goals`)** — Goal targets, target dates, deposit logs, and planned savings reserve calculation.
9. **Settings (`/settings`)** — Opening balance, calendar vs. custom cycle start day, Clerk sign-in/account state, Guest-to-Clerk ledger options, and atomic ledger reset.

---

## Visual Direction

MoneyManga follows the **Unslop** methodology ([`.agents/skills/unslop`](.agents/skills/unslop/SKILL.md), created by Damir Sokolovsky, CC BY 4.0):

- **World:** A student's pocket passbook and desk notebook — warm archival paper (`#f7f4ee` canvas, `#fdfbf7` surfaces in light mode; `#161513` / `#1c1a18` in dark mode), hairline dividers, and fountain-pen cobalt (`#254e8e` light / `#6c9ae2` dark) reserved for primary focus and series lines.
- **Typography:** `Newsreader` for editorial titles, `IBM Plex Sans` for UI copy, and `IBM Plex Mono` (`tabular-nums`) for every `₹` figure and date column.
- **Quiet Chrome:** Sentence-case labels, consistent `1.5`-stroke Lucide icons, zero emoji labels, zero gradient blobs, and semantic colors strictly limited to positive, warning, and negative states.

---

## Prerequisites

- **Node.js** `22+` (uses `node --experimental-strip-types --test` for `.ts` domain tests)
- **Python** `3.11+` (tested with Python `3.14` in `ocr-service/.venv`)
- Optional for live cloud persistence: **Clerk** publishable key & **Supabase** project with migrations in `my-clerk-react-app/supabase/migrations/` applied

---

## Local Setup

### 1. Python OCR Backend (`ocr-service/`)

```powershell
cd ocr-service
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Environment variables in `ocr-service/.env` (optional for local Guest use):
- `ALLOW_GUEST_OCR=true` (set to `false` in production to require Clerk Bearer tokens)
- `CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173`
- `CLERK_PUBLISHABLE_KEY` or `CLERK_ISSUER` (when verifying Clerk session JWTs against JWKS)

### 2. Frontend Web App (`my-clerk-react-app/`)

Create `my-clerk-react-app/.env.local` when connecting Clerk and Supabase (leave unset or test via Guest mode for local-only storage):

```env
VITE_CLERK_PUBLISHABLE_KEY=pk_test_...
VITE_SUPABASE_URL=https://<your-project>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
# Optional when deploying frontend and OCR service on separate origins:
# VITE_API_BASE_URL=https://your-ocr-service.example.com
```

Install dependencies and start Vite:

```powershell
cd my-clerk-react-app
npm install
npm run dev
```

During `npm run dev`, [vite.config.ts](my-clerk-react-app/vite.config.ts) proxies `/api/*` requests directly to `http://127.0.0.1:8000`.

---

## Verification & Checks

Run frontend unit tests, linter, TypeScript check, and production build:

```powershell
cd my-clerk-react-app
npm test
npm run lint
npm run build
```

Run Python OCR backend tests:

```powershell
cd ocr-service
.\.venv\Scripts\python.exe -m pytest -v
```

---

## Repository Structure

```text
moneymanager/
├── .gitignore
├── README.md
├── design/                        # Architecture, design tokens, and API contract docs
├── my-clerk-react-app/
│   ├── src/
│   │   ├── app/shell/             # Sidebar, header, mobile navigation shell
│   │   ├── auth/                  # Clerk auth adapter & Guest/Clerk mode switching
│   │   ├── components/            # Reusable modals, charts, shared UI primitives
│   │   ├── domain/                # Deterministic math, cycles, duplicate & OCR parsers
│   │   ├── pages/                 # All 9 application pages
│   │   ├── services/              # Supabase repositories, storage, and OCR API client
│   │   └── store/                 # FinanceStoreContext (local Guest + cloud sync)
│   └── supabase/migrations/       # PostgreSQL schema, RLS policies, FK indexes, RPCs
└── ocr-service/
    ├── app/                       # FastAPI endpoints, Clerk JWKS auth, RapidOCR/PyMuPDF parser
    ├── tests/                     # OCR parser & FastAPI endpoint tests
    ├── .env.example
    └── requirements.txt
```
