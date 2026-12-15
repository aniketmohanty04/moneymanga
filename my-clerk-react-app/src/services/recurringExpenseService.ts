import type { SupabaseClient } from '@supabase/supabase-js';
import type { Category, RecurringExpense, RecurringFrequency, RecurringStatus } from '../domain/types';
import { isValidIsoDate } from '../domain/recurringCalculations.ts';
import { getLocalIsoDate } from '../domain/financeCalculations.ts';
import { getOrCreateCategoryId } from './categoryService.ts';
import { fetchAllRows } from './supabasePagination.ts';

type CategoryRow = { category_id: string; name: Category };
type RuleRow = {
  recurring_id: string; user_id: string; category_id: string | null; merchant: string;
  expected_amount: number | string; frequency: string; next_due_date: string;
  payment_method: RecurringExpense['paymentMethod'] | null; last_payment_date: string | null;
  status: RecurringStatus; billing_day: number | null; billing_month: number | null;
  pending_amount: number | string | null; pending_date: string | null;
  pending_transaction_id: string | null; overdue_confirmed_through: string | null;
};
type PaymentRow = {
  payment_id: string; recurring_id: string | null; transaction_id: string | null;
  due_date: string; payment_date: string; expected_amount: number | string;
  actual_amount: number | string; variance: number | string; confirmation_decision: string;
};
type ChangeRow = {
  history_id: string; recurring_id: string; old_amount: number | string;
  new_amount: number | string; effective_from: string;
};

const PAYMENT_METHODS = new Set(['UPI - PhonePe', 'UPI - GPay', 'UPI - Paytm', 'Debit Card', 'Bank Transfer', 'Cash']);
const FREQUENCIES = new Set<RecurringFrequency>(['weekly', 'monthly', 'yearly']);

function mapStatus(status: string | null | undefined): RecurringStatus {
  return status === 'paused' || status === 'cancelled' || status === 'confirmation_needed' ? status : 'active';
}

function paymentNote(row: ChangeRow): string {
  if (Number(row.old_amount) === Number(row.new_amount)) return 'Recurring schedule created';
  return 'Future recurring amount updated; past payments were preserved';
}

export async function loadRecurringExpenses(supabase: SupabaseClient, userId: string): Promise<RecurringExpense[]> {
  const [rules, categoryRows, payments, changes] = await Promise.all([
    fetchAllRows<RuleRow>(async (from, to) => await supabase.from('recurring_expenses')
      .select('recurring_id,user_id,category_id,merchant,expected_amount,frequency,next_due_date,payment_method,last_payment_date,status,billing_day,billing_month,pending_amount,pending_date,pending_transaction_id,overdue_confirmed_through')
      .eq('user_id', userId)
      .order('next_due_date')
      .order('recurring_id')
      .range(from, to)),
    fetchAllRows<CategoryRow>(async (from, to) => await supabase.from('categories')
      .select('category_id,name')
      .eq('user_id', userId)
      .order('category_id')
      .range(from, to)),
    fetchAllRows<PaymentRow>(async (from, to) => await supabase.from('recurring_expense_payments')
      .select('payment_id,recurring_id,transaction_id,due_date,payment_date,expected_amount,actual_amount,variance,confirmation_decision')
      .eq('user_id', userId)
      .order('payment_date', { ascending: false })
      .order('payment_id', { ascending: false })
      .range(from, to)),
    fetchAllRows<ChangeRow>(async (from, to) => await supabase.from('recurring_expense_history')
      .select('history_id,recurring_id,old_amount,new_amount,effective_from')
      .eq('user_id', userId)
      .order('effective_from', { ascending: false })
      .order('history_id', { ascending: false })
      .range(from, to)),
  ]);

  const categories = new Map(categoryRows.map((row) => [row.category_id, row.name]));
  return rules.flatMap((row) => {
    const category = row.category_id ? categories.get(row.category_id) : undefined;
    if (!FREQUENCIES.has(row.frequency as RecurringFrequency)) return [];
    const paymentHistory = payments.filter((payment) => payment.recurring_id === row.recurring_id).map((payment) => ({
      id: payment.payment_id,
      dueDate: payment.due_date,
      date: payment.payment_date,
      amount: Number(payment.actual_amount),
      expectedAmount: Number(payment.expected_amount),
      variance: Number(payment.variance),
      transactionId: payment.transaction_id ?? undefined,
      status: Math.abs(Number(payment.variance)) > 0.01 ? 'variance' as const : 'paid' as const,
      confirmationDecision: payment.confirmation_decision === 'pending'
        ? 'pending' as const
        : payment.confirmation_decision === 'confirmed_new'
          ? 'confirmed_new' as const
          : payment.confirmation_decision === 'kept_existing'
            ? 'kept_existing' as const
            : 'manual' as const,
    }));
    const changeHistory = changes.filter((change) => change.recurring_id === row.recurring_id).map((change) => ({
      id: change.history_id,
      date: change.effective_from,
      previousAmount: Number(change.old_amount),
      newAmount: Number(change.new_amount),
      decision: Number(change.old_amount) === Number(change.new_amount) ? 'initial' as const : 'confirmed_new' as const,
      note: paymentNote(change),
    }));
    return [{
      id: row.recurring_id,
      merchant: row.merchant,
      expectedAmount: Number(row.expected_amount),
      frequency: row.frequency as RecurringFrequency,
      category: category ?? 'Miscellaneous',
      paymentMethod: row.payment_method && PAYMENT_METHODS.has(row.payment_method) ? row.payment_method : 'Cash',
      lastPaymentDate: row.last_payment_date ?? '',
      nextPaymentDate: row.next_due_date,
      billingDay: row.billing_day ?? undefined,
      billingMonth: row.billing_month ?? undefined,
      status: mapStatus(row.status),
      overdueConfirmedThrough: row.overdue_confirmed_through ?? undefined,
      pendingAmountChange: row.pending_amount == null || row.pending_date == null || row.pending_transaction_id == null
        ? undefined
        : {
            detectedAmount: Number(row.pending_amount),
            detectedDate: row.pending_date,
            detectedTransactionId: row.pending_transaction_id,
            reason: `Your usual payment is ₹${Number(row.expected_amount).toLocaleString('en-IN')}, but this payment was ₹${Number(row.pending_amount).toLocaleString('en-IN')}.`,
          },
      paymentHistory,
      changeHistory,
    }];
  });
}

export function validateRecurringExpense(input: Pick<RecurringExpense, 'merchant' | 'expectedAmount' | 'frequency' | 'nextPaymentDate' | 'paymentMethod'>): void {
  if (input.merchant.trim().length < 2) throw new Error('Enter a merchant name with at least two characters.');
  if (!Number.isFinite(input.expectedAmount) || input.expectedAmount <= 0) throw new Error('Recurring amount must be greater than ₹0.');
  if (!FREQUENCIES.has(input.frequency)) throw new Error('Choose a supported recurring frequency.');
  if (!isValidIsoDate(input.nextPaymentDate)) throw new Error('Enter a valid next payment date.');
  if (!PAYMENT_METHODS.has(input.paymentMethod)) throw new Error('Choose a supported payment method.');
}

export function buildRecurringExpensePayload(item: Omit<RecurringExpense, 'id' | 'paymentHistory' | 'changeHistory'>, userId: string, categoryId: string, legacyLocalId?: string) {
  return {
    user_id: userId,
    category_id: categoryId,
    merchant: item.merchant.trim(),
    expected_amount: item.expectedAmount,
    frequency: item.frequency,
    effective_from: item.nextPaymentDate,
    next_due_date: item.nextPaymentDate,
    payment_method: item.paymentMethod,
    last_payment_date: item.lastPaymentDate || null,
    status: item.status,
    deleted_at: item.status === 'cancelled' ? new Date().toISOString() : null,
    billing_day: item.billingDay ?? Number(item.nextPaymentDate.slice(8, 10)),
    billing_month: item.billingMonth ?? Number(item.nextPaymentDate.slice(5, 7)),
    overdue_confirmed_through: item.overdueConfirmedThrough ?? null,
    legacy_local_id: legacyLocalId ?? null,
  };
}

export async function createRecurringExpense(
  supabase: SupabaseClient,
  userId: string,
  item: Omit<RecurringExpense, 'id' | 'paymentHistory' | 'changeHistory'>,
  legacyLocalId?: string,
): Promise<RecurringExpense> {
  validateRecurringExpense(item);
  if (legacyLocalId) {
    const existing = await supabase.from('recurring_expenses').select('recurring_id')
      .eq('user_id', userId).eq('legacy_local_id', legacyLocalId).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) {
      const existingRow = existing.data;
      const loaded = await loadRecurringExpenses(supabase, userId);
      const match = loaded.find((rule) => rule.id === existingRow.recurring_id);
      if (match) return match;
      throw new Error('Imported recurring rule exists but could not be loaded. Retry the finance sync.');
    }
  }
  const categoryId = await getOrCreateCategoryId(supabase, userId, item.category, 'expense');
  const { data, error } = await supabase.from('recurring_expenses')
    .insert(buildRecurringExpensePayload(item, userId, categoryId, legacyLocalId))
    .select('recurring_id').single();
  if (error) {
    if (legacyLocalId && error.code === '23505' && error.message.includes('recurring_expenses_user_legacy_local_id_key')) {
      const existing = await supabase.from('recurring_expenses').select('recurring_id')
        .eq('user_id', userId).eq('legacy_local_id', legacyLocalId).single();
      if (existing.error) throw existing.error;
      const loaded = await loadRecurringExpenses(supabase, userId);
      const existingRow = existing.data;
      if (!existingRow) throw new Error('Imported recurring rule could not be found. Retry the finance sync.');
      const match = loaded.find((rule) => rule.id === existingRow.recurring_id);
      if (match) return match;
    }
    throw error;
  }
  const today = getLocalIsoDate();
  return { ...item, id: data.recurring_id, paymentHistory: [], changeHistory: [{
    id: crypto.randomUUID(), date: today, previousAmount: item.expectedAmount, newAmount: item.expectedAmount, decision: 'initial', note: 'Created recurring schedule',
  }] };
}

export async function importRecurringExpenseChanges(
  supabase: SupabaseClient,
  userId: string,
  recurringId: string,
  legacyRecurringId: string,
  changes: RecurringExpense['changeHistory'],
): Promise<void> {
  const rows = changes.filter((change) => change.decision !== 'initial').map((change) => ({
    user_id: userId,
    recurring_id: recurringId,
    old_amount: change.previousAmount,
    new_amount: change.newAmount,
    effective_from: change.date,
    confirmed_at: `${change.date}T00:00:00.000Z`,
    legacy_local_id: `${legacyRecurringId}:change:${change.id}`,
  }));
  if (rows.length === 0) return;
  const { error } = await supabase.from('recurring_expense_history').upsert(rows, { onConflict: 'user_id,legacy_local_id' });
  if (error) throw error;
}

export async function importRecurringPaymentHistory(
  supabase: SupabaseClient,
  recurringId: string,
  legacyPaymentId: string,
  transactionId: string | null,
  dueDate: string,
  paymentDate: string,
  expectedAmount: number,
  actualAmount: number,
  decision: NonNullable<RecurringExpense['paymentHistory'][number]['confirmationDecision']>,
): Promise<void> {
  const { error } = await supabase.rpc('import_recurring_payment_history', {
    p_recurring_id: recurringId,
    p_transaction_id: transactionId,
    p_legacy_local_id: legacyPaymentId,
    p_due_date: dueDate,
    p_payment_date: paymentDate,
    p_expected_amount: expectedAmount,
    p_actual_amount: actualAmount,
    p_decision: decision,
  });
  if (error) throw error;
}

export async function updateRecurringExpense(
  supabase: SupabaseClient,
  userId: string,
  recurringId: string,
  current: RecurringExpense,
  updates: Partial<Omit<RecurringExpense, 'id' | 'paymentHistory' | 'changeHistory'>>,
): Promise<RecurringExpense> {
  const merged = { ...current, ...updates };
  if (current.pendingAmountChange) {
    throw new Error('Resolve the detected payment amount before editing this recurring rule.');
  }
  validateRecurringExpense(merged);
  const payload: Record<string, unknown> = {};
  if ('merchant' in updates) payload.merchant = merged.merchant.trim();
  if ('expectedAmount' in updates) payload.expected_amount = merged.expectedAmount;
  if ('frequency' in updates) payload.frequency = merged.frequency;
  if ('nextPaymentDate' in updates) payload.next_due_date = merged.nextPaymentDate;
  if ('paymentMethod' in updates) payload.payment_method = merged.paymentMethod;
  if ('lastPaymentDate' in updates) payload.last_payment_date = merged.lastPaymentDate || null;
  if ('status' in updates) {
    payload.status = merged.status;
    payload.deleted_at = merged.status === 'cancelled' ? new Date().toISOString() : null;
  }
  if ('billingDay' in updates || 'nextPaymentDate' in updates) payload.billing_day = merged.billingDay ?? Number(merged.nextPaymentDate.slice(8, 10));
  if ('billingMonth' in updates || 'nextPaymentDate' in updates) payload.billing_month = merged.billingMonth ?? Number(merged.nextPaymentDate.slice(5, 7));
  if ('overdueConfirmedThrough' in updates) payload.overdue_confirmed_through = merged.overdueConfirmedThrough ?? null;
  if ('category' in updates) payload.category_id = await getOrCreateCategoryId(supabase, userId, merged.category, 'expense');
  const { data: updatedRow, error } = await supabase.from('recurring_expenses').update(payload)
    .eq('recurring_id', recurringId).eq('user_id', userId).select('recurring_id').maybeSingle();
  if (error) throw error;
  if (!updatedRow) throw new Error('Recurring rule was not found for the authenticated account.');
  if ('expectedAmount' in updates && current.expectedAmount !== merged.expectedAmount) {
    const refreshed = await loadRecurringExpenses(supabase, userId);
    return refreshed.find((item) => item.id === recurringId) ?? merged;
  }
  return merged;
}

export async function softDeleteRecurringExpense(supabase: SupabaseClient, userId: string, recurringId: string): Promise<void> {
  const { data, error } = await supabase.from('recurring_expenses').update({
    status: 'cancelled', deleted_at: new Date().toISOString(),
  }).eq('recurring_id', recurringId).eq('user_id', userId).select('recurring_id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Recurring rule was not found for the authenticated account.');
}

export async function confirmRecurringPaymentChange(
  supabase: SupabaseClient,
  userId: string,
  paymentId: string,
  decision: 'confirmed_new' | 'kept_existing',
): Promise<void> {
  const { error } = await supabase.rpc('confirm_recurring_payment_change', {
    p_payment_id: paymentId,
    p_decision: decision,
  });
  if (error) throw error;
  void userId;
}

export async function confirmRecurringUnpaid(supabase: SupabaseClient, userId: string, item: RecurringExpense): Promise<void> {
  if (item.nextPaymentDate >= getLocalIsoDate()) throw new Error('Only a past due payment can be confirmed as overdue.');
  const { data, error } = await supabase.from('recurring_expenses').update({ overdue_confirmed_through: item.nextPaymentDate })
    .eq('recurring_id', item.id).eq('user_id', userId).select('recurring_id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Recurring rule was not found for the authenticated account.');
}
