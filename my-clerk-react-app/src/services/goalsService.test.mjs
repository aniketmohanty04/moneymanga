import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addGoalContribution,
  createFinancialGoal,
  deleteFinancialGoal,
  loadFinancialGoals,
  updateFinancialGoal,
} from './goalsService.ts';

test('loads goals and derives currentAmount from contributions scoped to user', async () => {
  const tables = {
    financial_goals: [{
      goal_id: 'g-1',
      user_id: 'clerk-user-1',
      title: 'New laptop',
      target_amount: 50000,
      target_date: '2027-06-01',
      category_tag: 'Hardware',
      status: 'ACTIVE',
      created_at: '2026-12-01T00:00:00Z',
    }],
    financial_goal_contributions: [
      {
        contribution_id: 'c-2',
        user_id: 'clerk-user-1',
        goal_id: 'g-1',
        amount: 2500.5,
        contribution_date: '2026-12-05',
        note: 'Top up',
        created_at: '2026-12-05T00:00:00Z',
      },
      {
        contribution_id: 'c-1',
        user_id: 'clerk-user-1',
        goal_id: 'g-1',
        amount: 10000,
        contribution_date: '2026-12-01',
        note: 'Initial deposit',
        created_at: '2026-12-01T00:00:00Z',
      },
    ],
  };
  const eqCalls = [];
  const supabase = {
    from(table) {
      return {
        select() { return this; },
        eq(col, val) { eqCalls.push([table, col, val]); return this; },
        neq() { return this; },
        order() { return this; },
        range(from, to) { return Promise.resolve({ data: tables[table].slice(from, to + 1), error: null }); },
      };
    },
  };

  const goals = await loadFinancialGoals(supabase, 'clerk-user-1');

  assert.equal(goals.length, 1);
  assert.equal(goals[0].currentAmount, 12500.5);
  assert.equal(goals[0].categoryTag, 'Hardware');
  assert.equal(goals[0].contributions.length, 2);
  assert.ok(eqCalls.some(([t, col, val]) => t === 'financial_goals' && col === 'user_id' && val === 'clerk-user-1'));
});

test('creates goal with initial deposit and cleans up goal if deposit insert fails', async () => {
  const deletedGoals = [];
  const supabase = {
    from(table) {
      return {
        insert() { return this; },
        select() { return this; },
        delete() { return this; },
        eq(col, val) { if (table === 'financial_goals') deletedGoals.push([col, val]); return Promise.resolve({ error: null }); },
        async single() {
          if (table === 'financial_goals') {
            return {
              data: {
                goal_id: 'g-rollback',
                user_id: 'clerk-user-1',
                title: 'Trip',
                target_amount: 10000,
                target_date: '2027-03-01',
                category_tag: 'Travel',
                status: 'ACTIVE',
                created_at: '2026-12-10T00:00:00Z',
              },
              error: null,
            };
          }
          return { data: null, error: { message: 'deposit insert failed' } };
        },
      };
    },
  };
  // Chain delete().eq().eq()
  const chainSupabase = {
    from(table) {
      const filters = [];
      return {
        insert() { return this; },
        select() { return this; },
        delete() {
          return {
            eq(col, val) {
              filters.push([col, val]);
              return {
                eq(col2, val2) {
                  filters.push([col2, val2]);
                  deletedGoals.push(...filters);
                  return Promise.resolve({ error: null });
                },
              };
            },
          };
        },
        async single() {
          if (table === 'financial_goals') {
            return {
              data: {
                goal_id: 'g-rollback',
                user_id: 'clerk-user-1',
                title: 'Trip',
                target_amount: 10000,
                target_date: '2027-03-01',
                category_tag: 'Travel',
                status: 'ACTIVE',
                created_at: '2026-12-10T00:00:00Z',
              },
              error: null,
            };
          }
          return { data: null, error: { message: 'deposit insert failed' } };
        },
      };
    },
  };

  await assert.rejects(
    createFinancialGoal(chainSupabase, 'clerk-user-1', {
      name: 'Trip',
      targetAmount: 10000,
      currentAmount: 2000,
      targetDate: '2027-03-01',
      categoryTag: 'Travel',
    }),
    { message: /deposit insert failed/ }
  );
  assert.deepEqual(deletedGoals, [['goal_id', 'g-rollback'], ['user_id', 'clerk-user-1']]);
  void supabase;
});

test('updates goal, adds contribution, marks completed on reaching target, and deletes owned goal', async () => {
  const goalStatuses = [];
  const supabase = {
    from(table) {
      let op = 'select';
      let payload = null;
      return {
        insert(v) { op = 'insert'; payload = v; return this; },
        update(v) { op = 'update'; payload = v; return this; },
        delete() { op = 'delete'; return this; },
        select() { return this; },
        eq() {
          if (op === 'update' && table === 'financial_goals') goalStatuses.push(payload.status);
          return this;
        },
        then(resolve) { return resolve({ error: null }); },
        async maybeSingle() {
          return {
            data: {
              goal_id: 'g-1',
              user_id: 'clerk-user-1',
              title: payload.title,
              target_amount: payload.target_amount,
              target_date: payload.target_date,
              category_tag: payload.category_tag,
              status: payload.status,
              created_at: '2026-12-01T00:00:00Z',
            },
            error: null,
          };
        },
        async single() {
          return {
            data: {
              contribution_id: 'c-new',
              user_id: 'clerk-user-1',
              goal_id: 'g-1',
              amount: payload.amount,
              contribution_date: payload.contribution_date,
              note: payload.note,
              created_at: '2026-12-10T00:00:00Z',
            },
            error: null,
          };
        },
      };
    },
  };

  const goal = {
    id: 'g-1',
    name: 'Laptop',
    targetAmount: 10000,
    currentAmount: 8000,
    targetDate: '2027-05-01',
    categoryTag: 'Hardware',
    contributions: [{ id: 'c-1', amount: 8000, date: '2026-12-01' }],
  };

  const updated = await updateFinancialGoal(supabase, 'clerk-user-1', 'g-1', goal, {
    name: 'MacBook',
    currentAmount: 9000,
  });
  assert.equal(updated.name, 'MacBook');
  assert.equal(updated.currentAmount, 9000);
  assert.equal(updated.contributions.length, 2);

  const deposit = await addGoalContribution(supabase, 'clerk-user-1', updated, 1000, 'Final');
  assert.equal(deposit.nextCurrentAmount, 10000);
  assert.ok(goalStatuses.includes('COMPLETED'));

  await deleteFinancialGoal(supabase, 'clerk-user-1', 'g-1');
});
