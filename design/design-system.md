# MoneyManga — Design System Tokens

Derived from **Unslop** (`tokens.md`) using the **Warm Paper & Ink** ramp as the default light theme and **Warm Ink** as the optional dark theme.

---

## 1. Color System

### Default Theme: Warm Paper (Light)
| Token Role | Hex / Value | Usage |
| --- | --- | --- |
| `--bg-sidebar` | `#F1ECE3` | Navigation sidebar, secondary rail |
| `--bg-canvas` | `#F7F4EE` | Primary page background |
| `--bg-surface` | `#FDFBF7` | Cards, panels, tables, drawers |
| `--bg-raised` | `#EFE9DF` | Inputs, active nav row, table hover |
| `--border-hairline` | `rgba(31, 27, 22, 0.09)` | 1px dividers, card borders, ledger rules |
| `--border-strong` | `rgba(31, 27, 22, 0.18)` | Input borders, focus outlines |
| `--text-primary` | `#1F1B16` | Headlines, figures, primary labels |
| `--text-secondary` | `#5E554A` | Body copy, table metadata, subheads |
| `--text-muted` | `#7B7266` | Captions, axis labels, muted icons (4.5:1+ on `#FDFBF7`) |

### Optional Theme: Warm Ink (Dark — toggleable in Settings)
| Token Role | Hex / Value | Usage |
| --- | --- | --- |
| `--bg-sidebar` | `#12110F` | Navigation sidebar |
| `--bg-canvas` | `#161513` | Primary page background |
| `--bg-surface` | `#1C1A18` | Cards, panels, tables |
| `--bg-raised` | `#262421` | Inputs, active nav row, hover |
| `--border-hairline` | `rgba(239, 233, 222, 0.08)` | 1px dividers |
| `--text-primary` | `#EFE9DE` | Headlines, primary text |
| `--text-secondary` | `#AAA398` | Secondary copy |
| `--text-muted` | `#8A847A` | Captions, axis labels |

### Accent & Semantic Palette
| Role | Light Value | Dark Value | Usage |
| --- | --- | --- | --- |
| **Brand Accent (Fountain Cobalt)** | `#254E8E` | `#6C9AE2` | Primary selection, active chart series, focus highlights |
| **Accent Hover / Dark** | `#1B3B6E` | `#84ADEB` | Hover states on accent actions |
| **Accent Soft Fill** | `rgba(37, 78, 142, 0.09)` | `rgba(108, 154, 226, 0.14)` | Selected pill/row tint |
| **Positive / Safe** | `#16803C` | `#4CC38A` | Income, under-budget safe pace, savings gains |
| **Warning / Approaching** | `#B45309` | `#E5A93B` | Budget 75–99%, pending recurring price change |
| **Negative / Exceeded** | `#C82829` | `#E5484D` | Overspend >=100%, failed scan, destructive actions |

*Contrast Rule:* Primary CTA buttons on Light use `#1F1B16` fill with `#FDFBF7` text (or `#254E8E` fill with `#FFFFFF` text — both > 8:1 contrast). On Dark, primary CTA buttons use `#EFE9DE` fill with `#12110F` text.

---

## 2. Typography

- **Interface & UI:** `'IBM Plex Sans', system-ui, -apple-system, sans-serif`
- **Editorial Page Titles:** `'Newsreader', Georgia, serif` (weight `400–500` on page titles and wordmark only)
- **Figures, Dates & Ledger IDs:** `'IBM Plex Mono', ui-monospace, monospace` with `font-variant-numeric: tabular-nums`
- **Weights Allowed:** `400` (regular) and `500` (medium), `600` (semibold) sparingly for logo/key emphasis. Never `700–900`.
- **Casing:** Sentence case everywhere. No `uppercase` wide-tracked labels.

| Element | Size | Line Height | Weight | Tracking |
| --- | --- | --- | --- | --- |
| Meta, axis labels, folio IDs | `12px` | `16px` | `400` | `+0.01em` |
| Captions, secondary labels | `13px` | `20px` | `400` | `0` |
| Body, nav items, inputs | `14px` | `20px` | `400–500` | `0` |
| Logo wordmark | `16px` | `16px` | `600` | `-0.01em` |
| Section heading | `16px` | `22px` | `500` | `-0.01em` |
| Stat figures (INR) | `28px` | `32px` | `500` | `-0.02em` + `tabular-nums` |
| Page title | `28px–32px` | `1.15` | `500` | `-0.02em` |

### INR Formatting Rule
- Use `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })` consistently across summary metrics and charts (e.g., `₹18,000`, `₹11,500`, `₹325`).
- Only show paise when a user explicitly enters a decimal amount, otherwise keep whole-rupee uniformity so columns align cleanly.

---

## 3. Spacing, Radius & Depth

### 4px Spacing Scale
`4, 8, 12, 16, 20, 24, 32, 40, 48, 64`
- Sidebar nav row height: `36px`, vertical gap `2px`, group header `24px` top / `8px` bottom.
- Card padding: `20px` (compact) to `24px` (primary panels).
- Page padding: `24px` tablet, `32px` desktop, `16px` mobile.

### Nested Radius Math (`inner = outer - padding`, min `4px`)
- Keycaps, small tags, status dots: `4px – 6px`
- Buttons, inputs, nav rows, table rows: `8px`
- Cards, charts, dialogs: `12px – 16px`
- Outer drawers/modals: `16px`

### Depth
- Light mode: Hairline border (`1px solid var(--border-hairline)`) + subtle neutral elevation (`0 1px 2px rgba(31, 27, 22, 0.04)` for cards; `0 8px 24px rgba(31, 27, 22, 0.08)` for popovers/modals).
- Dark mode: Surface step contrast + `1px` hairline. Zero colored shadows or glows.

---

## 4. Iconography & Motion

- **Icons:** `lucide-react` exclusively.
  - Standard size: `16px` inside nav/buttons/tables (`strokeWidth={1.5}`), `18px` in header/empty states.
  - Color matches text role (`--text-secondary` or `--text-muted`).
  - Category badges use a clean `8px` colored status dot rather than multicolored emoji tiles.
- **Motion:**
  - Single easing curve: `cubic-bezier(0.22, 1, 0.36, 1)`
  - Hover / press transitions: `150ms` (`transition-colors`, `transition-transform`), press scale `0.98`.
  - Popover / sheet entrance: `200ms`.
  - Page / list stagger: subtle `8px` rise + fade over `280ms`, max 6 staggered items, no looping `animate-pulse` (except explicit live processing state during simulated scan).
