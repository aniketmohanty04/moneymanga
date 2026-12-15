import type {
  Budget,
  Category,
  DemoStoreState,
  ExpenseCategory,
  IncomeCategory,
  Transaction,
} from './types';
import { formatFullDate, formatShortDate, formatShortMonthLabel } from './formatters.ts';
import { calculateFinancialSummary, getBudgetPeriod, getLocalIsoDate, getTransactionsInBudgetPeriod } from './financeCalculations.ts';
import type { BudgetCondition, BudgetPeriodMode } from './financeTypes';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Food',
  'Rent',
  'Fuel',
  'Education',
  'Shopping',
  'Entertainment',
  'Laundry',
  'Miscellaneous',
];

export const INCOME_CATEGORIES: IncomeCategory[] = [
  'Allowance',
  'Salary',
  'Friend',
  'Scholarship',
  'Freelance',
  'Refund',
  'Miscellaneous',
];

export const CATEGORIES: ExpenseCategory[] = EXPENSE_CATEGORIES;

export const CATEGORY_DOT_COLORS: Record<Category, string> = {
  Rent: '#254E8E',
  Food: '#B45309',
  Fuel: '#0F766E',
  Education: '#4F46E5',
  Shopping: '#9333EA',
  Entertainment: '#BE185D',
  Laundry: '#5E554A',
  Miscellaneous: '#7B7266',
  Allowance: '#167A3A',
  Salary: '#15803D',
  Friend: '#0D9488',
  Scholarship: '#254E8E',
  Freelance: '#4F46E5',
  Refund: '#5E554A',
};

export interface CategoryProgressItem {
  budgetId: string;
  category: ExpenseCategory;
  limit: number;
  spent: number;
  remaining: number;
  percentUsed: number;
  alertThresholdPct: number;
  status: 'healthy' | 'approaching' | 'exceeded';
}

export interface RunwayPoint {
  day: number;
  label: string;
  actualCumulative: number | null;
  fixedCumulative: number | null;
  variableCumulative: number | null;
  projectedCumulative: number | null;
  ceiling: number;
}

export interface DashboardMetrics {
  activeMonth: string;
  budgetPeriodLabel: string;
  budgetPeriodEndLabel: string;
  budgetPeriodMode: BudgetPeriodMode;
  periodTransactions: Transaction[];
  availableBalance: number;
  monthlyIncome: number;
  monthlyExpenditure: number;
  monthlyBudgetCap: number;
  expenseBudgetCap: number;
  remainingBudget: number;
  dailySafeToSpend: number;
  daysElapsed: number;
  daysRemaining: number;
  daysInMonth: number;
  fixedExpenditure: number;
  variableExpenditure: number;
  budgetConsumedPct: number;
  budgetUtilizationPct: number | null;
  projectedVariableExpenses: number;
  projectedUtilizationPct: number | null;
  projectedBudgetStatus: 'healthy' | 'warning' | 'overspending';
  budgetCondition: BudgetCondition;
  hasVariableSpendingHistory: boolean;
  savingsReserve: number;
  categoryProgress: CategoryProgressItem[];
  warnings: CategoryProgressItem[];
  runwaySeries: RunwayPoint[];
}

export function getMonthTransactions(
  transactions: Transaction[],
  ym: string
): Transaction[] {
  return transactions.filter((t) => t.date.startsWith(ym));
}

export function computeDashboardMetrics(
  state: DemoStoreState,
  referenceDateIso = getLocalIsoDate()
): DashboardMetrics {
  const { activeMonth, transactions, budgets, profile } = state;
  const budgetPeriodMode = state.preferences.budgetPeriodMode ?? (profile.cycleStartDay > 1 ? 'custom' : 'calendar');
  const period = getBudgetPeriod(activeMonth, profile.cycleStartDay, budgetPeriodMode);
  const summary = calculateFinancialSummary({
    transactions,
    period,
    savingsReserve: state.savingsReserve ?? 0,
    asOfDate: referenceDateIso,
    thresholds: {
      warningPct: state.preferences.projectedBudgetWarningPct ?? 80,
      overspendPct: state.preferences.projectedBudgetOverspendPct ?? 100,
    },
  });
  const { transactions: periodTransactions } = summary;
  const expenseTxns = periodTransactions.filter((transaction) =>
    transaction.type === 'expense' && !transaction.isSavingsContribution
  );
  const monthlyIncome = summary.totalIncome;
  const fixedExpenditure = summary.fixedExpenses;
  const variableExpenditure = summary.variableExpenses;
  const monthlyExpenditure = fixedExpenditure + variableExpenditure;
  const daysInMonth = period.daysInPeriod;
  const daysElapsed = summary.elapsedDays;
  const daysRemaining = summary.daysRemaining;

  // Deterministic available balance across active month + opening carry-forward
  const actualSavingsOutflow = periodTransactions
    .filter((transaction) => transaction.isSavingsContribution)
    .reduce((sum, transaction) => sum + transaction.amount, 0);
  const availableBalance =
    profile.openingBalance + monthlyIncome - monthlyExpenditure - actualSavingsOutflow;
  const effectiveAllowance = summary.spendableBudget;
  const remainingBudget = summary.remainingBudget;
  const dailySafeToSpend = summary.dailySafeToSpend;
  const budgetConsumedPct = summary.budgetUtilizationPct === null
    ? 0
    : Math.round(summary.budgetUtilizationPct);

  // Category spend totals
  const spentByCategory = new Map<ExpenseCategory, number>();
  for (const cat of EXPENSE_CATEGORIES) {
    spentByCategory.set(cat, 0);
  }
  for (const txn of expenseTxns) {
    spentByCategory.set(
      txn.category as ExpenseCategory,
      (spentByCategory.get(txn.category as ExpenseCategory) ?? 0) + txn.amount
    );
  }

  const categoryProgress: CategoryProgressItem[] = budgets
    .map((b: Budget) => {
      const spent = spentByCategory.get(b.category) ?? 0;
      const remaining = b.limit - spent;
      const percentUsed = b.limit > 0 ? Math.round((spent / b.limit) * 100) : 0;
      const status: CategoryProgressItem['status'] =
        spent > b.limit
          ? 'exceeded'
          : percentUsed >= b.alertThresholdPct
            ? 'approaching'
            : 'healthy';
      return {
        budgetId: b.id,
        category: b.category,
        limit: b.limit,
        spent,
        remaining,
        percentUsed,
        alertThresholdPct: b.alertThresholdPct,
        status,
      };
    })
    .sort((a, b) => b.percentUsed - a.percentUsed);

  const warnings = categoryProgress.filter((c) => c.status !== 'healthy');

  // Runway series (Day 1..daysInMonth)
  const dailyFixedSpend = new Array<number>(daysInMonth + 1).fill(0);
  const dailyVariableSpend = new Array<number>(daysInMonth + 1).fill(0);
  for (const txn of expenseTxns) {
    const day = Math.floor(
      (new Date(`${txn.date}T00:00:00Z`).getTime() - new Date(`${period.startDate}T00:00:00Z`).getTime()) /
        (24 * 60 * 60 * 1000)
    ) + 1;
    if (day >= 1 && day <= daysInMonth) {
      if (txn.expenseNature === 'fixed') dailyFixedSpend[day] += txn.amount;
      else dailyVariableSpend[day] += txn.amount;
    }
  }

  // Variable burn rate per day used for realistic month-end projection
  const variableDailyRate = daysElapsed > 0 ? variableExpenditure / daysElapsed : 0;

  const runwaySeries: RunwayPoint[] = [];
  let runningFixed = 0;
  let runningVariable = 0;
  for (let d = 1; d <= daysInMonth; d += 1) {
    runningFixed += dailyFixedSpend[d];
    runningVariable += dailyVariableSpend[d];
    const runningTotal = runningFixed + runningVariable;
    const isPastOrToday = d <= daysElapsed;
    const actualCumulative = isPastOrToday ? runningTotal : null;
    const projectedCumulative =
      d < daysElapsed
        ? null
        : d === daysElapsed
          ? runningTotal
          : Math.round(runningFixed + runningVariable + variableDailyRate * (d - daysElapsed));

    runwaySeries.push({
      day: d,
      label: formatShortDate(new Date(
        new Date(`${period.startDate}T00:00:00Z`).getTime() + (d - 1) * 24 * 60 * 60 * 1000
      ).toISOString().slice(0, 10)),
      actualCumulative,
      fixedCumulative: isPastOrToday ? runningFixed : null,
      variableCumulative: isPastOrToday ? runningVariable : null,
      projectedCumulative,
      ceiling: monthlyIncome - summary.savingsReserve,
    });
  }

  return {
    activeMonth,
    budgetPeriodLabel: period.label,
    budgetPeriodEndLabel: formatFullDate(period.endDate),
    budgetPeriodMode,
    periodTransactions,
    availableBalance,
    monthlyIncome,
    monthlyExpenditure,
    monthlyBudgetCap: effectiveAllowance,
    expenseBudgetCap: monthlyIncome - summary.savingsReserve,
    remainingBudget,
    dailySafeToSpend,
    daysElapsed,
    daysRemaining,
    daysInMonth,
    fixedExpenditure,
    variableExpenditure,
    budgetConsumedPct,
    budgetUtilizationPct: summary.budgetUtilizationPct,
    projectedVariableExpenses: summary.projectedVariableExpenses,
    projectedUtilizationPct: summary.projectedUtilizationPct,
    projectedBudgetStatus: summary.projectedBudgetStatus,
    budgetCondition: summary.budgetCondition,
    hasVariableSpendingHistory: summary.hasVariableSpendingHistory,
    savingsReserve: summary.savingsReserve,
    categoryProgress,
    warnings,
    runwaySeries,
  };
}

export interface AnalyticsSummary {
  monthlySeries: Array<{
    month: string;
    label: string;
    income: number;
    expenditure: number;
    savings: number;
  }>;
  fixedVsVariable: Array<{ name: string; amount: number; sharePct: number }>;
  weeklyPattern: Array<{ day: string; amount: number; count: number }>;
  categoryTotals: Array<{ category: Category; amount: number; sharePct: number }>;
  currentVsPrevious: {
    currentSpend: number;
    previousSpend: number;
    deltaPct: number;
    currentSavingsRate: number;
  };
}

export function computeAnalyticsData(
  state: DemoStoreState,
  referenceDateIso = getLocalIsoDate()
): AnalyticsSummary {
  const { transactions, activeMonth, profile, preferences } = state;
  const budgetPeriodMode = preferences.budgetPeriodMode ?? (profile.cycleStartDay > 1 ? 'custom' : 'calendar');
  const activePeriod = getBudgetPeriod(activeMonth, profile.cycleStartDay, budgetPeriodMode);

  const monthsSet = new Set<string>();
  for (const t of transactions) {
    monthsSet.add(t.date.slice(0, 7));
  }
  monthsSet.add(activeMonth);
  const sortedMonths = Array.from(monthsSet).sort();

  const monthlySeries = sortedMonths.map((ym) => {
    const txns = getMonthTransactions(transactions, ym);
    const income = txns
      .filter((t) => t.type === 'income')
      .reduce((s, t) => s + t.amount, 0);
    const expenditure = txns
      .filter((t) => t.type === 'expense' && !t.isSavingsContribution)
      .reduce((s, t) => s + t.amount, 0);
    return {
      month: ym,
      label: formatShortMonthLabel(ym),
      income,
      expenditure,
      savings: income - expenditure,
    };
  });

  const periodExpenses = getTransactionsInBudgetPeriod(
    transactions,
    activePeriod,
    referenceDateIso
  ).filter((t) => t.type === 'expense' && !t.isSavingsContribution);
  const activeExpenses = periodExpenses;
  const totalActiveExpense = activeExpenses.reduce((s, t) => s + t.amount, 0);

  const fixed = activeExpenses
    .filter((t) => t.expenseNature === 'fixed')
    .reduce((s, t) => s + t.amount, 0);
  const variable = totalActiveExpense - fixed;
  const fixedVsVariable = [
    {
      name: 'Fixed commitments',
      amount: fixed,
      sharePct: totalActiveExpense > 0 ? Math.round((fixed / totalActiveExpense) * 100) : 0,
    },
    {
      name: 'Variable daily spend',
      amount: variable,
      sharePct: totalActiveExpense > 0 ? Math.round((variable / totalActiveExpense) * 100) : 0,
    },
  ];

  // Weekly cadence across all expenses so pattern is meaningful
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const dayBuckets = dayNames.map((day) => ({ day, amount: 0, count: 0 }));
  for (const txn of transactions.filter((t) => t.type === 'expense' && !t.isSavingsContribution)) {
    const dt = new Date(`${txn.date}T00:00:00`);
    const jsDay = dt.getDay(); // 0=Sun..6=Sat
    const idx = jsDay === 0 ? 6 : jsDay - 1;
    dayBuckets[idx].amount += txn.amount;
    dayBuckets[idx].count += 1;
  }

  // Category totals in active month
  const catMap = new Map<Category, number>();
  for (const txn of activeExpenses) {
    catMap.set(txn.category, (catMap.get(txn.category) ?? 0) + txn.amount);
  }
  const categoryTotals = Array.from(catMap.entries())
    .map(([category, amount]) => ({
      category,
      amount,
      sharePct: totalActiveExpense > 0 ? Math.round((amount / totalActiveExpense) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const activeRow = monthlySeries.find((row) => row.month === activeMonth) ?? monthlySeries[monthlySeries.length - 1];
  const activeIdx = activeRow ? monthlySeries.indexOf(activeRow) : -1;
  const prevRow = activeIdx > 0 ? monthlySeries[activeIdx - 1] : undefined;
  const currentSpend = totalActiveExpense;
  const previousSpend = prevRow?.expenditure ?? 0;
  const deltaPct =
    previousSpend > 0
      ? Math.round(((currentSpend - previousSpend) / previousSpend) * 100)
      : 0;
  const activePeriodIncome = getTransactionsInBudgetPeriod(transactions, activePeriod, referenceDateIso)
    .filter((t) => t.type === 'income')
    .reduce((s, t) => s + t.amount, 0);
  const currentSavingsRate =
    activePeriodIncome > 0
      ? Math.round(((activePeriodIncome - totalActiveExpense) / activePeriodIncome) * 100)
      : 0;

  return {
    monthlySeries,
    fixedVsVariable,
    weeklyPattern: dayBuckets,
    categoryTotals,
    currentVsPrevious: {
      currentSpend,
      previousSpend,
      deltaPct,
      currentSavingsRate,
    },
  };
}
