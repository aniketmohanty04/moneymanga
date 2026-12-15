# MoneyManga — Product Requirements Document (PRD)

**Scope:** Frontend-only interactive demonstration platform (React + Vite + TypeScript + Tailwind CSS).  
**Currency:** Indian Rupee (`₹`, `en-IN` grouping, e.g., `₹18,000`, `₹325`).  
**Primary Audience:** University students in India managing monthly allowances, stipends, part-time income, hostel/PG rent, UPI micro-spends, and savings goals.

---

## 1. Product Identity & Promise

- **Name:** MoneyManga
- **Promise:** "Understand your money. Control your spending. Stay ahead of your budget."
- **Core Question Answered:** *"Am I spending too much right now, and will my money last until the end of the month?"*
- **Design Tone:** Grounded, candid, editorial — feels like a modern consumer pocket-passbook built for student life, never like corporate accounting software.
- **Simulation Transparency Rule:** Every demo balance, simulated OCR scan, and simulated AI insight is clearly labeled as frontend demonstration data. Financial totals are always computed deterministically from the centralized frontend transaction store.

---

## 2. Functional Requirements by Page (9 Pages)

### 2.1 Dashboard (`/`)
- **Primary Metrics (Deterministic):**
  - Available balance (Opening + Monthly Income − Monthly Expenditure)
  - Monthly income (e.g., `₹18,000` default demo)
  - Monthly expenditure (e.g., `₹11,500` default demo)
  - Remaining spendable budget (e.g., `₹6,500`)
  - Daily safe-to-spend (`Remaining Budget / Remaining Days in Month`, e.g., `₹325`)
- **Visualizations & Lists:**
  - **Primary Chart:** Actual vs. Projected Expenditure across the current month against the monthly budget ceiling.
  - **Income vs. Expenditure** comparison summary.
  - **Category Breakdown** (ranked horizontal proportion list with spent vs. limit).
  - **Recent Transactions** (latest 5 entries with quick link to Transactions and quick-add modal).
  - **AI Spending Prediction** summary card (explicitly labeled as deterministic projection + simulated insight).
  - **Upcoming Recurring Payments** (including pending amount-change alerts such as ABC Hostel `₹4,000 → ₹4,500`).
  - **Budget Warnings** (approaching >= 80% vs. exceeded > 100%).
- **Demo Notice:** Subtle, clear banner/pill indicating local demonstration data with an option to reset demo state.

### 2.2 Transactions (`/transactions`)
- **Fields Supported:**
  - Type: `income` | `expense`
  - Expense nature: `fixed` | `variable` (for expenses)
  - Merchant, Amount (`₹`), Date, Category (`Food`, `Fuel`, `Laundry`, `Rent`, `Entertainment`, `Shopping`, `Education`, `Miscellaneous`), Payment Method (`UPI - PhonePe`, `UPI - GPay`, `UPI - Paytm`, `Debit Card`, `Cash`, `Bank Transfer`), Source (`Manual`, `Smart Scanner`, `Recurring`), Notes, Supporting Attachments/Receipts.
- **Capabilities:**
  - Real-time search (merchant, notes, payment method)
  - Filter by Category, Type (`All`, `Income`, `Expense`, `Fixed`, `Variable`), and Date Range (`This Month`, `Last 30 Days`, `All Time`, or custom start/end)
  - Sort by Date, Amount, or Merchant (ascending/descending)
  - Pagination with configurable page size
  - Create, Edit, View Details (slide-over drawer), and Delete (with confirmation dialog)
  - All mutations update the shared frontend store + `localStorage` persistence and immediately recalculate Dashboard, Budgets, Analytics, and Advisor metrics.

### 2.3 Budgets (`/budgets`)
- **Capabilities:**
  - Overall Monthly Budget cap + Category-specific monthly limits
  - Display: Amount spent (computed live from current month's transactions), Remaining amount, Percentage consumed
  - Distinct visual states:
    - Healthy (`< 75%`)
    - Approaching limit (`75% – 99%`)
    - Exceeded (`>= 100%`)
  - Budget History (last 4 months' planned vs. actual utilization)
  - Create, Edit, and Delete category budgets with Zod validation and confirmation dialog.

### 2.4 Recurring Expenses (`/recurring`)
- **Fields:** Merchant, Expected Amount, Frequency (`weekly`, `monthly`, `yearly`), Category, Last Payment Date, Next Payment Date, Status (`Active`, `Confirmation Needed`, `Paused`), Payment History.
- **Critical Financial Rule — Amount Change Scenario (e.g., ABC Hostel):**
  - When a detected payment differs from the expected recurring amount (e.g., `ABC Hostel` expected `₹4,000`, detected payment `₹4,500`), surface a prominent verification prompt with two clear actions:
    1. **Confirm new recurring amount (`₹4,500`)** — updates future expected amount to `₹4,500` and logs the change in recurring history.
    2. **Keep existing recurring amount (`₹4,000`)** — dismisses the change alert while keeping the `₹4,500` actual payment intact as a one-off variance.
  - **Strict Invariants:**
    - Actual payments are recorded **once** and never double-counted.
    - Historical transactions are **never rewritten** when a future expected amount changes.
    - Confirming a recurring amount change **never creates a duplicate transaction**.
  - Users can also create, edit, pause/resume, or delete recurring rules.

### 2.5 Smart Scanner (`/scanner`)
- **Supported Visual Contexts:** PhonePe screenshots, Google Pay screenshots, generic UPI payment screenshots, bill receipts, grocery receipts, hostel receipts.
- **Strict Simulation Boundary:** No real OCR is performed. Clearly labeled *"Simulated Extraction (Demo)"* throughout.
- **6-State Workflow:**
  1. `uploaded` — User uploads an image file (drag/drop or file picker with live preview) OR picks a realistic preset sample (PhonePe Canteen, GPay Metro/Fuel, Hostel Fee Receipt, Grocery Receipt, Duplicate UPI Slip).
  2. `processing` — Simulated 1.2s–1.6s step-by-step extraction animation (layout parse → merchant/amount match → duplicate check).
  3. `possible_duplicate` — If an existing transaction matches within ±1 day and same amount/merchant (or matching UPI ref), warn the user and offer:
     - **Attach as supporting proof** to the existing transaction (prevents double-counting!)
     - **Keep as separate transaction** (if genuinely distinct)
  4. `awaiting_confirmation` — Editable React Hook Form + Zod form displaying Merchant, Amount, Date, Payment Method, Category, Expense Nature, Notes, and itemized receipt lines (when applicable).
  5. `completed` — Transaction saved (or proof attached) to centralized store; user can view transaction or scan another.
  6. `failed` — Simulated failure state (e.g., unreadable sample preset or user-triggered error test) with clean retry path.

### 2.6 AI Financial Advisor (`/advisor`)
- **Strict Separation of Concerns:**
  - **Deterministic Layer:** Month-end projected expenditure, projected remaining balance, probability/risk score of exceeding budget (based on daily burn rate vs. remaining allowance & scheduled recurring bills), category variance, and daily safe-to-spend recommendation are computed mathematically from the live transaction and recurring stores.
  - **Simulated Narrative Layer:** Conversational Q&A and plain-language explanations use transparent deterministic templates/simulated AI responses clearly labeled *"Simulated AI Advisor — Demo Guidance"*.
- **UI Features:**
  - Budget Overrun Risk indicator (with confidence level & contributing factors)
  - Projected Month-End Expenditure & Projected Balance
  - Daily Spending Recommendation
  - Unusual Expenditure Pattern detection (e.g., food delivery spike vs. 3-month baseline)
  - Category-specific explanations & actionable suggestions
  - Interactive conversational advisor panel with student prompt chips (*"Can I afford a ₹2,000 weekend trip?"*, *"Why is my Food budget tight?"*, *"How do I save ₹1,500 this month?"*).

### 2.7 Analytics (`/analytics`)
- **Charts & Breakdowns (Recharts + Consistent Live Store Data):**
  1. Monthly Expenditure Trends (6-month bar/line comparison)
  2. Income vs. Expenditure (grouped comparison)
  3. Category-wise Spending Breakdown (horizontal bar / ranked table with INR & share %)
  4. Fixed vs. Variable Expenses split
  5. Weekly Spending Pattern (Mon–Sun cadence showing weekend vs. weekday habits)
  6. Month-over-Month Comparison cards
  7. Budget Utilization across categories
  8. Savings Trend (cumulative net monthly savings)

### 2.8 Savings Goals (`/goals`)
- **Examples:** New Laptop, Emergency Fund, Goa Semester Break Trip, Semester Exam & Books Fund.
- **Fields:** Goal Name, Target Amount (`₹`), Current Saved Amount (`₹`), Remaining Amount (`₹`), Target Date, Progress Percentage, Contribution History.
- **Actions:** Create Goal, Edit Goal, Delete Goal (with confirmation), Add Savings Contribution (with option to log contribution cleanly in demo state).

### 2.9 Settings (`/settings`)
- **Sections:**
  - **Profile Information:** Student name, university/college, semester/year, email (synced from Clerk when configured, or editable demo profile).
  - **Personal Preferences:** Monthly allowance cycle start day (e.g., 1st or 5th), Currency display (`INR ₹` primary with display formatting options).
  - **Notification Preferences:** Budget threshold alerts (75%, 90%, 100%), recurring bill reminders, weekly digest toggle.
  - **Appearance Preferences:** Theme mode (`Warm Paper Light` default / `Warm Ink Dark`), compact table density toggle.
  - **Data & Demo Controls:** Export demo data as JSON/CSV, Reset Demo Data to baseline.
  - **Account & Security (Clerk Integration Ready):**
    - Checks for `VITE_CLERK_PUBLISHABLE_KEY` via modular auth adapter.
    - If unavailable or in demo mode, renders a clearly labeled **Demo Session** badge with instructions on enabling Clerk authentication (`Sign-in / Sign-up / Protected Routes / UserButton`) without faking active JWTs or hardcoding secrets.

---

## 3. Non-Functional & Engineering Requirements

- **Strict TypeScript:** Zero `any`, Zod-validated forms, clean interfaces separating `Domain Types`, `Demo Store`, `Deterministic Calculators`, and `API Service Contracts`.
- **Responsive:** Desktop (`>=1024px`), Tablet (`768px–1023px`), Mobile (`<768px`).
- **Accessible:** Keyboard navigation, visible focus rings, ARIA labels, semantic landmarks, WCAG AA contrast (`>=4.5:1`).
- **No Backend / No Real OCR / No Real ML:** 100% client-side with `localStorage` persistence under a versioned key (`moneymanager_demo_v1`).
