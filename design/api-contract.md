# MoneyManga — Future Backend API Contract

> **IMPORTANT:** This document specifies the **future** REST API contract for connecting MoneyManga to a real backend service. **No backend, Express server, database, OCR worker, or ML service is implemented in this frontend-only phase.** All current operations execute against the modular frontend demo service layer (`src/services/financeService.ts`).

---

## 1. Conventions

- **Base URL:** `VITE_API_BASE_URL` (e.g., `https://api.moneymanager.example.com`)
- **Authentication:** `Authorization: Bearer <clerk_session_jwt>` obtained via Clerk's `getToken()`.
- **Currency:** Integer or decimal INR values (`number`, in rupees).
- **Dates:** ISO-8601 (`YYYY-MM-DD` for transaction dates, `YYYY-MM-DDTHH:mm:ssZ` for timestamps).
- **Error Envelope:**
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Amount must be greater than zero",
      "details": {}
    }
  }
  ```

---

## 2. Core Endpoints

### 2.1 Dashboard Summary
- **`GET /api/dashboard?month=2026-12`**
- **Response (`200 OK`):**
  ```json
  {
    "month": "2026-12",
    "availableBalance": 14500,
    "monthlyIncome": 18000,
    "monthlyExpenditure": 11500,
    "remainingBudget": 6500,
    "dailySafeToSpend": 325,
    "daysRemaining": 20,
    "categoryBreakdown": [
      { "category": "Rent", "spent": 4500, "budget": 4500, "sharePct": 39.1 }
    ],
    "runwaySeries": [
      { "day": 1, "actualCumulative": 4500, "projectedCumulative": 4500, "budgetCeiling": 18000 }
    ],
    "warnings": [
      { "id": "warn_1", "category": "Food", "level": "approaching", "percentUsed": 84 }
    ]
  }
  ```

### 2.2 Transactions
- **`GET /api/transactions?page=1&limit=20&search=&category=&type=&from=&to=&sortBy=date&order=desc`**
- **Response (`200 OK`):**
  ```json
  {
    "items": [
      {
        "id": "txn_01",
        "type": "expense",
        "expenseNature": "variable",
        "merchant": "Campus Canteen",
        "amount": 140,
        "date": "2026-12-08",
        "category": "Food",
        "paymentMethod": "UPI - PhonePe",
        "source": "manual",
        "notes": "Lunch thali + chai",
        "supportingDocs": []
      }
    ],
    "total": 42,
    "page": 1,
    "limit": 20
  }
  ```

- **`POST /api/transactions`**
  - Request Body: `{ type, expenseNature?, merchant, amount, date, category, paymentMethod, source?, notes? }`
  - Response (`201 Created`): Created `Transaction` object.

- **`PUT /api/transactions/:id`**
  - Request Body: Partial or full `Transaction` fields.
  - Response (`200 OK`): Updated `Transaction` object.

- **`DELETE /api/transactions/:id`**
  - Response (`204 No Content`) or `{ "deleted": true, "id": "txn_01" }`.

### 2.3 Smart Scanner / Receipt Upload & Async Extraction
- **`POST /api/transactions/upload`**
  - Content-Type: `multipart/form-data` (`file`: image/pdf, `sourceHint?`: `"phonepe" | "gpay" | "receipt"`)
  - Response (`202 Accepted`):
    ```json
    {
      "jobId": "job_scan_901",
      "status": "processing",
      "uploadedAt": "2026-12-09T03:20:00Z"
    }
    ```

- **`GET /api/jobs/:id`**
  - Response (`200 OK`):
    ```json
    {
      "jobId": "job_scan_901",
      "status": "awaiting_confirmation",
      "extracted": {
        "merchant": "Annapurna Mess",
        "amount": 180,
        "date": "2026-12-09",
        "paymentMethod": "UPI - Google Pay",
        "category": "Food",
        "items": [
          { "name": "Special Veg Thali", "qty": 1, "price": 150 },
          { "name": "Buttermilk", "qty": 1, "price": 30 }
        ],
        "confidence": 0.92
      },
      "possibleDuplicateOf": {
        "transactionId": "txn_14",
        "reason": "Matching amount ₹180 and merchant on 2026-12-09"
      }
    }
    ```

### 2.4 Recurring Expenses & Price-Change Confirmation
- **`GET /api/recurring-expenses`**
  - Response (`200 OK`): List of recurring rules including `pendingAmountChange` when a detected payment differs from `expectedAmount`.

- **`POST /api/recurring-expenses/:id/confirm-change`**
  - Request Body:
    ```json
    {
      "decision": "confirm_new" | "keep_existing",
      "newExpectedAmount": 4500
    }
    ```
  - Rules enforced by backend:
    - Never double-count the detected transaction.
    - Never rewrite historical transactions.
    - Update `expectedAmount` only when `decision === "confirm_new"`.
    - Append audit record to `changeHistory`.
  - Response (`200 OK`): Updated `RecurringExpense` record.

---

## 3. Additional Modular Endpoints (Budgets, Goals, Advisor, Settings)
- `GET / POST / PUT / DELETE /api/budgets`
- `GET / POST / PUT / DELETE /api/goals` & `POST /api/goals/:id/contribute`
- `GET /api/advisor/insights` & `POST /api/advisor/chat`
- `GET / PATCH /api/settings/preferences`

---

## 4. Swapping Demo Mode to Real Backend
In `src/services/financeService.ts`, `DATA_MODE` defaults to `'demo'` (backed by `FinanceStoreContext` + `localStorage`). Setting `VITE_API_BASE_URL` and switching the service mode to `'api'` routes requests through `src/services/apiClient.ts` via TanStack Query hooks without changing UI components.
