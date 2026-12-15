import type { Transaction } from './types';
import type {
  BudgetPeriod,
  BudgetPeriodMode,
  BudgetStatusThresholds,
  FinancialCalculationSummary,
} from './financeTypes';

const DAY_MS = 86_400_000;
const DEFAULT_THRESHOLDS: BudgetStatusThresholds = { warningPct: 80, overspendPct: 100 };

function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : null;
}

function toIsoDate(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function toPaise(amount: number): number {
  return Math.round((Number.isFinite(amount) ? amount : 0) * 100);
}

export function getLocalIsoDate(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatPeriodDate(value: string): string {
  const date = parseIsoDate(value);
  if (!date) return value;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatBudgetPeriodLabel(startDate: string, endDate: string): string {
  return `${formatPeriodDate(startDate)} – ${formatPeriodDate(endDate)}`;
}

function sumPaise(transactions: Transaction[]): number {
  return transactions.reduce((sum, transaction) => sum + toPaise(transaction.amount), 0);
}

function inclusiveDayCount(startDate: string, endDate: string): number {
  const start = parseIsoDate(startDate)?.getTime();
  const end = parseIsoDate(endDate)?.getTime();
  return start !== undefined && end !== undefined && end >= start
    ? Math.floor((end - start) / DAY_MS) + 1
    : 0;
}

/**
 * Calendar periods use the selected month. Custom periods are selected by their
 * ending month, so day 15 selected for December runs Nov 15–Dec 14. Each date is
 * calculated from the requested anchor day rather than by mutating prior dates.
 */
export function getBudgetPeriod(
  monthKey: string,
  cycleStartDay = 1,
  mode: BudgetPeriodMode = cycleStartDay > 1 ? 'custom' : 'calendar',
): BudgetPeriod {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) throw new Error(`Invalid budget month: ${monthKey}`);
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) throw new Error(`Invalid budget month: ${monthKey}`);

  const requestedDay = Number.isFinite(cycleStartDay)
    ? Math.max(1, Math.min(31, Math.floor(cycleStartDay)))
    : 1;
  const currentMonthStart = new Date(Date.UTC(year, monthIndex, 1));
  const periodStartDay = mode === 'calendar' ? 1 : requestedDay;
  const startMonth = periodStartDay === 1
    ? currentMonthStart
    : new Date(Date.UTC(year, monthIndex - 1, 1));
  const startMonthLength = new Date(Date.UTC(startMonth.getUTCFullYear(), startMonth.getUTCMonth() + 1, 0)).getUTCDate();
  const referenceMonthLength = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const start = new Date(Date.UTC(
    startMonth.getUTCFullYear(),
    startMonth.getUTCMonth(),
    Math.min(periodStartDay, startMonthLength),
  ));
  const nextStart = periodStartDay === 1
    ? new Date(Date.UTC(year, monthIndex + 1, 1))
    : new Date(Date.UTC(year, monthIndex, Math.min(periodStartDay, referenceMonthLength)));
  const end = new Date(nextStart.getTime() - DAY_MS);
  const startDate = toIsoDate(start);
  const endDate = toIsoDate(end);

  return {
    monthKey,
    startDate,
    endDate,
    daysInPeriod: inclusiveDayCount(startDate, endDate),
    label: formatBudgetPeriodLabel(startDate, endDate),
    mode,
    cycleStartDay: requestedDay,
  };
}

/** Only recorded ledger transactions in the selected period and on/before asOfDate count. */
export function getTransactionsInBudgetPeriod(
  transactions: Transaction[],
  period: BudgetPeriod,
  asOfDate: string,
): Transaction[] {
  return transactions.filter((transaction) =>
    transaction.date >= period.startDate &&
    transaction.date <= period.endDate &&
    transaction.date <= asOfDate
  );
}

function elapsedPeriodDays(period: BudgetPeriod, asOfDate: string): number {
  if (asOfDate < period.startDate) return 0;
  if (asOfDate >= period.endDate) return period.daysInPeriod;
  return inclusiveDayCount(period.startDate, asOfDate);
}

export function calculateFinancialSummary(args: {
  transactions: Transaction[];
  period: BudgetPeriod;
  savingsReserve: number;
  asOfDate: string;
  thresholds?: BudgetStatusThresholds;
}): FinancialCalculationSummary {
  const { transactions, period, asOfDate } = args;
  const reservePaise = Math.max(0, toPaise(args.savingsReserve));
  const warningPct = Number.isFinite(args.thresholds?.warningPct) && args.thresholds!.warningPct >= 0
    ? args.thresholds!.warningPct
    : DEFAULT_THRESHOLDS.warningPct;
  const overspendPct = Number.isFinite(args.thresholds?.overspendPct) && args.thresholds!.overspendPct > warningPct
    ? args.thresholds!.overspendPct
    : Math.max(DEFAULT_THRESHOLDS.overspendPct, warningPct + 0.01);
  const periodTransactions = getTransactionsInBudgetPeriod(transactions, period, asOfDate);
  const incomePaise = sumPaise(periodTransactions.filter((transaction) => transaction.type === 'income'));
  const expenses = periodTransactions.filter((transaction) =>
    transaction.type === 'expense' && !transaction.isSavingsContribution
  );
  const fixedPaise = sumPaise(expenses.filter((transaction) => transaction.expenseNature === 'fixed'));
  const variablePaise = sumPaise(expenses.filter((transaction) => transaction.expenseNature !== 'fixed'));
  const spendablePaise = incomePaise - fixedPaise - reservePaise;
  const remainingPaise = spendablePaise - variablePaise;
  const elapsedDays = elapsedPeriodDays(period, asOfDate);
  const daysRemaining = Math.max(0, period.daysInPeriod - elapsedDays);
  const dailySafePaise = daysRemaining > 0 ? Math.max(0, remainingPaise) / daysRemaining : 0;
  const projectedVariablePaise = elapsedDays > 0
    ? (variablePaise / elapsedDays) * period.daysInPeriod
    : 0;
  const budgetUtilizationPct = spendablePaise > 0
    ? (variablePaise / spendablePaise) * 100
    : null;
  const projectedUtilizationPct = spendablePaise > 0
    ? (projectedVariablePaise / spendablePaise) * 100
    : null;
  const projectedPct = projectedUtilizationPct ?? (projectedVariablePaise > 0 ? Infinity : 0);
  const projectedBudgetStatus = projectedPct > overspendPct
    ? 'overspending'
    : projectedPct >= warningPct
      ? 'warning'
      : 'healthy';
  const hasVariableSpendingHistory = variablePaise > 0;
  const budgetCondition = incomePaise < fixedPaise
    ? 'insufficient_income_to_cover_fixed'
    : incomePaise - fixedPaise < reservePaise
      ? 'savings_reserve_exceeds_post_fixed_income'
      : variablePaise > spendablePaise
        ? 'variable_expenses_exceed_remaining_spendable'
        : elapsedDays > 0 && projectedVariablePaise > spendablePaise
          ? 'projected_spending_exceeds_budget'
          : 'healthy';

  return {
    period,
    transactions: periodTransactions,
    totalIncome: incomePaise / 100,
    fixedExpenses: fixedPaise / 100,
    variableExpenses: variablePaise / 100,
    savingsReserve: reservePaise / 100,
    spendableBudget: spendablePaise / 100,
    remainingBudget: remainingPaise / 100,
    elapsedDays,
    daysRemaining,
    dailySafeToSpend: dailySafePaise / 100,
    budgetUtilizationPct,
    projectedVariableExpenses: projectedVariablePaise / 100,
    projectedUtilizationPct,
    projectedBudgetStatus,
    budgetCondition,
    hasVariableSpendingHistory,
  };
}
