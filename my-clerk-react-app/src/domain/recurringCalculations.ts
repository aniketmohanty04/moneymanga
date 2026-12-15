import type { RecurringDueStatus, RecurringExpense, RecurringFrequency, Transaction } from './types.ts';

const DAY_MS = 86_400_000;

function parseDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1]) &&
    date.getUTCMonth() === Number(match[2]) - 1 &&
    date.getUTCDate() === Number(match[3]) ? date : null;
}

function toDateString(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function isValidIsoDate(value: string): boolean {
  return parseDate(value) !== null;
}

export function normalizeMerchant(value: string): string {
  return value.normalize('NFKD').toLocaleLowerCase('en').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

export function addRecurringFrequency(
  dueDate: string,
  frequency: RecurringFrequency,
  billingDay?: number,
  billingMonth?: number,
): string {
  const due = parseDate(dueDate);
  if (!due) throw new Error(`Invalid recurring due date: ${dueDate}`);
  if (frequency === 'weekly') {
    return toDateString(new Date(due.getTime() + 7 * DAY_MS));
  }

  const anchorDay = Math.min(31, Math.max(1, Math.floor(billingDay ?? due.getUTCDate())));
  if (frequency === 'monthly') {
    const targetMonth = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 1));
    const monthLength = new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0)).getUTCDate();
    return toDateString(new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth(), Math.min(anchorDay, monthLength))));
  }

  const targetYear = due.getUTCFullYear() + 1;
  const anchorMonth = Math.min(12, Math.max(1, Math.floor(billingMonth ?? due.getUTCMonth() + 1))) - 1;
  const yearMonthLength = new Date(Date.UTC(targetYear, anchorMonth + 1, 0)).getUTCDate();
  return toDateString(new Date(Date.UTC(targetYear, anchorMonth, Math.min(anchorDay, yearMonthLength))));
}

function dayDistance(left: string, right: string): number {
  const a = parseDate(left)?.getTime();
  const b = parseDate(right)?.getTime();
  if (a === undefined || b === undefined) return Infinity;
  return Math.abs((a - b) / DAY_MS);
}

export function getRecurringAmountMatchTolerance(expectedAmount: number, actualAmount: number): number {
  if (!Number.isFinite(expectedAmount) || !Number.isFinite(actualAmount) || expectedAmount <= 0 || actualAmount <= 0) return 0;
  const amountBasis = Math.min(expectedAmount, actualAmount);
  const percentageTolerance = Math.round(amountBasis * 0.15 * 100) / 100;
  return Math.max(25, Math.min(500, percentageTolerance));
}

export function matchRecurringExpense(
  transaction: Pick<Transaction, 'type' | 'merchant' | 'amount' | 'date' | 'category' | 'recurringExpenseId' | 'recurringDueDate'>,
  expenses: RecurringExpense[],
): { expense: RecurringExpense; dueDate: string } | null {
  if (transaction.type !== 'expense' || !isValidIsoDate(transaction.date)) return null;
  const merchant = normalizeMerchant(transaction.merchant);
  if (!merchant) return null;
  const matches = expenses.flatMap((expense) => {
    if (!(expense.status === 'active' || (transaction.recurringExpenseId && expense.status === 'confirmation_needed')) || normalizeMerchant(expense.merchant) !== merchant) return [];
    if (transaction.recurringExpenseId && transaction.recurringExpenseId !== expense.id) return [];
    if (expense.category && transaction.category && expense.category !== transaction.category) return [];
    const dueDate = transaction.recurringDueDate ?? expense.nextPaymentDate;
    if (transaction.recurringExpenseId && dueDate !== expense.nextPaymentDate) return [];
    const amountDistance = Math.abs(expense.expectedAmount - transaction.amount);
    if (!transaction.recurringExpenseId && amountDistance > getRecurringAmountMatchTolerance(expense.expectedAmount, transaction.amount)) return [];
    const tolerance = expense.frequency === 'weekly' ? 2 : expense.frequency === 'monthly' ? 5 : 7;
    if (!transaction.recurringExpenseId && dayDistance(dueDate, transaction.date) > tolerance) return [];
    if (expense.paymentHistory.some((payment) => payment.dueDate === dueDate)) return [];
    return [{ expense, dueDate, amountDistance, dateDistance: dayDistance(dueDate, transaction.date) }];
  });
  matches.sort((a, b) => a.amountDistance - b.amountDistance || a.dateDistance - b.dateDistance);
  return matches[0] ? { expense: matches[0].expense, dueDate: matches[0].dueDate } : null;
}

export function getRecurringDueStatus(expense: RecurringExpense, today: string): RecurringDueStatus {
  if (expense.status === 'cancelled') return 'cancelled';
  if (expense.status === 'paused') return 'paused';
  if (expense.status === 'confirmation_needed') return 'confirmation_needed';
  if (expense.nextPaymentDate > today) return 'upcoming';
  if (expense.nextPaymentDate === today) return 'due_today';
  return expense.overdueConfirmedThrough && expense.overdueConfirmedThrough >= expense.nextPaymentDate
    ? 'overdue'
    : 'awaiting_confirmation';
}

export interface RecurringForecastItem {
  recurringId: string;
  merchant: string;
  amount: number;
  dueDate: string;
}

export function getRecurringForecast(
  expenses: RecurringExpense[],
  startDate: string,
  endDate: string,
): RecurringForecastItem[] {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || endDate < startDate) return [];
  const result: RecurringForecastItem[] = [];
  for (const expense of expenses) {
    if (expense.status !== 'active' && expense.status !== 'confirmation_needed') continue;
    let dueDate = expense.nextPaymentDate;
    if (!isValidIsoDate(dueDate)) continue;
    let guard = 0;
    while (dueDate < startDate && guard < 1200) {
      dueDate = addRecurringFrequency(dueDate, expense.frequency, expense.billingDay, expense.billingMonth);
      guard += 1;
    }
    while (dueDate <= endDate && guard < 2400) {
      result.push({ recurringId: expense.id, merchant: expense.merchant, amount: expense.expectedAmount, dueDate });
      dueDate = addRecurringFrequency(dueDate, expense.frequency, expense.billingDay, expense.billingMonth);
      guard += 1;
    }
  }
  return result.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.merchant.localeCompare(b.merchant));
}
