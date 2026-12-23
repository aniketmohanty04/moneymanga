import { detectPossibleDuplicate } from './duplicateDetector.ts';
import type { OcrExtractedTransaction, OcrExtractionResult, ReceiptLineItem } from './ocrParser.ts';
import { normalizeMerchant } from './recurringCalculations.ts';
import type { Transaction } from './types.ts';

export interface BatchReviewRow extends OcrExtractedTransaction {
  rowId: string;
  included: boolean;
  keepDuplicate: boolean;
  sourceFileId: string;
  sourceFileName: string;
  items?: ReceiptLineItem[];
  crossFileOverlapReason?: string;
}

export interface BatchSourceMeta {
  fileId: string;
  fileName: string;
  createId?: () => string;
}

const defaultIdFactory = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function buildBatchRowsFromExtraction(
  extraction: OcrExtractionResult,
  source: BatchSourceMeta
): BatchReviewRow[] {
  const createId = source.createId ?? defaultIdFactory;
  const rows = extraction.transactions ?? [];

  if (rows.length > 0) {
    return rows.map((tx, idx) => ({
      ...tx,
      rowId: `${source.fileId}-${idx}-${createId()}`,
      included: true,
      keepDuplicate: false,
      sourceFileId: source.fileId,
      sourceFileName: source.fileName,
      items: rows.length === 1 && extraction.items.length > 0 ? extraction.items : undefined,
    }));
  }

  return [
    {
      type: 'expense',
      merchant: extraction.merchant,
      amount: extraction.amount ?? 0,
      date: extraction.date,
      category: extraction.category,
      expenseNature: extraction.expenseNature,
      paymentMethod: extraction.paymentMethod,
      upiRef: extraction.upiRef,
      notes:
        extraction.items.length > 0
          ? `${extraction.items.length} line item${extraction.items.length === 1 ? '' : 's'} from ${source.fileName}`
          : `Proof: ${source.fileName}`,
      rowId: `${source.fileId}-0-${createId()}`,
      included: true,
      keepDuplicate: false,
      sourceFileId: source.fileId,
      sourceFileName: source.fileName,
      items: extraction.items.length > 0 ? extraction.items : undefined,
    },
  ];
}

function toComparableSyntheticTransaction(row: BatchReviewRow): Transaction {
  return {
    id: row.rowId,
    type: row.type,
    expenseNature: row.expenseNature,
    merchant: row.merchant,
    amount: row.amount,
    date: row.date,
    category: row.category,
    paymentMethod: row.paymentMethod,
    source: 'scanner',
    upiRef: row.upiRef || undefined,
    notes: row.notes || undefined,
  };
}

/**
 * Flags overlapping transactions across *different* uploaded screenshots (for example
 * overlapping PhonePe scroll captures or a receipt + UPI slip pair), while preserving
 * legitimate repeated payments inside the same screenshot.
 */
export function findCrossFileBatchOverlap(
  candidate: BatchReviewRow,
  earlierRows: BatchReviewRow[]
): string | null {
  const fromOtherFiles = earlierRows.filter((other) => other.sourceFileId !== candidate.sourceFileId);
  if (fromOtherFiles.length === 0) return null;

  if (candidate.type === 'expense') {
    const dup = detectPossibleDuplicate(
      {
        type: candidate.type,
        merchant: candidate.merchant,
        amount: candidate.amount,
        date: candidate.date,
        upiRef: candidate.upiRef,
      },
      fromOtherFiles.map(toComparableSyntheticTransaction)
    );
    if (dup) {
      const matched = fromOtherFiles.find((r) => r.rowId === dup.transaction.id);
      return matched
        ? `Also extracted from "${matched.sourceFileName}" (${dup.transaction.merchant} · ₹${dup.transaction.amount}).`
        : dup.reason;
    }
    return null;
  }

  const normMerchant = normalizeMerchant(candidate.merchant);
  if (!normMerchant) return null;
  const incomeMatch = fromOtherFiles.find((other) => {
    if (other.type !== 'income') return false;
    if (
      candidate.upiRef &&
      candidate.upiRef.trim().length > 4 &&
      other.upiRef &&
      other.upiRef.trim().toLowerCase() === candidate.upiRef.trim().toLowerCase()
    ) {
      return true;
    }
    return (
      Math.abs(other.amount - candidate.amount) < 0.01 &&
      other.date === candidate.date &&
      normalizeMerchant(other.merchant) === normMerchant
    );
  });

  return incomeMatch
    ? `Also extracted from "${incomeMatch.sourceFileName}" (${incomeMatch.merchant} · ₹${incomeMatch.amount}).`
    : null;
}

export function annotateCrossFileBatchOverlaps(rows: BatchReviewRow[]): BatchReviewRow[] {
  const seen: BatchReviewRow[] = [];
  return rows.map((row) => {
    const overlapReason = findCrossFileBatchOverlap(row, seen);
    const annotated: BatchReviewRow = overlapReason
      ? {
          ...row,
          included: false,
          crossFileOverlapReason: overlapReason,
        }
      : {
          ...row,
          crossFileOverlapReason: undefined,
        };
    seen.push(annotated);
    return annotated;
  });
}
