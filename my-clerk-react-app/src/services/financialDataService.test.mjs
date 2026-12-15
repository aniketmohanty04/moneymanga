import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearUserFinancialData,
  createFinancialTransaction,
  deleteFinancialTransaction,
  LedgerStorageCleanupPendingError,
  loadFinancialData,
  mergeFinancialData,
  saveMonthlyBudgetSettings,
  saveProfileSettings,
} from './financialDataService.ts';

const transactionRow = {
  transaction_id: 'txn-saved',
  category_id: 'category-food',
  amount: 4500,
  transaction_type: 'EXPENSE',
  expense_class: 'FIXED',
  merchant: 'Zolo Mayfield',
  description: null,
  transaction_date: '2026-12-10T00:00:00.000Z',
  source: 'MANUAL',
  payment_method: 'UPI - GPay',
  upi_ref: 'upi-reference-12345',
  recurring_expense_id: null,
  recurring_due_date: null,
  submission_id: '11111111-1111-4111-8111-111111111111',
};

function createSupabaseMock({ firstSubmissionRead = null, insertError = null, recoveredSubmissionRead = transactionRow } = {}) {
  let submissionReads = 0;
  let transactionInsertCount = 0;

  class Query {
    constructor(table) {
      this.table = table;
      this.filters = [];
      this.operation = 'select';
    }

    select() { return this; }
    eq(column, value) { this.filters.push([column, value]); return this; }
    upsert() { this.operation = 'upsert'; return this; }
    insert() { this.operation = 'insert'; transactionInsertCount += 1; return this; }

    async maybeSingle() {
      if (this.table !== 'transactions') return { data: null, error: null };
      const submissionFilter = this.filters.find(([column]) => column === 'submission_id');
      if (!submissionFilter) return { data: null, error: null };
      submissionReads += 1;
      if (submissionReads === 1) return { data: firstSubmissionRead, error: null };
      return { data: recoveredSubmissionRead, error: null };
    }

    async single() {
      if (this.table === 'categories') return { data: { category_id: 'category-food' }, error: null };
      if (this.operation === 'insert') return { data: null, error: insertError };
      return { data: transactionRow, error: null };
    }
  }

  return {
    from: (table) => new Query(table),
    get transactionInsertCount() { return transactionInsertCount; },
  };
}

const candidate = {
  type: 'expense',
  expenseNature: 'fixed',
  merchant: 'Zolo Mayfield',
  amount: 4500,
  date: '2026-12-10',
  category: 'Food',
  paymentMethod: 'UPI - GPay',
  source: 'manual',
  upiRef: 'upi-reference-12345',
  submissionId: '11111111-1111-4111-8111-111111111111',
};

test('returns the existing transaction when a retry reuses its submission id', async () => {
  const supabase = createSupabaseMock({ firstSubmissionRead: transactionRow });
  const saved = await createFinancialTransaction(supabase, 'clerk-user-1', candidate);

  assert.equal(saved.id, 'txn-saved');
  assert.equal(saved.submissionId, candidate.submissionId);
  assert.equal(supabase.transactionInsertCount, 0);
});

test('recovers a concurrent retry when the UPI unique index wins the insert race', async () => {
  const supabase = createSupabaseMock({
    insertError: {
      code: '23505',
      message: 'duplicate key value violates unique constraint "transactions_user_upi_ref_unique"',
    },
  });
  const saved = await createFinancialTransaction(supabase, 'clerk-user-1', candidate);

  assert.equal(saved.id, 'txn-saved');
  assert.equal(saved.recurringExpenseId, undefined);
  assert.equal(supabase.transactionInsertCount, 1);
});

test('recovers when PostgreSQL reports the submission id unique index first', async () => {
  const supabase = createSupabaseMock({
    insertError: {
      code: '23505',
      message: 'duplicate key value violates unique constraint "transactions_user_submission_id_key"',
    },
  });

  const saved = await createFinancialTransaction(supabase, 'clerk-user-1', candidate);

  assert.equal(saved.id, 'txn-saved');
  assert.equal(saved.submissionId, candidate.submissionId);
});

test('does not mistake another payment with the same UPI reference for this request retry', async () => {
  const supabase = createSupabaseMock({
    recoveredSubmissionRead: null,
    insertError: {
      code: '23505',
      message: 'duplicate key value violates unique constraint "transactions_user_upi_ref_unique"',
    },
  });

  await assert.rejects(
    createFinancialTransaction(supabase, 'clerk-user-1', candidate),
    /UPI reference is already recorded/,
  );
});

test('two simultaneous requests with one submission id create only one transaction', async () => {
  let storedRow = null;
  let insertCount = 0;
  const supabase = {
    from(table) {
      let operation = 'select';
      let payload = null;
      let filters = [];
      const query = {
        select() { return this; },
        eq(column, value) { filters = [...filters, [column, value]]; return this; },
        upsert() { operation = 'upsert'; return this; },
        insert(value) { operation = 'insert'; payload = value; insertCount += 1; return this; },
        async maybeSingle() {
          if (table !== 'transactions') return { data: null, error: null };
          const submission = filters.find(([column]) => column === 'submission_id')?.[1];
          return { data: storedRow?.submission_id === submission ? storedRow : null, error: null };
        },
        async single() {
          if (table === 'categories') return { data: { category_id: 'category-food' }, error: null };
          if (operation === 'insert') {
            if (storedRow) {
              return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "transactions_user_submission_id_key"' } };
            }
            storedRow = { ...transactionRow, amount: payload.amount, submission_id: payload.submission_id };
            return { data: storedRow, error: null };
          }
          return { data: storedRow, error: null };
        },
      };
      return query;
    },
  };

  const [first, second] = await Promise.all([
    createFinancialTransaction(supabase, 'clerk-user-1', candidate),
    createFinancialTransaction(supabase, 'clerk-user-1', candidate),
  ]);

  assert.equal(insertCount, 2);
  assert.equal(first.id, 'txn-saved');
  assert.equal(second.id, 'txn-saved');
});

test('clear ledger commits database deletion before paginating user Storage cleanup', async () => {
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({ name: `file-${index}.pdf`, id: `object-${index}` }));
  const pages = new Map([
    [0, firstPage],
    [1000, [{ name: 'last-file.pdf', id: 'object-last' }]],
  ]);
  const listOffsets = [];
  const removalBatches = [];
  const events = [];
  const supabase = {
    from: () => ({
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      range() { return Promise.resolve({ data: [], error: null }); },
    }),
    storage: {
      from: () => ({
        list: async (_folder, options) => {
          events.push('list');
          listOffsets.push(options.offset);
          return { data: pages.get(options.offset) ?? [], error: null };
        },
        remove: async (paths) => {
          events.push('remove');
          removalBatches.push(paths.length);
          return { error: null };
        },
      }),
    },
    rpc: async () => {
      events.push('clear-rpc');
      return { error: null };
    },
  };

  await clearUserFinancialData(supabase, 'clerk-user-1');

  assert.deepEqual(listOffsets, [0, 1000]);
  assert.equal(removalBatches.reduce((sum, size) => sum + size, 0), 1001);
  assert.ok(removalBatches.every((size) => size <= 100));
  assert.equal(events[0], 'clear-rpc');
  assert.equal(events[1], 'list');
});

test('reports partial clear honestly and leaves cleanup retryable when Storage fails', async () => {
  let rpcCalled = false;
  const supabase = {
    from: () => ({
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      range() { return Promise.resolve({ data: [], error: null }); },
    }),
    storage: {
      from: () => ({
        list: async () => ({ data: [{ name: 'document.pdf', id: 'object-1' }], error: null }),
        remove: async () => ({ error: { message: 'storage unavailable' } }),
      }),
    },
    rpc: async () => {
      rpcCalled = true;
      return { error: null };
    },
  };

  await assert.rejects(clearUserFinancialData(supabase, 'clerk-user-1'), (error) => {
    assert.ok(error instanceof LedgerStorageCleanupPendingError);
    assert.match(error.message, /Ledger records were cleared, but some uploaded files could not be deleted/);
    return true;
  });
  assert.equal(rpcCalled, true);
});

test('does not touch Storage if the atomic ledger-clear RPC fails', async () => {
  let storageTouched = false;
  const supabase = {
    rpc: async () => ({ error: { message: 'database unavailable' } }),
    storage: {
      from: () => ({
        list: async () => { storageTouched = true; return { data: [], error: null }; },
        remove: async () => { storageTouched = true; return { error: null }; },
      }),
    },
  };

  await assert.rejects(clearUserFinancialData(supabase, 'clerk-user-1'), /Ledger records were not confirmed as cleared/);
  assert.equal(storageTouched, false);
});

test('transaction and receipt metadata are deleted atomically before queued Storage cleanup', async () => {
  const events = [];
  const supabase = {
    from: () => ({
      select() { return this; },
      eq() { return this; },
      order() { return this; },
      range() { events.push('read-queue'); return Promise.resolve({ data: [{ cleanup_id: 'cleanup-1', storage_path: 'clerk-user-1/txn-1/receipt.pdf' }], error: null }); },
    }),
    storage: {
      from: () => ({ remove: async (paths) => { events.push(`remove:${paths.length}`); return { error: null }; } }),
    },
    rpc: async (name) => {
      events.push(name);
      return { error: null };
    },
  };

  await deleteFinancialTransaction(supabase, 'clerk-user-1', 'txn-1');

  assert.deepEqual(events, [
    'delete_financial_transaction_with_documents',
    'read-queue',
    'remove:1',
    'complete_financial_document_cleanup',
  ]);
});

test('clearUserFinancialData resets opening_balance to 0 while leaving user_profiles row intact', async () => {
  const profileUpdates = [];
  const supabase = {
    from(table) {
      let op = 'select';
      return {
        select() { op = 'select'; return this; },
        eq(col, val) {
          if (table === 'user_profiles' && op === 'update') {
            profileUpdates.push([col, val]);
            return Promise.resolve({ error: null });
          }
          return this;
        },
        order() { return this; },
        range() { return Promise.resolve({ data: [], error: null }); },
        update(payload) {
          op = 'update';
          if (table === 'user_profiles') profileUpdates.push(payload);
          return this;
        },
      };
    },
    storage: {
      from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }),
    },
    rpc: async () => ({ error: null }),
  };

  await clearUserFinancialData(supabase, 'clerk-user-1');
  assert.equal(profileUpdates[0].opening_balance, 0);
  assert.deepEqual(profileUpdates[1], ['clerk_user_id', 'clerk-user-1']);
});

test('loads and saves user_profiles settings and budgets savings_reserve cleanly', async () => {
  const upserts = [];
  const supabase = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        range() { return Promise.resolve({ data: [], error: null }); },
        maybeSingle: async () => {
          if (table === 'budgets') {
            return { data: { monthly_income_target: 18000, savings_reserve: 2500 }, error: null };
          }
          if (table === 'user_profiles') {
            return {
              data: {
                display_name: 'Aniket',
                email: 'aniket@example.com',
                university: 'IIT',
                semester: 'Sem 6',
                opening_balance: 25000,
                cycle_start_day: 15,
                budget_period_mode: 'custom',
                projected_budget_warning_pct: 75,
                projected_budget_overspend_pct: 95,
                theme: 'dark',
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
        then(resolve) {
          return resolve({ data: [], error: null });
        },
        upsert(payload) {
          upserts.push([table, payload]);
          return Promise.resolve({ error: null });
        },
      };
    },
  };

  const remote = await loadFinancialData(supabase, 'clerk-user-1', '2026-12');
  assert.equal(remote.monthlyIncomeTarget, 18000);
  assert.equal(remote.savingsReserve, 2500);
  assert.equal(remote.profileSettings?.openingBalance, 25000);
  assert.equal(remote.profileSettings?.cycleStartDay, 15);
  assert.equal(remote.profileSettings?.budgetPeriodMode, 'custom');

  await saveMonthlyBudgetSettings(supabase, 'clerk-user-1', '2026-12', { savingsReserve: 3000 });
  await saveProfileSettings(supabase, 'clerk-user-1', { openingBalance: 12000, cycleStartDay: 10 });
  assert.equal(upserts[0][0], 'budgets');
  assert.equal(upserts[0][1].savings_reserve, 3000);
  assert.equal(upserts[1][0], 'user_profiles');
  assert.equal(upserts[1][1].opening_balance, 12000);
  assert.equal(upserts[1][1].cycle_start_day, 10);

  const merged = mergeFinancialData({
    version: 2,
    activeMonth: '2026-12',
    monthlyBudgetCap: 0,
    savingsReserve: 0,
    transactions: [],
    budgets: [],
    budgetHistory: [],
    recurringExpenses: [],
    savingsGoals: [],
    profile: { name: 'Guest', email: '', university: '', semester: '', monthlyAllowanceTarget: 0, cycleStartDay: 1, openingBalance: 0 },
    preferences: { theme: 'light', compactDensity: false, budgetThresholdAlerts: true, recurringReminders: true, weeklyDigest: true, currencyCode: 'INR', budgetPeriodMode: 'calendar' },
  }, remote);
  assert.equal(merged.savingsReserve, 2500);
  assert.equal(merged.profile.openingBalance, 25000);
  assert.equal(merged.preferences.budgetPeriodMode, 'custom');
  assert.equal(merged.preferences.theme, 'dark');
});
