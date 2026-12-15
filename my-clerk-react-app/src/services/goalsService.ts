import type { SupabaseClient } from '@supabase/supabase-js';
import type { SavingsGoal } from '../domain/types';

type GoalContribution = SavingsGoal['contributions'][number];
import { getLocalIsoDate } from '../domain/financeCalculations.ts';
import { isValidIsoDate } from '../domain/recurringCalculations.ts';
import { fetchAllRows } from './supabasePagination.ts';

type GoalRow = {
  goal_id: string;
  user_id: string;
  title: string;
  target_amount: number | string;
  target_date: string | null;
  category_tag: string | null;
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  created_at: string;
};

type ContributionRow = {
  contribution_id: string;
  user_id: string;
  goal_id: string;
  amount: number | string;
  contribution_date: string;
  note: string | null;
  created_at: string;
};

function roundPaise(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function mapContribution(row: ContributionRow): GoalContribution {
  return {
    id: row.contribution_id,
    amount: Number(row.amount),
    date: row.contribution_date,
    note: row.note ?? undefined,
  };
}

function mapGoal(row: GoalRow, contributions: GoalContribution[]): SavingsGoal {
  const currentAmount = roundPaise(
    contributions.reduce((sum, entry) => sum + entry.amount, 0)
  );
  return {
    id: row.goal_id,
    name: row.title,
    targetAmount: Number(row.target_amount),
    currentAmount,
    targetDate: row.target_date ?? getLocalIsoDate(),
    categoryTag: row.category_tag?.trim() || 'Savings',
    contributions,
  };
}

export async function loadFinancialGoals(
  supabase: SupabaseClient,
  userId: string
): Promise<SavingsGoal[]> {
  const [goals, contributions] = await Promise.all([
    fetchAllRows<GoalRow>(async (from, to) => await supabase
      .from('financial_goals')
      .select('goal_id,user_id,title,target_amount,target_date,category_tag,status,created_at')
      .eq('user_id', userId)
      .neq('status', 'CANCELLED')
      .order('created_at', { ascending: false })
      .order('goal_id', { ascending: false })
      .range(from, to)),
    fetchAllRows<ContributionRow>(async (from, to) => await supabase
      .from('financial_goal_contributions')
      .select('contribution_id,user_id,goal_id,amount,contribution_date,note,created_at')
      .eq('user_id', userId)
      .order('contribution_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('contribution_id', { ascending: false })
      .range(from, to)),
  ]);

  const contributionsByGoal = new Map<string, GoalContribution[]>();
  for (const row of contributions) {
    const list = contributionsByGoal.get(row.goal_id) ?? [];
    list.push(mapContribution(row));
    contributionsByGoal.set(row.goal_id, list);
  }

  return goals.map((goal) => mapGoal(goal, contributionsByGoal.get(goal.goal_id) ?? []));
}

export async function createFinancialGoal(
  supabase: SupabaseClient,
  userId: string,
  goal: Omit<SavingsGoal, 'id' | 'contributions'>
): Promise<SavingsGoal> {
  const name = goal.name.trim();
  if (name.length < 2) throw new Error('Enter a goal name with at least two characters.');
  if (!Number.isFinite(goal.targetAmount) || goal.targetAmount <= 0) {
    throw new Error('Target amount must be greater than ₹0.');
  }
  if (!Number.isFinite(goal.currentAmount) || goal.currentAmount < 0) {
    throw new Error('Starting balance cannot be negative.');
  }
  if (!isValidIsoDate(goal.targetDate)) {
    throw new Error('Choose a valid target date.');
  }

  const targetAmount = roundPaise(goal.targetAmount);
  const currentAmount = roundPaise(goal.currentAmount);
  const status = currentAmount >= targetAmount ? 'COMPLETED' : 'ACTIVE';

  const { data: createdRow, error } = await supabase
    .from('financial_goals')
    .insert({
      user_id: userId,
      title: name,
      target_amount: targetAmount,
      target_date: goal.targetDate,
      category_tag: goal.categoryTag.trim() || 'Savings',
      status,
    })
    .select('goal_id,user_id,title,target_amount,target_date,category_tag,status,created_at')
    .single();
  if (error) throw error;

  const row = createdRow as GoalRow;
  const contributions: GoalContribution[] = [];

  if (currentAmount > 0) {
    const todayIso = getLocalIsoDate();
    const { data: contribRow, error: contribError } = await supabase
      .from('financial_goal_contributions')
      .insert({
        user_id: userId,
        goal_id: row.goal_id,
        amount: currentAmount,
        contribution_date: todayIso,
        note: 'Initial deposit',
      })
      .select('contribution_id,user_id,goal_id,amount,contribution_date,note,created_at')
      .single();
    if (contribError) {
      // Clean up the newly inserted goal if initial deposit fails so state never drifts.
      await supabase
        .from('financial_goals')
        .delete()
        .eq('goal_id', row.goal_id)
        .eq('user_id', userId);
      throw contribError;
    }
    contributions.push(mapContribution(contribRow as ContributionRow));
  }

  return mapGoal(row, contributions);
}

export async function updateFinancialGoal(
  supabase: SupabaseClient,
  userId: string,
  goalId: string,
  current: SavingsGoal,
  updates: Partial<Omit<SavingsGoal, 'id'>>
): Promise<SavingsGoal> {
  const mergedName = (updates.name ?? current.name).trim();
  const mergedTarget = roundPaise(updates.targetAmount ?? current.targetAmount);
  const mergedTargetDate = updates.targetDate ?? current.targetDate;
  const mergedTag = (updates.categoryTag ?? current.categoryTag).trim() || 'Savings';
  const requestedCurrent = updates.currentAmount !== undefined
    ? roundPaise(updates.currentAmount)
    : current.currentAmount;

  if (mergedName.length < 2) throw new Error('Enter a goal name with at least two characters.');
  if (!Number.isFinite(mergedTarget) || mergedTarget <= 0) {
    throw new Error('Target amount must be greater than ₹0.');
  }
  if (!Number.isFinite(requestedCurrent) || requestedCurrent < 0) {
    throw new Error('Current saved amount cannot be negative.');
  }
  if (!isValidIsoDate(mergedTargetDate)) {
    throw new Error('Choose a valid target date.');
  }

  let nextContributions = [...current.contributions];
  const delta = roundPaise(requestedCurrent - current.currentAmount);

  if (delta > 0.009) {
    const todayIso = getLocalIsoDate();
    const { data: contribRow, error: contribError } = await supabase
      .from('financial_goal_contributions')
      .insert({
        user_id: userId,
        goal_id: goalId,
        amount: delta,
        contribution_date: todayIso,
        note: 'Balance adjustment',
      })
      .select('contribution_id,user_id,goal_id,amount,contribution_date,note,created_at')
      .single();
    if (contribError) throw contribError;
    nextContributions = [mapContribution(contribRow as ContributionRow), ...nextContributions];
  } else if (delta < -0.009) {
    throw new Error('Saved goal balances come from recorded contributions and cannot be reduced arbitrarily here.');
  }

  const nextSaved = roundPaise(
    nextContributions.reduce((sum, entry) => sum + entry.amount, 0)
  );
  const status = nextSaved >= mergedTarget ? 'COMPLETED' : 'ACTIVE';

  const { data: updatedRow, error } = await supabase
    .from('financial_goals')
    .update({
      title: mergedName,
      target_amount: mergedTarget,
      target_date: mergedTargetDate,
      category_tag: mergedTag,
      status,
    })
    .eq('goal_id', goalId)
    .eq('user_id', userId)
    .select('goal_id,user_id,title,target_amount,target_date,category_tag,status,created_at')
    .maybeSingle();

  if (error) throw error;
  if (!updatedRow) throw new Error('Savings goal was not found for this account.');

  return mapGoal(updatedRow as GoalRow, nextContributions);
}

export async function deleteFinancialGoal(
  supabase: SupabaseClient,
  userId: string,
  goalId: string
): Promise<void> {
  const { error } = await supabase
    .from('financial_goals')
    .delete()
    .eq('goal_id', goalId)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function addGoalContribution(
  supabase: SupabaseClient,
  userId: string,
  goal: SavingsGoal,
  amount: number,
  note?: string
): Promise<{ contribution: GoalContribution; nextCurrentAmount: number }> {
  const safeAmount = roundPaise(amount);
  if (!Number.isFinite(safeAmount) || safeAmount <= 0) {
    throw new Error('Contribution amount must be greater than ₹0.');
  }

  const todayIso = getLocalIsoDate();
  const { data: contribRow, error } = await supabase
    .from('financial_goal_contributions')
    .insert({
      user_id: userId,
      goal_id: goal.id,
      amount: safeAmount,
      contribution_date: todayIso,
      note: note?.trim() || 'Goal contribution',
    })
    .select('contribution_id,user_id,goal_id,amount,contribution_date,note,created_at')
    .single();
  if (error) throw error;

  const nextCurrentAmount = roundPaise(goal.currentAmount + safeAmount);
  if (nextCurrentAmount >= goal.targetAmount) {
    const { error: statusError } = await supabase
      .from('financial_goals')
      .update({ status: 'COMPLETED' })
      .eq('goal_id', goal.id)
      .eq('user_id', userId);
    if (statusError) throw statusError;
  }

  return {
    contribution: mapContribution(contribRow as ContributionRow),
    nextCurrentAmount,
  };
}
