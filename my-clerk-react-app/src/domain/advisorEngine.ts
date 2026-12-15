import type { DemoStoreState } from './types';
import { computeDashboardMetrics } from './financeEngine.ts';
import { formatINR } from './formatters.ts';
import { getLocalIsoDate } from './financeCalculations.ts';

export interface AdvisorReport {
  hasData: boolean;
  projectedMonthEndSpend: number;
  projectedRemainingBalance: number;
  overrunProbabilityPct: number | null;
  riskLevel: 'Insufficient spending history' | 'Insufficient budget' | 'Low' | 'Moderate' | 'Elevated';
  confidenceLabel: string;
  dailyRecommendation: number;
  contributingFactors: string[];
  unusualPatterns: Array<{
    title: string;
    detail: string;
    impact: string;
  }>;
  suggestions: Array<{
    title: string;
    action: string;
    estimatedMonthlySaving: number;
  }>;
}

export function computeAdvisorReport(
  state: DemoStoreState,
  referenceDateIso = getLocalIsoDate()
): AdvisorReport {
  const metrics = computeDashboardMetrics(state, referenceDateIso);
  const periodTxns = metrics.periodTransactions;

  if (periodTxns.length === 0) {
    return {
      hasData: false,
      projectedMonthEndSpend: 0,
      projectedRemainingBalance: 0,
      overrunProbabilityPct: null,
      riskLevel: 'Insufficient spending history',
      confidenceLabel: 'No confirmed spending pace yet',
      dailyRecommendation: 0,
      contributingFactors: [
        'Log at least one income or expense transaction to compute your daily burn rate and month-end forecast.',
      ],
      unusualPatterns: [],
      suggestions: [],
    };
  }

  const lastRunwayPoint = metrics.runwaySeries[metrics.runwaySeries.length - 1];
  const projectedMonthEndSpend = lastRunwayPoint?.projectedCumulative ?? metrics.monthlyExpenditure;
  const projectedRemainingBalance = metrics.monthlyBudgetCap - metrics.projectedVariableExpenses;
  const hasPace = metrics.hasVariableSpendingHistory && metrics.daysElapsed > 0;
  const hasBudgetForVariableSpending = metrics.monthlyBudgetCap > 0;
  const budgetIsInsufficient = metrics.budgetCondition === 'insufficient_income_to_cover_fixed' ||
    metrics.budgetCondition === 'savings_reserve_exceeds_post_fixed_income';
  const warningPct = state.preferences.projectedBudgetWarningPct ?? 80;
  const overspendPct = Math.max(warningPct + 0.01, state.preferences.projectedBudgetOverspendPct ?? 100);
  let rawProb: number | null = null;
  let riskLevel: AdvisorReport['riskLevel'] = 'Insufficient spending history';

  if (!hasPace) {
    riskLevel = 'Insufficient spending history';
  } else if (budgetIsInsufficient) {
    riskLevel = 'Insufficient budget';
  } else if (!hasBudgetForVariableSpending || metrics.projectedUtilizationPct === null) {
    rawProb = 100;
    riskLevel = 'Elevated';
  } else if (metrics.projectedUtilizationPct !== null) {
    const utilizationPct = metrics.projectedUtilizationPct;
    if (utilizationPct < warningPct) {
      rawProb = Math.min(34, Math.round((utilizationPct / Math.max(1, warningPct)) * 34));
      riskLevel = 'Low';
    } else if (utilizationPct < 100) {
      rawProb = 35 + Math.round(((utilizationPct - warningPct) / Math.max(1, 100 - warningPct)) * 29);
      riskLevel = 'Moderate';
    } else {
      rawProb = Math.min(98, 65 + Math.round(((utilizationPct - 100) / Math.max(1, overspendPct - 100)) * 33));
      riskLevel = 'Elevated';
    }
  }

  const contributingFactors: string[] = [
    `Fixed commitments total ${formatINR(metrics.fixedExpenditure)} in this budget period; they are excluded from the variable spending pace.`,
    hasPace
      ? `Variable daily spending averages ${formatINR(Math.round(metrics.variableExpenditure / metrics.daysElapsed))}/day across ${metrics.daysElapsed} elapsed days.`
      : 'Insufficient spending history: no confirmed variable-spending pace is available for a risk score.',
    metrics.monthlyIncome > 0
      ? metrics.savingsReserve > 0
        ? `${metrics.daysRemaining} days remain with ${formatINR(metrics.remainingBudget)} spendable left (${formatINR(metrics.monthlyIncome)} income minus ${formatINR(metrics.fixedExpenditure)} fixed and ${formatINR(metrics.savingsReserve)} savings reserve).`
        : `${metrics.daysRemaining} days remain with ${formatINR(metrics.remainingBudget)} spendable left from your ${formatINR(metrics.monthlyIncome)} income.`
      : `No confirmed income logged for ${metrics.budgetPeriodLabel}; opening balance is not counted as new period income.`,
  ];

  const pendingRecurring = state.recurringExpenses.filter(
    (r) => r.status === 'confirmation_needed' && r.pendingAmountChange
  );
  for (const rec of pendingRecurring) {
    const diff =
      (rec.pendingAmountChange?.detectedAmount ?? rec.expectedAmount) -
      rec.expectedAmount;
    contributingFactors.push(
      `${rec.merchant} changed by ${formatINR(diff, true)} (${formatINR(rec.expectedAmount)} → ${formatINR(rec.pendingAmountChange?.detectedAmount ?? rec.expectedAmount)}).`
    );
  }

  const unusualPatterns: AdvisorReport['unusualPatterns'] = [];
  for (const cat of metrics.categoryProgress) {
    if (cat.status === 'exceeded') {
      unusualPatterns.push({
        title: `${cat.category} budget exceeded`,
        detail: `${formatINR(cat.spent)} spent against a ${formatINR(cat.limit)} monthly cap.`,
        impact: `${formatINR(Math.abs(cat.remaining))} over limit`,
      });
    } else if (cat.status === 'approaching') {
      unusualPatterns.push({
        title: cat.percentUsed === 100 ? `${cat.category} at full limit` : `${cat.category} nearing limit`,
        detail: `${formatINR(cat.spent)} spent (${cat.percentUsed}% of ${formatINR(cat.limit)} limit).`,
        impact: `${formatINR(cat.remaining)} left`,
      });
    }
  }

  const suggestions: AdvisorReport['suggestions'] = [];
  const exceededCats = metrics.categoryProgress.filter(
    (c) => c.status === 'exceeded'
  );
  if (exceededCats.length > 0) {
    suggestions.push({
      title: `Pause discretionary ${exceededCats[0].category} spend`,
      action: `${exceededCats[0].category} is ${formatINR(Math.abs(exceededCats[0].remaining))} above its monthly limit. Holding new spend until next month protects your remaining balance.`,
      estimatedMonthlySaving: Math.abs(exceededCats[0].remaining),
    });
  }

  if (pendingRecurring.length > 0) {
    suggestions.push({
      title: `Confirm ${pendingRecurring[0].merchant} recurring baseline`,
      action: `Review the amount change on Recurring Expenses so future month-end projections stay accurate.`,
      estimatedMonthlySaving: 0,
    });
  }

  if (metrics.remainingBudget > 0) {
    const dailyRec = metrics.daysRemaining > 0 ? Math.max(
      0,
      Math.round((metrics.remainingBudget * 0.9) / metrics.daysRemaining)
    ) : 0;
    suggestions.push({
      title: `Keep daily spend near ${formatINR(dailyRec)}/day`,
      action: `Staying 10% below your ${formatINR(metrics.dailySafeToSpend)}/day ceiling builds an end-of-month buffer.`,
      estimatedMonthlySaving: Math.round(metrics.remainingBudget * 0.1),
    });
  }

  const dailyRecommendation = metrics.daysRemaining > 0 ? Math.max(
    0,
    Math.round((metrics.remainingBudget * 0.9) / metrics.daysRemaining)
  ) : 0;

  return {
    hasData: true,
    projectedMonthEndSpend,
    projectedRemainingBalance,
    overrunProbabilityPct: rawProb,
    riskLevel,
    confidenceLabel: hasPace ? 'Deterministic spending-pace rule' : 'Insufficient spending history',
    dailyRecommendation,
    contributingFactors,
    unusualPatterns,
    suggestions,
  };
}

export function generateSimulatedAdvisorReply(
  question: string,
  state: DemoStoreState
): string {
  const q = question.toLowerCase();
  const metrics = computeDashboardMetrics(state);
  const report = computeAdvisorReport(state);

  if (!report.hasData) {
    return 'Your ledger currently has no transactions for this month. Add income or expenses first so I can calculate your remaining balance and daily pace.';
  }

  const matchedCat = metrics.categoryProgress.find((c) =>
    q.includes(c.category.toLowerCase())
  );
  if (matchedCat) {
    return `Rule-based summary (no ML model): ${matchedCat.category} has spent ${formatINR(matchedCat.spent)} out of your ${formatINR(matchedCat.limit)} limit (${matchedCat.percentUsed}%), leaving ${formatINR(matchedCat.remaining)}.`;
  }

  const amountMatch = q.match(/(\d[\d,]*)/);
  if (amountMatch && (q.includes('afford') || q.includes('spend') || q.includes('buy') || q.includes('trip'))) {
    const testAmt = Number(amountMatch[1].replace(/,/g, ''));
    if (Number.isFinite(testAmt) && testAmt > 0) {
      const after = metrics.remainingBudget - testAmt;
      const newDaily = Math.max(0, Math.round(after / metrics.daysRemaining));
      return `Rule-based calculation: Spending ${formatINR(testAmt)} would change your remaining budget from ${formatINR(metrics.remainingBudget)} to ${formatINR(after)}, shifting your daily safe-to-spend from ${formatINR(metrics.dailySafeToSpend)}/day to ${formatINR(newDaily)}/day over ${metrics.daysRemaining} remaining days.`;
    }
  }

  return `Rule-based ledger summary (no ML model): You have recorded ${formatINR(metrics.monthlyExpenditure)} in expenses against ${formatINR(metrics.monthlyIncome)} in income${metrics.savingsReserve > 0 ? ` and ${formatINR(metrics.savingsReserve)} in planned savings reserve` : ''}, leaving ${formatINR(metrics.remainingBudget)} spendable (${formatINR(metrics.dailySafeToSpend)}/day for ${metrics.daysRemaining} days). Projected period-end spend is ${formatINR(report.projectedMonthEndSpend)}.`;
}
