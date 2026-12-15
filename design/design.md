# MoneyManga — Visual Direction & Design Proposal (Unslop)

This document defines MoneyManga's visual identity following the **Unslop** design methodology. Every choice is derived from the product's world rather than generic SaaS or dark-mode fintech templates.

---

## 1. Unslop Direction (The Five Lines)

- **Product:** MoneyManga helps university students in India track daily UPI and hostel spending, catch recurring rent changes, and see if their monthly allowance will last until the 30th.
- **Character:** Grounded, candid, editorial.
- **World:** A student's ruled pocket passbook and desk notebook — warm archival paper, crisp black ink, receipt slips tucked beside a textbook, and fountain-pen cobalt used sparingly for the numbers and lines that matter.
- **Moments:**
  1. **The Month-End Runway Chart (Dashboard):** A generous trajectory chart plotting cumulative actual spend in Fountain-Pen Cobalt (`#254E8E`) against a quiet dashed projection line and a horizontal monthly budget ceiling — answering *"Will my money run out?"* in under two seconds.
  2. **The Physical Receipt / UPI Slip Artifact (Smart Scanner & Transaction Detail):** A realistic rendered paper receipt or UPI confirmation slip built in code with perforated edge, mono reference ID, merchant header, and itemized breakdown — giving tangible weight to simulated scanning.
- **Signature:** **Passbook Folio Rules & Daily Pace Bar** — fine horizontal ledger hairlines separating figures, tabular INR alignment across every list, and a slender 30-day runway bar showing where today's spend sits relative to the month's calendar progress.

---

## 2. Anti-Slop Commitments

Explicitly banned across all 9 pages:
- Zero purple-to-blue gradients, neon borders, radial background blobs, or glassmorphism cards.
- Zero gradient text or `font-weight: 700–900` bloated headings.
- Zero emoji icons anywhere in navigation, headings, pills, or alerts (Lucide icons only, 16px or 18px, `1.5` stroke).
- Zero `UPPERCASE WIDE-TRACKED` labels (`NAVIGATION`, `PAID THIS MONTH` become sentence case: `Money flow`, `Paid this month`).
- Zero sparkle (`✨`) icons or hype copy (`Supercharge`, `Magic`, `Unlock`, `AI-Powered` stamped on every button).
- Zero greeting headlines (`Welcome back, Aarav! 👋` becomes contextual: `December 2026` or `Dashboard`).
- Zero sparklines or decorative mini-charts stuffed inside stat cards.
- Zero repetitive equal-width card grids where every page looks identical.

---

## 3. Layout & Composition Philosophy

### Dashboard Composition (Asymmetric Hierarchy, Not Uniform Card Grid)
1. **Top Summary Band (4 Compact Figures in a Unified Ledger Strip):**
   - Available balance | Remaining spendable budget | Daily safe-to-spend | Monthly expenditure (of ₹18,000 income).
   - Shared hairline dividers, tabular numbers, clear comparison subtext (`₹325/day for 20 days left`).
2. **Primary Visual Band (2/3 + 1/3 Split):**
   - **Left (8 cols):** The **Month-End Runway Chart** (`320px` tall) — Actual vs. Projected spend + Budget ceiling line. Clearly the visual anchor of the screen.
   - **Right (4 cols):** **Budget Pace & Alerts** — Ranked list of top spending categories with thin proportional bars, plus any active overspend warnings or pending recurring confirmations (e.g., ABC Hostel `₹4,000 → ₹4,500`).
3. **Lower Operational Band (7 + 5 Split):**
   - **Left (7 cols):** **Recent Transactions** (clean ledger rows with merchant, category dot, payment method, date, right-aligned tabular INR amount).
   - **Right (5 cols):** **Upcoming Recurring & AI Projection** — compact upcoming bill schedule + deterministic month-end projection with explicit demo labeling.

### Page Variety Across the 9 Screens
Each screen adapts its layout to its task rather than repeating a 4-card + table template:
- **Transactions:** Dense filter toolbar + structured ledger table + slide-over detail drawer.
- **Budgets:** Overall monthly allowance meter at top + asymmetric category progress rows + 4-month historical comparison strip.
- **Recurring:** Pending verification banner at top (ABC Hostel scenario) + structured recurring schedule table + expandable per-merchant payment history.
- **Smart Scanner:** Split workbench — Left: upload dropzone + sample preset selector + live slip preview; Right: 6-state pipeline status + duplicate detector card + editable verification form.
- **AI Financial Advisor:** Left column: deterministic projection & risk breakdown; Right column: focused conversational advisor pane with student scenario prompts.
- **Analytics:** 1 dominant multi-month expenditure trend chart + structured 2-column analytical breakdowns (Fixed vs. Variable, Weekly Cadence, Category Share).
- **Savings Goals:** Total savings summary strip + goal progress cards with milestone dates and inline contribution drawer.
- **Settings:** Editorial single-column reading width (`max-w-3xl`) with clean grouped form sections and Clerk Auth status panel.

---

## 4. Responsive Strategy

- **Desktop (`>=1280px`):** `256px` fixed sidebar + fluid main workspace (`max-w-[1440px]`, `32px` horizontal padding).
- **Small Desktop / Large Tablet (`1024px–1279px`):** `224px` sidebar + `24px` padding; 2-column splits collapse gracefully where needed.
- **Tablet (`768px–1023px`):** Top bar + slide-over sidebar drawer; 12-column grids stack cleanly at `md`.
- **Mobile (`<768px`):** Sticky compact header + bottom navigation bar (`Dashboard`, `Transactions`, `Scanner`, `Budgets`, `More`) + full-width stacked sheets with `16px` horizontal padding and touch-friendly `44px` controls.
