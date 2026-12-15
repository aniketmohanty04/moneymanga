import type { Category, ExpenseCategory, ExpenseNature, PaymentMethod, SupportingDoc, TransactionType } from './types';
import { isValidIsoDate } from './recurringCalculations.ts';

export type ReceiptLineItem = NonNullable<SupportingDoc['items']>[number];

export interface OcrExtractedTransaction {
  type: TransactionType;
  merchant: string;
  amount: number;
  date: string;
  category: Category;
  expenseNature: ExpenseNature;
  paymentMethod: PaymentMethod;
  upiRef: string;
  notes: string;
}

export interface OcrParseInput {
  text: string;
  confidence: number;
  slipHint?: 'phonepe' | 'gpay' | 'upi' | 'receipt';
  todayIso: string;
}

export interface OcrExtractionResult {
  merchant: string;
  amount: number | null;
  date: string;
  category: ExpenseCategory;
  expenseNature: ExpenseNature;
  paymentMethod: PaymentMethod;
  upiRef: string;
  items: ReceiptLineItem[];
  transactions?: OcrExtractedTransaction[];
  confidence: number | null;
  rawText: string;
  warnings: string[];
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function toIsoDate(year: number, month: number, day: number): string | null {
  const fullYear = year < 100 ? 2000 + year : year;
  if (fullYear < 2020 || fullYear > 2035) return null;
  const iso = `${String(fullYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
}

export function extractDateFromText(text: string, fallbackIso: string): string {
  // 1. YYYY-MM-DD or YYYY/MM/DD
  for (const match of text.matchAll(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/g)) {
    const iso = toIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
    if (iso) return iso;
  }

  // 2. DD MMM YYYY or DD-MMM-YYYY (e.g. 10 Dec 2026, 2 Dec, 26)
  for (const match of text.matchAll(/\b(\d{1,2})[\s\-/,]+([a-zA-Z]{3,9})[\s\-/,]+(\d{2,4})\b/g)) {
    const month = MONTHS[match[2].toLowerCase()];
    if (!month) continue;
    const iso = toIsoDate(Number(match[3]), month, Number(match[1]));
    if (iso) return iso;
  }

  // 3. MMM DD, YYYY (e.g. Dec 10, 2026)
  for (const match of text.matchAll(/\b([a-zA-Z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})\b/g)) {
    const month = MONTHS[match[1].toLowerCase()];
    if (!month) continue;
    const iso = toIsoDate(Number(match[3]), month, Number(match[2]));
    if (iso) return iso;
  }

  // 4. DD/MM/YYYY or DD-MM-YYYY (Indian date order preferred)
  for (const match of text.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/g)) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);
    const iso = toIsoDate(year, second, first) ?? toIsoDate(year, first, second);
    if (iso) return iso;
  }

  return fallbackIso;
}

export function detectPaymentMethod(
  text: string,
  slipHint?: OcrParseInput['slipHint']
): PaymentMethod {
  const lower = text.toLowerCase();
  if (lower.includes('phonepe') || /@(?:ybl|ibl|axl)\b/.test(lower)) {
    return 'UPI - PhonePe';
  }
  if (
    lower.includes('google pay') ||
    lower.includes('gpay') ||
    /@(?:okicici|okhdfcbank|oksbi|okaxis)\b/.test(lower)
  ) {
    return 'UPI - GPay';
  }
  if (lower.includes('paytm') || /@(?:paytm|ptyes|ptsbi|ptaxis)\b/.test(lower)) {
    return 'UPI - Paytm';
  }
  if (/\b(?:debit\s*card|credit\s*card|visa|mastercard|rupay|pos\s*txn)\b/.test(lower)) {
    return 'Debit Card';
  }
  if (/\b(?:neft|imps|rtgs|bank\s*transfer|net\s*banking)\b/.test(lower)) {
    return 'Bank Transfer';
  }
  if (/\bcash\b/.test(lower) && !/\bcashback\b|\bcashier\b/.test(lower)) {
    return 'Cash';
  }

  if (slipHint === 'phonepe') return 'UPI - PhonePe';
  if (slipHint === 'gpay') return 'UPI - GPay';
  if (slipHint === 'receipt') return 'Cash';
  return 'UPI - PhonePe';
}

export function extractUpiRef(text: string): string {
  const lines = text.split(/\r?\n/);

  // Prefer canonical 12-digit UTR / UPI Ref No before app-specific Transaction IDs
  const priorityPatterns = [
    /(?:utr(?:\s*no\.?)?|upi\s*ref(?:erence)?(?:\s*no\.?|\s*id)?)\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\/\-]{4,29})?/i,
    /(?:upi\s*transaction\s*id|transaction\s*id|txn\s*id|ref(?:erence)?\s*(?:no\.?|id|#))\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\/\-]{4,29})?/i,
  ];
  for (const labelPattern of priorityPatterns) {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      const match = labelPattern.exec(line);
      if (!match) continue;
      const inlineVal = match[1]?.trim();
      if (inlineVal && /\d{4}/.test(inlineVal)) {
        return inlineVal;
      }
      const nextLine = lines[i + 1]?.trim();
      if (nextLine) {
        const nextToken = nextLine.match(/^([A-Z0-9][A-Z0-9\/\-]{4,29})\b/i)?.[1];
        if (nextToken && /\d{4}/.test(nextToken)) {
          return nextToken;
        }
      }
    }
  }

  // PhonePe transaction ID format (e.g. T2612101425019283746501)
  const phonePeTxn = text.match(/\b(T\d{14,26})\b/);
  if (phonePeTxn) return phonePeTxn[1];

  // Standalone 12-digit UTR / RRN on lines mentioning upi / utr / ref / transfer
  for (const line of lines) {
    if (/(?:utr|upi|rrn|ref|transaction|paid)/i.test(line)) {
      const twelve = line.match(/\b(\d{12})\b/);
      if (twelve) return twelve[1];
    }
  }

  // Printed bill / invoice number fallback
  const billMatch = text.match(/(?:bill|invoice|receipt)\s*(?:no\.?|number|#)\s*[:#\-]?\s*([A-Z0-9\/\-]{3,20})/i);
  if (billMatch && /\d/.test(billMatch[1])) {
    return billMatch[1];
  }

  return '';
}

function parseNumericToken(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').replace(/\s+/g, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0 || num > 10_000_000) return null;
  // Reject integer values that look like 10-digit mobile numbers or 12-digit UTRs without decimals
  if (!cleaned.includes('.') && cleaned.length >= 10) return null;
  return Math.round(num * 100) / 100;
}

export function extractAmount(text: string): number | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let bestScore = -Infinity;
  let bestAmount: number | null = null;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const lower = line.toLowerCase();

    // Skip obvious non-payment-total lines
    if (
      /(?:balance|cashback|saved|saving|mobile|phone|ph\.?|tel|gstin|fssai|utr|transaction\s*id|ref\s*no|invoice\s*no|bill\s*no|date|time|a\/c|account|card\s*xx)/i.test(lower) &&
      !/(?:grand\s*total|net\s*(?:total|payable|amount)|total\s*(?:amount|payable|paid)?|amount\s*paid|paid\s*(?:to|₹|rs|inr))/i.test(lower)
    ) {
      continue;
    }

    // Strip date/time substrings so numbers inside 10/12/2026 or 14:30 are not mistaken for amounts
    const sanitized = line
      .replace(/\b\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}\b/g, ' ')
      .replace(/\b20\d{2}[-\/.]\d{1,2}[-\/.]\d{1,2}\b/g, ' ')
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');

    const currencyMatches = [
      ...sanitized.matchAll(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/gi),
    ];
    const numberMatches =
      currencyMatches.length > 0
        ? currencyMatches.map((m) => ({ raw: m[1], hasCurrency: true }))
        : [...sanitized.matchAll(/(?<![\d.])(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d{1,7}\.\d{2}|\b\d{2,6}\b)(?![%\d.])/g)]
            .map((m) => ({ raw: m[1], hasCurrency: false }));

    for (const candidate of numberMatches) {
      const value = parseNumericToken(candidate.raw);
      if (value === null) continue;

      let score = 0;
      if (candidate.hasCurrency) score += 25;
      if (/\b(?:grand\s*total|net\s*payable|total\s*payable|amount\s*paid|paid\s*successfully)\b/i.test(lower)) score += 60;
      else if (/\b(?:total|paid|payable|bill\s*amount)\b/i.test(lower) && !/\bsubtotal\b/i.test(lower)) score += 45;
      else if (/\bsubtotal\b/i.test(lower)) score += 15;
      if (/^(?:₹|rs\.?|inr)?\s*[\d,]+(?:\.\d{1,2})?$/i.test(line)) score += 22;
      if (/\.\d{2}\b/.test(candidate.raw)) score += 8;
      if (idx < 5) score += 5;
      if (/(?:cgst|sgst|igst|gst|discount|round\s*off|qty|tax)\b/i.test(lower)) score -= 30;
      // Avoid tiny single-digit quantities unless explicitly currency-prefixed
      if (!candidate.hasCurrency && value < 10 && !/\.\d{2}\b/.test(candidate.raw)) score -= 25;

      if (score > bestScore || (score === bestScore && bestAmount !== null && value > bestAmount)) {
        bestScore = score;
        bestAmount = value;
      }
    }
  }

  return bestScore > 0 ? bestAmount : null;
}

const MERCHANT_SKIP_PATTERN = /^(?:transaction\s*successful|payment\s*successful|paid\s*successfully|payment\s*receipt|tax\s*invoice|cash\s*memo|invoice|receipt|bill|welcome|thank\s*you|google\s*pay|phonepe|paytm|upi|banking\s*name|transfer\s*details|powered\s*by|debited\s*from|credited\s*to)/i;

function cleanMerchantName(raw: string): string {
  return raw
    .replace(/\b[a-z0-9._-]+@[a-z0-9]+\b/gi, '')
    .replace(/(?:₹|rs\.?|inr)\s*[\d,]+(?:\.\d{1,2})?/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[:\-\s]+|[:\-\s]+$/g, '')
    .trim();
}

export function extractMerchant(text: string): string {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  // 1. Explicit "Paid to X" / "Paid to\nX" / "To X" / "Merchant: X"
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const inlineMatch = /^(?:paid\s+to|sent\s+to|to|merchant(?:\s*name)?|payee|beneficiary|transfer\s+to)(?:\s*[:\-]\s*|\s+|$)(.*)$/i.exec(line);
    if (inlineMatch) {
      const cleaned = cleanMerchantName(inlineMatch[1] ?? '');
      if (cleaned.length >= 2 && !MERCHANT_SKIP_PATTERN.test(cleaned) && /[a-zA-Z]{2}/.test(cleaned)) {
        return cleaned.slice(0, 80);
      }
      const nextCleaned = lines[i + 1] ? cleanMerchantName(lines[i + 1]) : '';
      if (nextCleaned.length >= 2 && !MERCHANT_SKIP_PATTERN.test(nextCleaned) && /[a-zA-Z]{2}/.test(nextCleaned)) {
        return nextCleaned.slice(0, 80);
      }
    }
  }

  // 2. Printed bill / shop header from top lines
  for (const line of lines.slice(0, 8)) {
    if (MERCHANT_SKIP_PATTERN.test(line)) continue;
    if (/(?:gstin|fssai|ph\.?|phone|mobile|tel|date|time|bill\s*no|invoice\s*no|utr|@)/i.test(line)) continue;
    if (/\b\d{1,2}:\d{2}\b/.test(line)) continue;
    if (/\b\d{1,2}[\s\-\/,]+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i.test(line)) continue;
    if (/^\d[\d\s,.\-\/:]+$/.test(line)) continue;
    const cleaned = cleanMerchantName(line);
    if (cleaned.length >= 2 && /[a-zA-Z]{2}/.test(cleaned)) {
      return cleaned.slice(0, 80);
    }
  }

  return '';
}

const ITEM_SKIP_WORDS = /\b(?:total|subtotal|sub\s*total|grand\s*total|cgst|sgst|igst|gst|tax|discount|round\s*off|net\s*payable|balance|cash|upi|change|amount|paid|thank\s*you|gstin|fssai)\b/i;

export function extractLineItems(text: string): ReceiptLineItem[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const items: ReceiptLineItem[] = [];

  for (const line of lines) {
    if (ITEM_SKIP_WORDS.test(line)) continue;

    // Pattern A: "2 x Veg Thali 120.00" or "2x Coffee 60"
    const prefixQty = /^(\d{1,2})\s*[xX*]\s+([A-Za-z][A-Za-z0-9\s&()'\/.\-]{1,45}?)\s+(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)$/.exec(line);
    if (prefixQty) {
      const qty = Number(prefixQty[1]);
      const name = prefixQty[2].trim();
      const price = parseNumericToken(prefixQty[3]);
      if (qty > 0 && qty <= 50 && price !== null && name.length >= 2) {
        items.push({ name, qty, price });
        if (items.length >= 25) break;
        continue;
      }
    }

    // Pattern B: "Special Veg Thali  1  150.00" or "Milk 500ml  2  64.00"
    const colMatch = /^([A-Za-z][A-Za-z0-9\s&()'\/.\-]{1,45}?)\s{1,}(\d{1,2})\s+(?:₹|rs\.?\s*)?([\d,]+\.\d{2}|\d{2,5})$/.exec(line);
    if (colMatch) {
      const name = colMatch[1].trim();
      const qty = Number(colMatch[2]);
      const price = parseNumericToken(colMatch[3]);
      if (qty > 0 && qty <= 50 && price !== null && name.length >= 2) {
        items.push({ name, qty, price });
        if (items.length >= 25) break;
        continue;
      }
    }

    // Pattern C: "Buttermilk        30.00" (explicit decimal required to avoid random numbers)
    const simpleDecimal = /^([A-Za-z][A-Za-z0-9\s&()'\/.\-]{2,45}?)\s{2,}(?:₹|rs\.?\s*)?([\d,]+\.\d{2})$/.exec(line);
    if (simpleDecimal) {
      const name = simpleDecimal[1].trim();
      const price = parseNumericToken(simpleDecimal[2]);
      if (price !== null && name.length >= 2) {
        items.push({ name, qty: 1, price });
        if (items.length >= 25) break;
      }
    }
  }

  return items;
}

export function suggestCategoryAndNature(
  merchant: string,
  text: string
): { category: ExpenseCategory; expenseNature: ExpenseNature } {
  const hay = `${merchant} ${text}`.toLowerCase();

  if (/\b(?:zolo|stanza|colive|hostel|pg\b|rent|landlord|lease|room\s*rent|broadband|wifi|jiofiber|airtel\s*xstream)\b/.test(hay)) {
    return { category: 'Rent', expenseNature: 'fixed' };
  }
  if (/\b(?:mess|canteen|cafe|chai|tea|coffee|bakery|sweet|restaurant|dhaba|kitchen|biryani|thali|swiggy|zomato|blinkit|zepto|instamart|dmart|bigbasket|grocery|milk|bread)\b/.test(hay)) {
    return { category: 'Food', expenseNature: 'variable' };
  }
  if (/\b(?:petrol|diesel|fuel|hpcl|bpcl|iocl|indian\s*oil|shell|cng|metro|uber|ola|rapido|auto|bus|train|irctc)\b/.test(hay)) {
    return { category: 'Fuel', expenseNature: 'variable' };
  }
  if (/\b(?:laundry|dhobi|dry\s*clean|ironing|wash)\b/.test(hay)) {
    return { category: 'Laundry', expenseNature: 'variable' };
  }
  if (/\b(?:book|stationery|xerox|print|tuition|course|exam|college|university|fee|udemy|coursera)\b/.test(hay)) {
    return { category: 'Education', expenseNature: 'variable' };
  }
  if (/\b(?:movie|cinema|pvr|inox|bookmyshow|netflix|spotify|prime|hotstar|gaming|steam)\b/.test(hay)) {
    return { category: 'Entertainment', expenseNature: 'variable' };
  }
  if (/\b(?:amazon|flipkart|myntra|ajio|meesho|mart|store|bazaar|bazar|decathlon|shopping)\b/.test(hay)) {
    return { category: 'Shopping', expenseNature: 'variable' };
  }

  return { category: 'Miscellaneous', expenseNature: 'variable' };
}

export function parseOcrText({
  text,
  confidence,
  slipHint,
  todayIso,
}: OcrParseInput): OcrExtractionResult {
  const trimmed = text.trim();
  const warnings: string[] = [];

  if (!trimmed) {
    warnings.push('No readable text detected in this image.');
  } else if (confidence < 40) {
    warnings.push(`Low OCR confidence (${Math.round(confidence)}%). Double-check merchant and amount.`);
  }

  const merchant = extractMerchant(trimmed);
  const amount = extractAmount(trimmed);
  const date = extractDateFromText(trimmed, todayIso);
  const upiRef = extractUpiRef(trimmed);
  const paymentMethod = detectPaymentMethod(trimmed, slipHint);
  const items = extractLineItems(trimmed);
  const { category, expenseNature } = suggestCategoryAndNature(merchant, trimmed);

  if (!merchant) warnings.push('Merchant name could not be identified automatically.');
  if (amount === null) warnings.push('Rupee amount could not be extracted confidently.');

  return {
    merchant,
    amount,
    date,
    category,
    expenseNature,
    paymentMethod,
    upiRef,
    items,
    confidence: Math.round(confidence),
    rawText: trimmed,
    warnings,
  };
}
