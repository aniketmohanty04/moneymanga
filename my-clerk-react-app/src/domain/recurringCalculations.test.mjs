import assert from 'node:assert/strict';
import test from 'node:test';
import { addRecurringFrequency, getRecurringAmountMatchTolerance, getRecurringDueStatus, getRecurringForecast, matchRecurringExpense, normalizeMerchant } from './recurringCalculations.ts';

function recurring(overrides = {}) {
  return {
    id: 'rec-1', merchant: 'Zolo Mayfield', expectedAmount: 10_000, frequency: 'monthly',
    category: 'Rent', paymentMethod: 'Cash', lastPaymentDate: '', nextPaymentDate: '2026-12-31',
    billingDay: 31, billingMonth: 12, status: 'active', paymentHistory: [], changeHistory: [], ...overrides,
  };
}

test('weekly schedules advance by seven calendar days', () => {
  assert.equal(addRecurringFrequency('2026-12-25', 'weekly'), '2027-01-01');
});

test('monthly end-of-month schedules clamp and return to their anchor day', () => {
  assert.equal(addRecurringFrequency('2024-01-31', 'monthly', 31), '2024-02-29');
  assert.equal(addRecurringFrequency('2024-02-29', 'monthly', 31), '2024-03-31');
  assert.equal(addRecurringFrequency('2026-01-31', 'monthly', 31), '2026-02-28');
  assert.equal(addRecurringFrequency('2026-02-28', 'monthly', 31), '2026-03-31');
});

test('yearly schedules clamp leap day without losing their billing anchor', () => {
  assert.equal(addRecurringFrequency('2024-02-29', 'yearly', 29, 2), '2025-02-28');
  assert.equal(addRecurringFrequency('2025-02-28', 'yearly', 29, 2), '2026-02-28');
  assert.equal(addRecurringFrequency('2027-02-28', 'yearly', 29, 2), '2028-02-29');
});

test('merchant normalization ignores case, punctuation, spacing and accents', () => {
  assert.equal(normalizeMerchant('  ZÓLO-Mayfield! '), 'zolomayfield');
});

test('matching uses normalized merchant, amount proximity, category and due window', () => {
  const rule = recurring({ merchant: 'Zolo Mayfield', nextPaymentDate: '2026-12-31' });
  const match = matchRecurringExpense({ type: 'expense', merchant: 'zolo-mayfield', amount: 10_250, date: '2027-01-02', category: 'Rent' }, [rule]);
  assert.equal(match?.expense.id, rule.id);
  assert.equal(match?.dueDate, '2026-12-31');
  assert.equal(matchRecurringExpense({ type: 'expense', merchant: 'Zolo Mayfield', amount: 1, date: '2027-01-02', category: 'Food' }, [rule]), null);
  assert.equal(matchRecurringExpense({ type: 'expense', merchant: 'Zolo Mayfield', amount: 10_000, date: '2027-01-20', category: 'Rent' }, [rule]), null);
});

test('automatic matching caps amount tolerance so distant amounts need explicit linking', () => {
  assert.equal(getRecurringAmountMatchTolerance(4000, 4500), 500);
  assert.equal(getRecurringAmountMatchTolerance(10000, 12000), 500);
  assert.equal(getRecurringAmountMatchTolerance(1000, 1125), 150);
  assert.equal(getRecurringAmountMatchTolerance(1000, 2000), 150);

  const rule = recurring({ expectedAmount: 4000, nextPaymentDate: '2026-12-31' });
  const inTolerance = matchRecurringExpense({
    type: 'expense', merchant: 'Zolo Mayfield', amount: 4500, date: '2026-12-31', category: 'Rent',
  }, [rule]);
  const outOfTolerance = matchRecurringExpense({
    type: 'expense', merchant: 'Zolo Mayfield', amount: 6000, date: '2026-12-31', category: 'Rent',
  }, [rule]);

  assert.equal(inTolerance?.expense.id, rule.id);
  assert.equal(outOfTolerance, null);
});

test('matching skips paused, cancelled, already-confirmed due dates and income', () => {
  assert.equal(matchRecurringExpense({ type: 'expense', merchant: 'Zolo Mayfield', amount: 10_000, date: '2026-12-31', category: 'Rent' }, [recurring({ status: 'paused' })]), null);
  assert.equal(matchRecurringExpense({ type: 'income', merchant: 'Zolo Mayfield', amount: 10_000, date: '2026-12-31', category: 'Rent' }, [recurring()]), null);
  assert.equal(matchRecurringExpense({ type: 'expense', merchant: 'Zolo Mayfield', amount: 10_000, date: '2026-12-31', category: 'Rent' }, [recurring({ paymentHistory: [{ id: 'p1', dueDate: '2026-12-31', date: '2026-12-31', amount: 10_000, status: 'paid' }] })]), null);
});

test('explicitly confirmed recurring payments can be recorded outside the automatic due window', () => {
  const item = recurring({ nextPaymentDate: '2026-12-31' });
  assert.equal(matchRecurringExpense({
    type: 'expense', merchant: 'Zolo Mayfield', amount: 10_000,
    date: '2027-01-20', category: 'Rent', recurringExpenseId: item.id, recurringDueDate: item.nextPaymentDate,
  }, [item])?.dueDate, '2026-12-31');
  assert.equal(matchRecurringExpense({
    type: 'expense', merchant: 'Zolo Mayfield', amount: 10_000,
    date: '2027-01-20', category: 'Rent', recurringExpenseId: item.id, recurringDueDate: '2026-11-30',
  }, [item]), null);
});

test('past due rules await user confirmation instead of assuming the payment was missed', () => {
  assert.equal(getRecurringDueStatus(recurring({ nextPaymentDate: '2026-12-08' }), '2026-12-09'), 'awaiting_confirmation');
  assert.equal(getRecurringDueStatus(recurring({ nextPaymentDate: '2026-12-08', overdueConfirmedThrough: '2026-12-08' }), '2026-12-09'), 'overdue');
  assert.equal(getRecurringDueStatus(recurring({ nextPaymentDate: '2026-12-09' }), '2026-12-09'), 'due_today');
});

test('forecast includes only active upcoming expected obligations for the selected period', () => {
  const rows = getRecurringForecast([
    recurring({ nextPaymentDate: '2026-11-30', billingDay: 30 }),
    recurring({ id: 'paused', status: 'paused', nextPaymentDate: '2026-12-10' }),
  ], '2026-12-01', '2026-12-31');
  assert.deepEqual(rows.map((row) => [row.dueDate, row.amount]), [['2026-12-30', 10_000]]);
});
