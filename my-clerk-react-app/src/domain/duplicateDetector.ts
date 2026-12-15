import type { Transaction } from './types';
import { normalizeMerchant } from './recurringCalculations.ts';

export interface DuplicateMatch {
  transaction: Transaction;
  confidence: 'high' | 'medium';
  reason: string;
}

function dateDiffDays(a: string, b: string): number {
  const t1 = Date.parse(`${a}T00:00:00Z`);
  const t2 = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 999;
  return Math.abs(Math.round((t1 - t2) / (1000 * 60 * 60 * 24)));
}

export function detectPossibleDuplicate(
  candidate: {
    type?: 'income' | 'expense';
    merchant: string;
    amount: number;
    date: string;
    upiRef?: string;
  },
  existing: Transaction[]
): DuplicateMatch | null {
  if (candidate.type === 'income') return null;
  const normCandidate = normalizeMerchant(candidate.merchant);
  if (!normCandidate) return null;

  // 1. Exact UPI Reference match
  if (candidate.upiRef && candidate.upiRef.trim().length > 4) {
    const refMatch = existing.find(
      (t) =>
        t.type === 'expense' &&
        t.upiRef &&
        t.upiRef.trim().toLowerCase() === candidate.upiRef!.trim().toLowerCase()
    );
    if (refMatch) {
      return {
        transaction: refMatch,
        confidence: 'high',
        reason: `Matches existing transaction "${refMatch.merchant}" with identical UPI reference ${refMatch.upiRef}.`,
      };
    }
  }

  // 2. Same amount + same/similar merchant within 2 days
  for (const t of existing) {
    if (t.type !== 'expense') continue;
    if (t.isSavingsContribution) continue;
    const sameAmount = Math.abs(t.amount - candidate.amount) < 0.01;
    const daysApart = dateDiffDays(t.date, candidate.date);
    const normExisting = normalizeMerchant(t.merchant);
    const merchantOverlap = normExisting === normCandidate || (
      normExisting.length >= 4 && normCandidate.length >= 4 &&
      (normExisting.includes(normCandidate) || normCandidate.includes(normExisting))
    );

    if (sameAmount && daysApart <= 2 && merchantOverlap) {
      return {
        transaction: t,
        confidence: daysApart === 0 ? 'high' : 'medium',
        reason: `Same amount (₹${t.amount}) paid to ${t.merchant} on ${t.date}. A receipt and UPI screenshot for one payment should be linked, not logged twice.`,
      };
    }
  }

  return null;
}
