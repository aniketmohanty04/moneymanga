import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRecurringExpensePayload,
  confirmRecurringPaymentChange,
  confirmRecurringUnpaid,
  createRecurringExpense,
  loadRecurringExpenses,
  softDeleteRecurringExpense,
  updateRecurringExpense,
} from './recurringExpenseService.ts';

const recurringRule = {
  merchant: 'Zolo Mayfield',
  expectedAmount: 10000,
  frequency: 'monthly',
  category: 'Rent',
  paymentMethod: 'Cash',
  lastPaymentDate: '',
  nextPaymentDate: '2027-01-02',
  status: 'active',
};

test('uses the first scheduled payment date as the recurring rule effective date', () => {
  const payload = buildRecurringExpensePayload(recurringRule, 'clerk-user-1', 'category-rent');

  assert.equal(payload.effective_from, '2027-01-02');
  assert.equal(payload.next_due_date, '2027-01-02');
});

test('keeps a recurring rule visible when its category row is unavailable', async () => {
  const data = {
    recurring_expenses: [{
      recurring_id: 'recurring-1', user_id: 'clerk-user-1', category_id: 'missing-category',
      merchant: 'Zolo Mayfield', expected_amount: 10000, frequency: 'monthly', next_due_date: '2027-01-02',
      payment_method: 'Cash', last_payment_date: null, status: 'active', billing_day: 2, billing_month: 1,
      pending_amount: null, pending_date: null, pending_transaction_id: null, overdue_confirmed_through: null,
    }],
    categories: [],
    recurring_expense_payments: [],
    recurring_expense_history: [],
  };
  const supabase = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        range(from, to) { return Promise.resolve({ data: (data[table] ?? []).slice(from, to + 1), error: null }); },
      };
    },
  };

  const rules = await loadRecurringExpenses(supabase, 'clerk-user-1');

  assert.equal(rules.length, 1);
  assert.equal(rules[0].category, 'Miscellaneous');
});

test('creates, updates, pauses/resumes, soft-deletes, confirms variance, and confirms unpaid cleanly', async () => {
  const rpcCalls = [];
  const updates = [];
  const supabase = {
    from(table) {
      let op = 'select';
      let payload = null;
      return {
        select() { return this; },
        eq() { return this; },
        insert(v) { op = 'insert'; payload = v; return this; },
        upsert() { op = 'upsert'; return this; },
        update(v) { op = 'update'; payload = v; updates.push([table, v]); return this; },
        async maybeSingle() {
          if (table === 'categories') return { data: { category_id: 'cat-rent' }, error: null };
          return { data: { recurring_id: 'rec-new' }, error: null };
        },
        async single() {
          if (table === 'categories') return { data: { category_id: 'cat-rent' }, error: null };
          if (op === 'insert') return { data: { recurring_id: 'rec-new', ...payload }, error: null };
          return { data: null, error: null };
        },
      };
    },
    rpc: async (name, args) => {
      rpcCalls.push([name, args]);
      return { error: null };
    },
  };

  const created = await createRecurringExpense(supabase, 'clerk-user-1', recurringRule);
  assert.equal(created.id, 'rec-new');

  const paused = await updateRecurringExpense(supabase, 'clerk-user-1', created.id, created, { status: 'paused' });
  assert.equal(paused.status, 'paused');

  const resumed = await updateRecurringExpense(supabase, 'clerk-user-1', created.id, paused, { status: 'active' });
  assert.equal(resumed.status, 'active');

  await softDeleteRecurringExpense(supabase, 'clerk-user-1', created.id);
  assert.equal(updates.at(-1)[1].status, 'cancelled');
  assert.ok(updates.at(-1)[1].deleted_at);

  await confirmRecurringPaymentChange(supabase, 'clerk-user-1', 'pay-1', 'confirmed_new');
  await confirmRecurringPaymentChange(supabase, 'clerk-user-1', 'pay-2', 'kept_existing');
  assert.deepEqual(rpcCalls, [
    ['confirm_recurring_payment_change', { p_payment_id: 'pay-1', p_decision: 'confirmed_new' }],
    ['confirm_recurring_payment_change', { p_payment_id: 'pay-2', p_decision: 'kept_existing' }],
  ]);

  await confirmRecurringUnpaid(supabase, 'clerk-user-1', { ...created, nextPaymentDate: '2020-01-01' });
  assert.equal(updates.at(-1)[1].overdue_confirmed_through, '2020-01-01');
});

test('loads negative variance pending payment from recurring_expense_payments accurately', async () => {
  const data = {
    recurring_expenses: [{
      recurring_id: 'rec-var', user_id: 'clerk-user-1', category_id: 'cat-rent',
      merchant: 'ABC Hostel', expected_amount: 4000, frequency: 'monthly', next_due_date: '2027-01-01',
      payment_method: 'UPI - GPay', last_payment_date: '2026-12-01', status: 'confirmation_needed',
      billing_day: 1, billing_month: 12, pending_amount: 3500, pending_date: '2026-12-01',
      pending_transaction_id: 'txn-neg-var', overdue_confirmed_through: null,
    }],
    categories: [{ category_id: 'cat-rent', name: 'Rent' }],
    recurring_expense_payments: [{
      payment_id: 'pay-neg', recurring_id: 'rec-var', transaction_id: 'txn-neg-var',
      merchant_snapshot: 'ABC Hostel', due_date: '2026-12-01', payment_date: '2026-12-01',
      expected_amount: 4000, actual_amount: 3500, variance: -500, confirmation_decision: 'pending',
    }],
    recurring_expense_history: [],
  };
  const supabase = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        range(from, to) { return Promise.resolve({ data: (data[table] ?? []).slice(from, to + 1), error: null }); },
      };
    },
  };

  const rules = await loadRecurringExpenses(supabase, 'clerk-user-1');
  assert.equal(rules[0].pendingAmountChange?.detectedAmount, 3500);
  assert.equal(rules[0].paymentHistory[0].variance, -500);
  assert.equal(rules[0].paymentHistory[0].confirmationDecision, 'pending');
});
