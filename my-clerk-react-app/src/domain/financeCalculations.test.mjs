import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateFinancialSummary, getBudgetPeriod } from './financeCalculations.ts';
import { computeAnalyticsData, computeDashboardMetrics } from './financeEngine.ts';
import { computeAdvisorReport } from './advisorEngine.ts';

const period = { monthKey: '2026-01', startDate: '2026-01-01', endDate: '2026-01-30', daysInPeriod: 30, label: '2026-01-01 – 2026-01-30' };

function transaction(id, type, amount, date, expenseNature, category = 'Miscellaneous') {
  return { id, type, amount, date, expenseNature, category, merchant: category, paymentMethod: 'Cash', source: 'manual' };
}

function calculate(transactions, asOfDate = '2026-01-10', savingsReserve = 1_000) {
  return calculateFinancialSummary({ transactions, period, savingsReserve, asOfDate });
}

test('calculates a normal Indian Rupee budget cycle', () => {
  const result = calculate([
    transaction('income1', 'income', 8_000, '2026-01-02'),
    transaction('income2', 'income', 2_000, '2026-01-04'),
    transaction('fixed1', 'expense', 4_000, '2026-01-03', 'fixed'),
    transaction('fixed2', 'expense', 700, '2026-01-05', 'fixed'),
    transaction('food', 'expense', 1_200, '2026-01-08', 'variable', 'Food'),
    transaction('shopping', 'expense', 800, '2026-01-09', 'variable', 'Shopping'),
  ]);
  assert.equal(result.totalIncome, 10_000);
  assert.equal(result.fixedExpenses, 4_700);
  assert.equal(result.variableExpenses, 2_000);
  assert.equal(result.spendableBudget, 4_300);
  assert.equal(result.remainingBudget, 2_300);
  assert.equal(result.daysRemaining, 20);
  assert.equal(result.dailySafeToSpend, 115);
  assert.equal(result.budgetUtilizationPct, 2000 / 4300 * 100);
});

test('handles zero income and no expenses without division errors', () => {
  const empty = calculate([], '2026-01-10', 0);
  assert.equal(empty.totalIncome, 0);
  assert.equal(empty.spendableBudget, 0);
  assert.equal(empty.remainingBudget, 0);
  assert.equal(empty.dailySafeToSpend, 0);
  assert.equal(empty.budgetUtilizationPct, null);
  assert.equal(empty.projectedBudgetStatus, 'healthy');
});

test('allows negative remaining budgets but recommends zero daily spend', () => {
  const result = calculate([
    transaction('income', 'income', 5_000, '2026-01-01'),
    transaction('fixed', 'expense', 2_000, '2026-01-02', 'fixed'),
    transaction('variable', 'expense', 3_500, '2026-01-03', 'variable'),
  ], '2026-01-10', 1_000);
  assert.equal(result.remainingBudget, -1_500);
  assert.equal(result.dailySafeToSpend, 0);
});

test('returns zero daily allowance after the final period day', () => {
  const result = calculate([transaction('i', 'income', 3_000, '2026-01-01')], '2026-01-30', 0);
  assert.equal(result.daysRemaining, 0);
  assert.equal(result.dailySafeToSpend, 0);
});

test('handles zero elapsed days without projecting a future spend rate', () => {
  const result = calculate([
    transaction('income', 'income', 10_000, '2026-01-01'),
    transaction('future-expense', 'expense', 900, '2026-01-12', 'variable'),
  ], '2025-12-31', 0);
  assert.equal(result.elapsedDays, 0);
  assert.equal(result.variableExpenses, 0);
  assert.equal(result.projectedVariableExpenses, 0);
  assert.equal(result.transactions.length, 0);
});

test('keeps fixed costs out of the variable projection rate', () => {
  const result = calculate([
    transaction('fixed', 'expense', 1_000, '2026-01-01', 'fixed'),
    transaction('variable', 'expense', 200, '2026-01-10', 'variable'),
  ], '2026-01-10', 0);
  assert.equal(result.projectedVariableExpenses, 600);
});

test('excludes all future-dated transactions', () => {
  const result = calculate([
    transaction('income', 'income', 10_000, '2026-01-01'),
    transaction('future-income', 'income', 7_000, '2026-01-11'),
    transaction('future-expense', 'expense', 2_000, '2026-01-11', 'variable'),
  ], '2026-01-10', 0);
  assert.equal(result.totalIncome, 10_000);
  assert.equal(result.variableExpenses, 0);
});

test('recalculates directly from updated and deleted transaction snapshots', () => {
  const original = [transaction('expense', 'expense', 100, '2026-01-02', 'variable')];
  const updated = original.map((item) => item.id === 'expense' ? { ...item, amount: 250 } : item);
  assert.equal(calculate(original, '2026-01-10', 0).variableExpenses, 100);
  assert.equal(calculate(updated, '2026-01-10', 0).variableExpenses, 250);
  assert.equal(calculate(updated.filter((item) => item.id !== 'expense'), '2026-01-10', 0).variableExpenses, 0);
});

test('subtracts the planned reserve once and excludes recorded savings contributions from spending', () => {
  const result = calculate([
    transaction('income', 'income', 5_000, '2026-01-01'),
    transaction('variable', 'expense', 500, '2026-01-02', 'variable'),
    { ...transaction('saved', 'expense', 1_000, '2026-01-03', 'fixed'), isSavingsContribution: true },
  ], '2026-01-10', 1_000);
  assert.equal(result.spendableBudget, 4_000);
  assert.equal(result.remainingBudget, 3_500);
});

test('counts refunds once according to the existing income transaction model', () => {
  const result = calculate([
    transaction('salary', 'income', 10_000, '2026-01-01'),
    transaction('refund', 'income', 500, '2026-01-03', undefined, 'Refund'),
    transaction('purchase', 'expense', 1_000, '2026-01-02', 'variable'),
  ], '2026-01-10', 0);
  assert.equal(result.totalIncome, 10_500);
  assert.equal(result.variableExpenses, 1_000);
});

test('keeps paise exact when summing and subtracting money', () => {
  const result = calculate([
    transaction('income', 'income', 0.3, '2026-01-01'),
    transaction('expense', 'expense', 0.1, '2026-01-02', 'variable'),
  ], '2026-01-10', 0.1);
  assert.equal(result.spendableBudget, 0.2);
  assert.equal(result.remainingBudget, 0.1);
});

test('supports custom cycles across short months and leap years', () => {
  const februaryCycle = getBudgetPeriod('2024-02', 31);
  assert.equal(februaryCycle.startDate, '2024-01-31');
  assert.equal(februaryCycle.endDate, '2024-02-28');
  assert.equal(februaryCycle.daysInPeriod, 29);
  const decemberCycle = getBudgetPeriod('2026-12', 15);
  assert.equal(decemberCycle.startDate, '2026-11-15');
  assert.equal(decemberCycle.endDate, '2026-12-14');
});

test('calendar periods handle February in leap and common years and 31-day months', () => {
  const febLeap = getBudgetPeriod('2024-02', 1, 'calendar');
  const febCommon = getBudgetPeriod('2026-02', 1, 'calendar');
  const december = getBudgetPeriod('2026-12', 1, 'calendar');
  assert.deepEqual([febLeap.startDate, febLeap.endDate, febLeap.daysInPeriod], ['2024-02-01', '2024-02-29', 29]);
  assert.deepEqual([febCommon.startDate, febCommon.endDate, febCommon.daysInPeriod], ['2026-02-01', '2026-02-28', 28]);
  assert.deepEqual([december.startDate, december.endDate, december.daysInPeriod], ['2026-12-01', '2026-12-31', 31]);
  assert.equal(febLeap.mode, 'calendar');
  assert.equal(febLeap.cycleStartDay, 1);
});

test('custom day 31 clamps February without drifting the next cycle', () => {
  const leap = getBudgetPeriod('2024-02', 31, 'custom');
  const common = getBudgetPeriod('2026-02', 31, 'custom');
  assert.deepEqual([leap.startDate, leap.endDate, leap.daysInPeriod], ['2024-01-31', '2024-02-28', 29]);
  assert.deepEqual([common.startDate, common.endDate, common.daysInPeriod], ['2026-01-31', '2026-02-27', 28]);
  assert.equal(getBudgetPeriod('2024-03', 31, 'custom').startDate, '2024-02-29');
  assert.equal(getBudgetPeriod('2024-03', 31, 'custom').endDate, '2024-03-30');
});

test('custom cycle day 15 uses the prior month and inclusive dates', () => {
  const period = getBudgetPeriod('2026-12', 15, 'custom');
  assert.deepEqual([period.startDate, period.endDate, period.daysInPeriod], ['2026-11-15', '2026-12-14', 30]);
  assert.equal(period.label, '15 November 2026 – 14 December 2026');
});

test('custom day one is a calendar month and year boundaries stay adjacent', () => {
  const dayOne = getBudgetPeriod('2024-02', 1, 'custom');
  assert.deepEqual([dayOne.startDate, dayOne.endDate, dayOne.daysInPeriod], ['2024-02-01', '2024-02-29', 29]);
  const january = getBudgetPeriod('2026-01', 31, 'custom');
  const february = getBudgetPeriod('2026-02', 31, 'custom');
  const nextJanuary = getBudgetPeriod('2027-01', 31, 'custom');
  assert.deepEqual([january.startDate, january.endDate, january.daysInPeriod], ['2025-12-31', '2026-01-30', 31]);
  assert.deepEqual([february.startDate, february.endDate, february.daysInPeriod], ['2026-01-31', '2026-02-27', 28]);
  assert.deepEqual([nextJanuary.startDate, nextJanuary.endDate, nextJanuary.daysInPeriod], ['2026-12-31', '2027-01-30', 31]);
  assert.equal(new Date(`${january.endDate}T00:00:00Z`).getTime() + 86_400_000, new Date(`${february.startDate}T00:00:00Z`).getTime());
});

test('period transaction filtering includes both boundary dates only', () => {
  const customPeriod = getBudgetPeriod('2026-12', 15, 'custom');
  const rows = [
    transaction('before', 'expense', 1, '2026-11-14', 'variable'),
    transaction('first', 'expense', 2, '2026-11-15', 'variable'),
    transaction('last', 'expense', 3, '2026-12-14', 'fixed'),
    transaction('after', 'expense', 4, '2026-12-15', 'variable'),
  ];
  const result = calculateFinancialSummary({ transactions: rows, period: customPeriod, savingsReserve: 0, asOfDate: '2026-12-31' });
  assert.deepEqual(result.transactions.map((item) => item.id), ['first', 'last']);
  assert.equal(result.variableExpenses, 2);
  assert.equal(result.fixedExpenses, 3);
});

test('handles no elapsed days and no days remaining at custom period boundaries', () => {
  const custom = getBudgetPeriod('2026-12', 15, 'custom');
  const before = calculateFinancialSummary({ transactions: [transaction('future', 'expense', 100, '2026-11-15', 'variable')], period: custom, savingsReserve: 0, asOfDate: '2026-11-14' });
  assert.equal(before.elapsedDays, 0);
  assert.equal(before.daysRemaining, 30);
  assert.equal(before.variableExpenses, 0);
  const end = calculateFinancialSummary({ transactions: [transaction('expense', 'expense', 100, '2026-12-14', 'variable')], period: custom, savingsReserve: 0, asOfDate: '2026-12-14' });
  assert.equal(end.elapsedDays, 30);
  assert.equal(end.daysRemaining, 0);
  assert.equal(end.dailySafeToSpend, 0);
});

test('screenshot regression keeps opening balance out of period income and risk', () => {
  const state = {
    version: 2,
    activeMonth: '2026-12',
    monthlyBudgetCap: 0,
    savingsReserve: 0,
    transactions: [transaction('rent', 'expense', 10_000, '2026-12-09', 'fixed', 'Rent')],
    budgets: [],
    budgetHistory: [],
    recurringExpenses: [],
    savingsGoals: [],
    profile: { name: 'Student', email: '', university: '', semester: '', monthlyAllowanceTarget: 0, cycleStartDay: 1, openingBalance: 25_000 },
    preferences: { theme: 'light', compactDensity: false, budgetThresholdAlerts: true, recurringReminders: true, weeklyDigest: true, currencyCode: 'INR', budgetPeriodMode: 'calendar' },
  };
  const metrics = computeDashboardMetrics(state, '2026-12-09');
  const advisor = computeAdvisorReport(state, '2026-12-09');
  assert.equal(metrics.availableBalance, 15_000);
  assert.equal(metrics.monthlyIncome, 0);
  assert.equal(metrics.fixedExpenditure, 10_000);
  assert.equal(metrics.variableExpenditure, 0);
  assert.equal(metrics.monthlyBudgetCap, -10_000);
  assert.equal(metrics.remainingBudget, -10_000);
  assert.equal(metrics.dailySafeToSpend, 0);
  assert.equal(metrics.budgetCondition, 'insufficient_income_to_cover_fixed');
  assert.equal(metrics.hasVariableSpendingHistory, false);
  assert.equal(metrics.runwaySeries.some((point) => point.actualCumulative === 10_000), true);
  assert.equal(advisor.overrunProbabilityPct, null);
  assert.equal(advisor.riskLevel, 'Insufficient spending history');
  assert.notEqual(metrics.budgetCondition, 'variable_expenses_exceed_remaining_spendable');
});

test('uses configurable projected status thresholds', () => {
  const result = calculate([
    transaction('income', 'income', 1_000, '2026-01-01'),
    transaction('variable', 'expense', 300, '2026-01-10', 'variable'),
  ], '2026-01-10', 0);
  assert.equal(result.projectedBudgetStatus, 'warning');
  const custom = calculateFinancialSummary({
    transactions: [transaction('income', 'income', 1_000, '2026-01-01'), transaction('spend', 'expense', 300, '2026-01-10', 'variable')],
    period,
    savingsReserve: 0,
    asOfDate: '2026-01-10',
    thresholds: { warningPct: 50, overspendPct: 60 },
  });
  assert.equal(custom.projectedBudgetStatus, 'overspending');
});

test('analytics fixed vs variable and category totals respect custom budget cycles', () => {
  const state = {
    version: 2,
    activeMonth: '2026-12',
    monthlyBudgetCap: 0,
    savingsReserve: 0,
    transactions: [
      transaction('before', 'expense', 500, '2026-11-14', 'variable', 'Food'),
      transaction('in-nov', 'expense', 4000, '2026-11-20', 'fixed', 'Rent'),
      transaction('in-dec', 'expense', 1200, '2026-12-10', 'variable', 'Food'),
      transaction('after', 'expense', 900, '2026-12-15', 'variable', 'Shopping'),
    ],
    budgets: [],
    budgetHistory: [],
    recurringExpenses: [],
    savingsGoals: [],
    profile: { name: 'Student', email: '', university: '', semester: '', monthlyAllowanceTarget: 0, cycleStartDay: 15, openingBalance: 0 },
    preferences: { theme: 'light', compactDensity: false, budgetThresholdAlerts: true, recurringReminders: true, weeklyDigest: true, currencyCode: 'INR', budgetPeriodMode: 'custom' },
  };
  const metrics = computeDashboardMetrics(state, '2026-12-14');
  const analytics = computeAnalyticsData(state, '2026-12-14');
  assert.equal(analytics.fixedVsVariable[0].amount, metrics.fixedExpenditure);
  assert.equal(analytics.fixedVsVariable[1].amount, metrics.variableExpenditure);
  assert.equal(analytics.currentVsPrevious.currentSpend, 5200);
  assert.deepEqual(analytics.categoryTotals.map((c) => [c.category, c.amount]), [['Rent', 4000], ['Food', 1200]]);
});
