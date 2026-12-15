from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass
from typing import Literal, Optional

ExpenseCategory = Literal[
    "Food",
    "Fuel",
    "Laundry",
    "Rent",
    "Entertainment",
    "Shopping",
    "Education",
    "Miscellaneous",
]
ExpenseNature = Literal["fixed", "variable"]
PaymentMethod = Literal[
    "UPI - PhonePe",
    "UPI - GPay",
    "UPI - Paytm",
    "Debit Card",
    "Bank Transfer",
    "Cash",
]
SlipHint = Literal["phonepe", "gpay", "upi", "receipt"]

MONTHS: dict[str, int] = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

MERCHANT_SKIP_PATTERN = re.compile(
    r"^(?:transaction\s*successful|payment\s*successful|paid\s*successfully|"
    r"payment\s*receipt|tax\s*invoice|cash\s*memo|invoice|receipt|bill|"
    r"welcome|thank\s*you|google\s*pay|phonepe|paytm|upi|banking\s*name|"
    r"transfer\s*details|powered\s*by|debited\s*from|credited\s*to)\b",
    re.IGNORECASE,
)

ITEM_SKIP_WORDS = re.compile(
    r"\b(?:total|subtotal|sub\s*total|grand\s*total|cgst|sgst|igst|gst|"
    r"tax|discount|round\s*off|net\s*payable|balance|cash|upi|change|"
    r"amount|paid|thank\s*you|gstin|fssai)\b",
    re.IGNORECASE,
)


@dataclass
class ReceiptItem:
    name: str
    qty: float
    price: float


@dataclass
class ExtractedTransactionItem:
    type: Literal["expense", "income"]
    merchant: str
    amount: float
    date: str
    category: str
    expenseNature: ExpenseNature
    paymentMethod: PaymentMethod
    upiRef: str
    notes: str


@dataclass
class ParsedReceiptData:
    merchant: str
    amount: Optional[float]
    date: str
    category: ExpenseCategory
    expenseNature: ExpenseNature
    paymentMethod: PaymentMethod
    upiRef: str
    items: list[ReceiptItem]
    transactions: list[ExtractedTransactionItem]
    confidence: Optional[int]
    rawText: str
    warnings: list[str]


def _to_iso_date(year: int, month: int, day: int) -> Optional[str]:
    full_year = 2000 + year if year < 100 else year
    if full_year < 2020 or full_year > 2035:
        return None
    try:
        parsed = dt.date(full_year, month, day)
        return parsed.isoformat()
    except ValueError:
        return None


def extract_date_from_text(text: str, fallback_iso: str) -> str:
    for match in re.finditer(r"\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b", text):
        iso = _to_iso_date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
        if iso:
            return iso

    for match in re.finditer(r"\b(\d{1,2})[\s\-/,]+([a-zA-Z]{3,9})[\s\-/,]+(\d{2,4})\b", text):
        month = MONTHS.get(match.group(2).lower())
        if not month:
            continue
        iso = _to_iso_date(int(match.group(3)), month, int(match.group(1)))
        if iso:
            return iso

    for match in re.finditer(r"\b([a-zA-Z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})\b", text):
        month = MONTHS.get(match.group(1).lower())
        if not month:
            continue
        iso = _to_iso_date(int(match.group(3)), month, int(match.group(2)))
        if iso:
            return iso

    for match in re.finditer(r"\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b", text):
        first = int(match.group(1))
        second = int(match.group(2))
        year = int(match.group(3))
        iso = _to_iso_date(year, second, first) or _to_iso_date(year, first, second)
        if iso:
            return iso

    # Yearless DD MMM / MMM DD (e.g. PhonePe History "01 Dec")
    try:
        ref_date = dt.date.fromisoformat(fallback_iso)
    except ValueError:
        ref_date = dt.date.today()

    for match in re.finditer(r"\b(\d{1,2})\s+([a-zA-Z]{3,9})\b", text):
        month = MONTHS.get(match.group(2).lower())
        if not month:
            continue
        day = int(match.group(1))
        for candidate_year in (ref_date.year, ref_date.year - 1):
            iso = _to_iso_date(candidate_year, month, day)
            if iso and dt.date.fromisoformat(iso) <= ref_date + dt.timedelta(days=7):
                return iso
        iso = _to_iso_date(ref_date.year, month, day)
        if iso:
            return iso

    return fallback_iso


def detect_payment_method(text: str, slip_hint: Optional[SlipHint] = None) -> PaymentMethod:
    lower = text.lower()
    if "phonepe" in lower or re.search(r"@(?:ybl|ibl|axl)\b", lower):
        return "UPI - PhonePe"
    if (
        "google pay" in lower
        or "gpay" in lower
        or re.search(r"@(?:okicici|okhdfcbank|oksbi|okaxis)\b", lower)
    ):
        return "UPI - GPay"
    if "paytm" in lower or re.search(r"@(?:paytm|ptyes|ptsbi|ptaxis)\b", lower):
        return "UPI - Paytm"
    if re.search(r"\b(?:debit\s*card|credit\s*card|visa|mastercard|rupay|pos\s*txn)\b", lower):
        return "Debit Card"
    if re.search(r"\b(?:neft|imps|rtgs|bank\s*transfer|net\s*banking)\b", lower):
        return "Bank Transfer"
    if re.search(r"\bcash\b", lower) and not re.search(r"\bcashback\b|\bcashier\b", lower):
        return "Cash"

    if slip_hint == "phonepe":
        return "UPI - PhonePe"
    if slip_hint == "gpay":
        return "UPI - GPay"
    if slip_hint == "receipt":
        return "Cash"
    return "UPI - PhonePe"


def extract_upi_ref(text: str) -> str:
    lines = [line.strip() for line in text.splitlines()]
    priority_patterns = [
        re.compile(
            r"(?:utr(?:\s*no\.?)?|upi\s*ref(?:erence)?(?:\s*no\.?|\s*id)?)\s*[:#-]*\s*([A-Z0-9][A-Z0-9/-]{4,29})?",
            re.IGNORECASE,
        ),
        re.compile(
            r"(?:upi\s*transaction\s*id|transaction\s*id|txn\s*id|ref(?:erence)?\s*(?:no\.?|id|#))\s*[:#-]*\s*([A-Z0-9][A-Z0-9/-]{4,29})?",
            re.IGNORECASE,
        ),
    ]

    for pattern in priority_patterns:
        for idx, line in enumerate(lines):
            match = pattern.search(line)
            if not match:
                continue
            inline_val = (match.group(1) or "").strip()
            if inline_val and re.search(r"\d{4}", inline_val):
                return inline_val
            if idx + 1 < len(lines):
                next_match = re.match(r"^([A-Z0-9][A-Z0-9/-]{4,29})\b", lines[idx + 1], re.IGNORECASE)
                if next_match and re.search(r"\d{4}", next_match.group(1)):
                    return next_match.group(1)

    phonepe_txn = re.search(r"\b(T\d{14,26})\b", text)
    if phonepe_txn:
        return phonepe_txn.group(1)

    for line in lines:
        if re.search(r"(?:utr|upi|rrn|ref|transaction|paid)", line, re.IGNORECASE):
            twelve = re.search(r"\b(\d{12})\b", line)
            if twelve:
                return twelve.group(1)

    bill_match = re.search(
        r"(?:bill|invoice|receipt)\s*(?:no\.?|number|#)\s*[:#-]*\s*([A-Z0-9/-]{3,20})",
        text,
        re.IGNORECASE,
    )
    if bill_match and re.search(r"\d", bill_match.group(1)):
        return bill_match.group(1)

    return ""


def _parse_numeric_token(raw: str) -> Optional[float]:
    cleaned = re.sub(r"[,\s]+", "", raw)
    try:
        val = float(cleaned)
    except ValueError:
        return None
    if val <= 0 or val > 10_000_000:
        return None
    if "." not in cleaned and len(cleaned) >= 10:
        return None
    return round(val, 2)


def extract_amount(text: str) -> Optional[float]:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    best_score = -10_000
    best_amount: Optional[float] = None

    for idx, line in enumerate(lines):
        lower = line.lower()
        if re.search(
            r"(?:balance|cashback|saved|saving|mobile|phone|ph\.?|tel|gstin|fssai|utr|"
            r"transaction\s*id|ref\s*no|invoice\s*no|bill\s*no|date|time|a/c|account|card\s*xx)",
            lower,
        ) and not re.search(
            r"(?:grand\s*total|net\s*(?:total|payable|amount)|total\s*(?:amount|payable|paid)?|"
            r"amount\s*paid|paid\s*(?:to|₹|rs|inr))",
            lower,
        ):
            continue

        sanitized = re.sub(r"\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b", " ", line)
        sanitized = re.sub(r"\b20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b", " ", sanitized)
        sanitized = re.sub(r"\b\d{1,2}:\d{2}(?::\d{2})?\b", " ", sanitized)

        currency_matches = list(re.finditer(r"(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)", sanitized, re.IGNORECASE))
        if currency_matches:
            candidates = [(m.group(1), True) for m in currency_matches]
        else:
            candidates = [
                (m.group(1), False)
                for m in re.finditer(
                    r"(?<![\d.])(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d{1,7}\.\d{2}|\b\d{2,6}\b)(?![%\d.])",
                    sanitized,
                )
            ]

        for raw_token, has_currency in candidates:
            value = _parse_numeric_token(raw_token)
            if value is None:
                continue

            score = 0
            if has_currency:
                score += 25
            if re.search(r"\b(?:grand\s*total|net\s*payable|total\s*payable|amount\s*paid|paid\s*successfully)\b", lower):
                score += 60
            elif re.search(r"\b(?:total|paid|payable|bill\s*amount)\b", lower) and not re.search(r"\bsubtotal\b", lower):
                score += 45
            elif re.search(r"\bsubtotal\b", lower):
                score += 15
            if re.match(r"^(?:₹|rs\.?|inr)?\s*[\d,]+(?:\.\d{1,2})?$", line, re.IGNORECASE):
                score += 22
            if re.search(r"\.\d{2}\b", raw_token):
                score += 8
            if idx < 5:
                score += 5
            if re.search(r"\b(?:cgst|sgst|igst|gst|discount|round\s*off|qty|tax)\b", lower):
                score -= 30
            if not has_currency and value < 10 and not re.search(r"\.\d{2}\b", raw_token):
                score -= 25

            if score > best_score or (score == best_score and best_amount is not None and value > best_amount):
                best_score = score
                best_amount = value

    return best_amount if best_score > 0 else None


def _clean_merchant_name(raw: str) -> str:
    cleaned = re.sub(r"\b[a-z0-9._-]+@[a-z0-9]+\b", "", raw, flags=re.IGNORECASE)
    cleaned = re.sub(r"(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?", "", cleaned, flags=re.IGNORECASE)
    # Strip circular arrow/check OCR icon artifacts at start of PhonePe/GPay list rows (e.g. "7  R Jayapriya")
    cleaned = re.sub(r"^(?:[\d✓✔↗↙↘→•·*]{1,2}\s{2,}|7\s+(?=[A-Za-z]))", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" :-\t\n\r")
    return cleaned


def extract_merchant(text: str) -> str:
    lines = [line.strip() for line in text.splitlines() if line.strip()]

    label_re = re.compile(
        r"^(?:paid\s+to|sent\s+to|to|merchant(?:\s*name)?|payee|beneficiary|transfer\s+to)"
        r"(?:\s*[:\-]\s*|\s+|$)(.*)$",
        re.IGNORECASE,
    )
    for idx, line in enumerate(lines):
        match = label_re.match(line)
        if not match:
            continue
        cleaned = _clean_merchant_name(match.group(1) or "")
        if len(cleaned) >= 2 and not MERCHANT_SKIP_PATTERN.match(cleaned) and re.search(r"[a-zA-Z]{2}", cleaned):
            return cleaned[:80]
        if idx + 1 < len(lines):
            next_cleaned = _clean_merchant_name(lines[idx + 1])
            if len(next_cleaned) >= 2 and not MERCHANT_SKIP_PATTERN.match(next_cleaned) and re.search(r"[a-zA-Z]{2}", next_cleaned):
                return next_cleaned[:80]

    for line in lines[:8]:
        if MERCHANT_SKIP_PATTERN.match(line):
            continue
        if re.search(r"(?:gstin|fssai|ph\.?|phone|mobile|tel|date|time|bill\s*no|invoice\s*no|utr|@)", line, re.IGNORECASE):
            continue
        if re.search(r"\b\d{1,2}:\d{2}\b", line):
            continue
        if re.search(r"\b\d{1,2}[\s\-/,]+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b", line, re.IGNORECASE):
            continue
        if re.match(r"^\d[\d\s,.\-/:]+$", line):
            continue
        cleaned = _clean_merchant_name(line)
        if len(cleaned) >= 2 and re.search(r"[a-zA-Z]{2}", cleaned):
            return cleaned[:80]

    return ""


def extract_line_items(text: str) -> list[ReceiptItem]:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    items: list[ReceiptItem] = []

    prefix_qty_re = re.compile(
        r"^(\d{1,2})\s*[xX*]\s+([A-Za-z][A-Za-z0-9\s&()'/.-]{1,45}?)\s+(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)$"
    )
    col_re = re.compile(
        r"^([A-Za-z][A-Za-z0-9\s&()'/.-]{1,45}?)\s+(\d{1,2})\s+(?:₹|rs\.?\s*)?([\d,]+\.\d{2}|\d{2,5})$"
    )
    simple_dec_re = re.compile(
        r"^([A-Za-z][A-Za-z0-9\s&()'/.-]{2,45}?)\s{2,}(?:₹|rs\.?\s*)?([\d,]+\.\d{2})$"
    )

    for line in lines:
        if ITEM_SKIP_WORDS.search(line):
            continue

        m = prefix_qty_re.match(line)
        if m:
            qty = int(m.group(1))
            name = m.group(2).strip()
            price = _parse_numeric_token(m.group(3))
            if 0 < qty <= 50 and price is not None and len(name) >= 2:
                items.append(ReceiptItem(name=name, qty=qty, price=price))
                if len(items) >= 25:
                    break
                continue

        m = col_re.match(line)
        if m:
            name = m.group(1).strip()
            qty = int(m.group(2))
            price = _parse_numeric_token(m.group(3))
            if 0 < qty <= 50 and price is not None and len(name) >= 2:
                items.append(ReceiptItem(name=name, qty=qty, price=price))
                if len(items) >= 25:
                    break
                continue

        m = simple_dec_re.match(line)
        if m:
            name = m.group(1).strip()
            price = _parse_numeric_token(m.group(2))
            if price is not None and len(name) >= 2:
                items.append(ReceiptItem(name=name, qty=1, price=price))
                if len(items) >= 25:
                    break

    return items


def suggest_category_and_nature(merchant: str, text: str) -> tuple[ExpenseCategory, ExpenseNature]:
    hay = f"{merchant} {text}".lower()

    if re.search(r"\b(?:zolo|stanza|colive|hostel|pg\b|rent|landlord|lease|room\s*rent|broadband|wifi|jiofiber|airtel\s*xstream)\b", hay):
        return "Rent", "fixed"
    if re.search(r"(?:foods?\b|mess|canteen|cafe|chai|tea|coffee|bakery|sweet|restaurant|dhaba|kitchen|biryani|thali|swiggy|zomato|blinkit|zepto|instamart|dmart|bigbasket|grocery|milk|bread)", hay):
        return "Food", "variable"
    if re.search(r"\b(?:petrol|diesel|fuel|hpcl|bpcl|iocl|indian\s*oil|shell|cng|metro|uber|ola|rapido|auto|bus|train|irctc|transport|mtc|bmtc|dtc)\b", hay):
        return "Fuel", "variable"
    if re.search(r"\b(?:laundry|dhobi|dry\s*clean|ironing|wash)\b", hay):
        return "Laundry", "variable"
    if re.search(r"\b(?:book|stationery|xerox|print|tuition|course|exam|college|university|fee|udemy|coursera)\b", hay):
        return "Education", "variable"
    if re.search(r"\b(?:movie|cinema|pvr|inox|bookmyshow|netflix|spotify|prime|hotstar|gaming|steam)\b", hay):
        return "Entertainment", "variable"
    if re.search(r"\b(?:amazon|flipkart|myntra|ajio|meesho|mart|store|bazaar|bazar|decathlon|shopping)\b", hay):
        return "Shopping", "variable"

    return "Miscellaneous", "variable"


HISTORY_NAV_STOP = re.compile(
    r"^(?:history|search|q\s+search|home|alerts|wealth|loan|loans|insurance|all\s+categories|filters?)$",
    re.IGNORECASE,
)
HISTORY_META_LINE = re.compile(
    r"^(?:paid\s+to|sent\s+to|received\s+from|credited\s+to|money\s+received|refund\s+from)$",
    re.IGNORECASE,
)
HISTORY_AMOUNT_ROW = re.compile(
    r"^(?P<head>.+?)\s{1,}(?P<sign>[+-])?\s*(?:₹|rs\.?|inr)?\s*(?P<amt>\d[\d,]*(?:\.\d{1,2})?)\s*$",
    re.IGNORECASE,
)


def extract_history_transactions(
    text: str,
    today_iso: str,
    slip_hint: Optional[SlipHint] = None,
) -> list[ExtractedTransactionItem]:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    # Detect whether screenshot looks like a transaction history feed
    history_markers = sum(
        1
        for line in lines
        if re.search(r"\b(?:debited\s+from|credited\s+to|paid\s+to|received\s+from|sent\s+to)\b", line, re.IGNORECASE)
    )
    if history_markers < 2 and not any(line.lower() == "history" for line in lines[:5]):
        return []

    default_pm = detect_payment_method(text, slip_hint)
    if any(line.lower() == "history" for line in lines[:5]) and "debited from" in text.lower():
        default_pm = "UPI - PhonePe"

    extracted: list[ExtractedTransactionItem] = []
    pending_direction: Optional[Literal["expense", "income"]] = None

    for idx, line in enumerate(lines):
        lower = line.lower()
        if HISTORY_NAV_STOP.match(line):
            continue
        if re.match(r"^\d{1,2}:\d{2}\b", line):
            continue
        if re.search(r"\b(?:debited\s+from|credited\s+to)\b", lower):
            if extracted and re.search(r"\b(?:\d{1,2}\s+[a-z]{3,9}|yesterday|today)\b", lower):
                row_date = extract_date_from_text(line, today_iso)
                extracted[-1].date = row_date
            if "credited to" in lower and extracted:
                extracted[-1].type = "income"
                extracted[-1].category = "Miscellaneous"
            pending_direction = None
            continue
        if HISTORY_META_LINE.match(line):
            pending_direction = (
                "income"
                if re.search(r"received|credited|refund", lower)
                else "expense"
            )
            continue

        row_match = HISTORY_AMOUNT_ROW.match(line)
        if not row_match:
            continue

        raw_head = row_match.group("head").strip()
        # Strip inline direction prefix ("Paid to Foo", "Received from Bar")
        tx_type: Literal["expense", "income"] = pending_direction or "expense"
        if re.match(r"^(?:received\s+from|credited\s+to|refund\s+from)\b", raw_head, re.IGNORECASE):
            tx_type = "income"
            raw_head = re.sub(r"^(?:received\s+from|credited\s+to|refund\s+from)\s*", "", raw_head, flags=re.IGNORECASE)
        elif re.match(r"^(?:paid\s+to|sent\s+to)\b", raw_head, re.IGNORECASE):
            tx_type = "expense"
            raw_head = re.sub(r"^(?:paid\s+to|sent\s+to)\s*", "", raw_head, flags=re.IGNORECASE)

        if row_match.group("sign") == "+":
            tx_type = "income"

        merchant = _clean_merchant_name(raw_head)
        amount = _parse_numeric_token(row_match.group("amt"))
        if not merchant or len(merchant) < 2 or not re.search(r"[a-zA-Z]{2}", merchant):
            continue
        if HISTORY_NAV_STOP.match(merchant) or MERCHANT_SKIP_PATTERN.match(merchant):
            continue
        if amount is None:
            continue

        # Look ahead 1 line for date/bank hint ("01 Dec  Debited from")
        next_line = lines[idx + 1] if idx + 1 < len(lines) else ""
        row_date = extract_date_from_text(next_line, today_iso)
        if tx_type == "income":
            category: str = "Refund" if "refund" in merchant.lower() else "Miscellaneous"
            expense_nature: ExpenseNature = "variable"
        else:
            category, expense_nature = suggest_category_and_nature(merchant, line)

        extracted.append(
            ExtractedTransactionItem(
                type=tx_type,
                merchant=merchant[:80],
                amount=amount,
                date=row_date,
                category=category,
                expenseNature=expense_nature,
                paymentMethod=default_pm,
                upiRef="",
                notes="Extracted from history screenshot",
            )
        )
        pending_direction = None

    return extracted if len(extracted) >= 2 else []


def parse_ocr_text(
    text: str,
    confidence: Optional[float],
    today_iso: str,
    slip_hint: Optional[SlipHint] = None,
) -> ParsedReceiptData:
    trimmed = text.strip()
    warnings: list[str] = []

    if not trimmed:
        warnings.append("No readable text was detected in this document.")
    elif confidence is not None and confidence < 45:
        warnings.append(f"Low Python OCR confidence ({round(confidence)}%). Verify merchant and amount.")

    parsed_confidence = max(0, min(100, round(confidence))) if confidence is not None else None

    history_rows = extract_history_transactions(trimmed, today_iso, slip_hint)
    if history_rows:
        first = history_rows[0]
        return ParsedReceiptData(
            merchant=first.merchant,
            amount=first.amount,
            date=first.date,
            category=first.category if first.type == "expense" else "Miscellaneous",
            expenseNature=first.expenseNature,
            paymentMethod=first.paymentMethod,
            upiRef="",
            items=[],
            transactions=history_rows,
            confidence=parsed_confidence,
            rawText=trimmed,
            warnings=[
                f"Detected {len(history_rows)} separate transactions in this history screenshot. Review each row before saving."
            ] + warnings,
        )

    merchant = extract_merchant(trimmed)
    amount = extract_amount(trimmed)
    date = extract_date_from_text(trimmed, today_iso)
    upi_ref = extract_upi_ref(trimmed)
    payment_method = detect_payment_method(trimmed, slip_hint)
    items = extract_line_items(trimmed)
    category, expense_nature = suggest_category_and_nature(merchant, trimmed)

    if not merchant:
        warnings.append("Merchant name could not be identified automatically.")
    if amount is None:
        warnings.append("Rupee amount could not be extracted confidently.")

    single_rows = (
        [
            ExtractedTransactionItem(
                type="expense",
                merchant=merchant,
                amount=amount,
                date=date,
                category=category,
                expenseNature=expense_nature,
                paymentMethod=payment_method,
                upiRef=upi_ref,
                notes="",
            )
        ]
        if merchant and amount is not None
        else []
    )

    return ParsedReceiptData(
        merchant=merchant,
        amount=amount,
        date=date,
        category=category,
        expenseNature=expense_nature,
        paymentMethod=payment_method,
        upiRef=upi_ref,
        items=items,
        transactions=single_rows,
        confidence=parsed_confidence,
        rawText=trimmed,
        warnings=warnings,
    )
