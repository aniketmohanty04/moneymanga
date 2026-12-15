import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Budget,
  Category,
  DemoStoreState,
  ExpenseNature,
  PaymentMethod,
  StudentProfile,
  Transaction,
  UserPreferences,
} from '../domain/types';
import type { BudgetPeriodMode } from '../domain/financeTypes';
import { getOrCreateCategoryId } from './categoryService.ts';
import { deleteUserStorageDocuments, processPendingFinancialDocumentCleanup } from './receiptService.ts';
import { fetchAllRows } from './supabasePagination.ts';
import { isValidIsoDate } from '../domain/recurringCalculations.ts';

type TransactionRow = {
  transaction_id: string;
  category_id: string | null;
  amount: number | string;
  transaction_type: 'INCOME' | 'EXPENSE' | 'SAVINGS';
  expense_class: 'FIXED' | 'VARIABLE' | null;
  merchant: string | null;
  description: string | null;
  transaction_date: string;
  source: 'MANUAL' | 'UPI_SCREENSHOT' | 'BILL_RECEIPT';
  payment_method: PaymentMethod | null;
  upi_ref: string | null;
  recurring_expense_id: string | null;
  recurring_due_date: string | null;
  submission_id: string | null;
};

type CategoryRow = {
  category_id: string;
  name: string;
};

type CategoryBudgetRow = {
  category_budget_id: string;
  category_id: string;
  monthly_limit: number | string;
  alert_threshold_pct: number;
};

type MonthlyBudgetRow = {
  monthly_income_target: number | string | null;
  savings_reserve: number | string | null;
};

type UserProfileSettingsRow = {
  display_name: string | null;
  email: string | null;
  university: string | null;
  semester: string | null;
  opening_balance: number | string | null;
  cycle_start_day: number | null;
  budget_period_mode: BudgetPeriodMode | null;
  projected_budget_warning_pct: number | string | null;
  projected_budget_overspend_pct: number | string | null;
  theme: UserPreferences['theme'] | null;
};

export interface RemoteProfileSettings {
  name?: string;
  email?: string;
  university?: string;
  semester?: string;
  openingBalance?: number;
  cycleStartDay?: number;
  budgetPeriodMode?: BudgetPeriodMode;
  projectedBudgetWarningPct?: number;
  projectedBudgetOverspendPct?: number;
  theme?: UserPreferences['theme'];
}

type ReceiptRow = {
  receipt_id: string;
  user_id: string;
  transaction_id: string;
  storage_path: string;
  receipt_type: string;
  created_at: string;
};

type ReceiptItemRow = {
  receipt_id: string;
  item_name: string;
  quantity: number | string;
  item_amount: number | string;
};

const DEFAULT_PAYMENT_METHOD: PaymentMethod = 'Cash';

function fromDatabaseSource(source: TransactionRow['source']): Transaction['source'] {
  return source === 'MANUAL' ? 'manual' : 'scanner';
}

function toDatabaseSource(transaction: Omit<Transaction, 'id'>): TransactionRow['source'] {
  if (transaction.source !== 'scanner') return 'MANUAL';
  return transaction.supportingDocs?.some((doc) => doc.sourceType === 'receipt')
    ? 'BILL_RECEIPT'
    : 'UPI_SCREENSHOT';
}

function mapTransaction(
  row: TransactionRow,
  categoryNames: Map<string, string>
): Transaction {
  const type = row.transaction_type === 'INCOME' ? 'income' : 'expense';
  const category = (row.category_id && categoryNames.get(row.category_id)) || 'Miscellaneous';
  return {
    id: row.transaction_id,
    type,
    isSavingsContribution: row.transaction_type === 'SAVINGS',
    expenseNature:
      type === 'expense'
        ? ((row.expense_class?.toLowerCase() as ExpenseNature | undefined) ?? 'variable')
        : undefined,
    merchant: row.merchant || category,
    amount: Number(row.amount),
    date: row.transaction_date.slice(0, 10),
    category: category as Category,
    paymentMethod: row.payment_method || DEFAULT_PAYMENT_METHOD,
    source: fromDatabaseSource(row.source),
    notes: row.description || undefined,
    upiRef: row.upi_ref || undefined,
    recurringExpenseId: row.recurring_expense_id || undefined,
    recurringDueDate: row.recurring_due_date || undefined,
    submissionId: row.submission_id || undefined,
  };
}

function transactionPayload(
  transaction: Omit<Transaction, 'id'>,
  userId: string,
  categoryId: string,
  legacyLocalId?: string,
) {
  return {
    user_id: userId,
    category_id: categoryId,
    amount: transaction.amount,
    transaction_type: transaction.type.toUpperCase(),
    expense_class:
      transaction.type === 'expense'
        ? (transaction.expenseNature || 'variable').toUpperCase()
        : null,
    merchant: transaction.merchant,
    description: transaction.notes || null,
    transaction_date: new Date(transaction.date + 'T00:00:00.000Z').toISOString(),
    source: toDatabaseSource(transaction),
    payment_method: transaction.paymentMethod,
    upi_ref: transaction.upiRef || null,
    recurring_expense_id: transaction.recurringExpenseId || null,
    recurring_due_date: transaction.recurringDueDate || null,
    submission_id: transaction.submissionId || null,
    legacy_local_id: legacyLocalId ?? null,
    updated_at: new Date().toISOString(),
  };
}

export async function loadFinancialData(
  supabase: SupabaseClient,
  userId: string,
  activeMonth: string
): Promise<{
  transactions: Transaction[];
  categoryBudgets: Budget[];
  monthlyIncomeTarget: number | null;
  savingsReserve: number | null;
  profileSettings: RemoteProfileSettings | null;
}> {
  const periodStart = activeMonth + '-01';
  const [transactionRows, categoryResult, categoryBudgetResult, monthlyBudgetResult, profileResult, receiptRows, receiptItemRows] =
    await Promise.all([
      fetchAllRows<TransactionRow>(async (from, to) => await supabase
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .order('transaction_date', { ascending: false })
        .order('transaction_id', { ascending: false })
        .range(from, to)),
      supabase.from('categories').select('category_id,name').eq('user_id', userId),
      supabase
        .from('category_budgets')
        .select('category_budget_id,category_id,monthly_limit,alert_threshold_pct')
        .eq('user_id', userId)
        .eq('period_start', periodStart),
      supabase
        .from('budgets')
        .select('monthly_income_target,savings_reserve')
        .eq('user_id', userId)
        .eq('period_start', periodStart)
        .maybeSingle(),
      supabase
        .from('user_profiles')
        .select('display_name,email,university,semester,opening_balance,cycle_start_day,budget_period_mode,projected_budget_warning_pct,projected_budget_overspend_pct,theme')
        .eq('clerk_user_id', userId)
        .maybeSingle(),
      fetchAllRows<ReceiptRow>(async (from, to) => await supabase
        .from('receipts')
        .select('receipt_id,user_id,transaction_id,storage_path,receipt_type,created_at')
        .eq('user_id', userId)
        .order('receipt_id')
        .range(from, to)),
      fetchAllRows<ReceiptItemRow>(async (from, to) => await supabase
        .from('receipt_items')
        .select('receipt_id,item_name,quantity,item_amount')
        .eq('user_id', userId)
        .order('receipt_id')
        .order('item_name')
        .order('quantity')
        .order('item_amount')
        .range(from, to)),
    ]);

  if (categoryResult.error) throw categoryResult.error;
  if (categoryBudgetResult.error) throw categoryBudgetResult.error;
  if (monthlyBudgetResult.error) throw monthlyBudgetResult.error;
  if (profileResult.error) throw profileResult.error;

  const categories = (categoryResult.data || []) as CategoryRow[];
  const categoryNames = new Map(categories.map((item) => [item.category_id, item.name]));
  const categoryByName = new Map(categories.map((item) => [item.category_id, item.name]));
  const budgets = (categoryBudgetResult.data || []) as CategoryBudgetRow[];
  const receiptItems = receiptItemRows;
  const docsByTransaction = new Map<string, NonNullable<Transaction['supportingDocs']>>();
  for (const receipt of receiptRows) {
    const items = receiptItems.filter((item) => item.receipt_id === receipt.receipt_id).map((item) => ({
      name: item.item_name,
      qty: Number(item.quantity),
      price: Number(item.item_amount),
    }));
    const isBill = receipt.receipt_type === 'BILL_RECEIPT';
    const docs = docsByTransaction.get(receipt.transaction_id) ?? [];
    docs.push({
      id: receipt.receipt_id,
      label: receipt.storage_path.split('/').at(-1) ?? 'Supporting document',
      sourceType: isBill ? 'receipt' : 'upi',
      attachedAt: receipt.created_at.slice(0, 10),
      filePath: receipt.storage_path,
      documentType: isBill ? 'bill_receipt' : 'upi_screenshot',
      ...(items.length ? { items } : {}),
    });
    docsByTransaction.set(receipt.transaction_id, docs);
  }

  const budgetData = monthlyBudgetResult.data as MonthlyBudgetRow | null;
  const profileRow = profileResult.data as UserProfileSettingsRow | null;
  const profileSettings: RemoteProfileSettings | null = profileRow
    ? {
        ...(profileRow.display_name ? { name: profileRow.display_name } : {}),
        ...(profileRow.email ? { email: profileRow.email } : {}),
        ...(profileRow.university != null ? { university: profileRow.university } : {}),
        ...(profileRow.semester != null ? { semester: profileRow.semester } : {}),
        ...(profileRow.opening_balance != null ? { openingBalance: Number(profileRow.opening_balance) } : {}),
        ...(profileRow.cycle_start_day != null ? { cycleStartDay: Number(profileRow.cycle_start_day) } : {}),
        ...(profileRow.budget_period_mode ? { budgetPeriodMode: profileRow.budget_period_mode } : {}),
        ...(profileRow.projected_budget_warning_pct != null
          ? { projectedBudgetWarningPct: Number(profileRow.projected_budget_warning_pct) }
          : {}),
        ...(profileRow.projected_budget_overspend_pct != null
          ? { projectedBudgetOverspendPct: Number(profileRow.projected_budget_overspend_pct) }
          : {}),
        ...(profileRow.theme ? { theme: profileRow.theme } : {}),
      }
    : null;

  return {
    transactions: transactionRows.map((row) => ({
      ...mapTransaction(row, categoryNames),
      supportingDocs: docsByTransaction.get(row.transaction_id) ?? [],
    })),
    categoryBudgets: budgets.flatMap((row) => {
      const name = categoryByName.get(row.category_id);
      if (!name) return [];
      return [{
        id: row.category_budget_id,
        category: name as Budget['category'],
        limit: Number(row.monthly_limit),
        alertThresholdPct: row.alert_threshold_pct,
      }];
    }),
    monthlyIncomeTarget:
      budgetData?.monthly_income_target == null
        ? null
        : Number(budgetData.monthly_income_target),
    savingsReserve:
      budgetData?.savings_reserve == null
        ? null
        : Number(budgetData.savings_reserve),
    profileSettings,
  };
}

export async function createFinancialTransaction(
  supabase: SupabaseClient,
  userId: string,
  transaction: Omit<Transaction, 'id'>,
  legacyLocalId?: string,
): Promise<Transaction> {
  if (!Number.isFinite(transaction.amount) || transaction.amount <= 0) throw new Error('Transaction amount must be greater than ₹0.');
  if (!isValidIsoDate(transaction.date)) throw new Error('Transaction date must be a valid calendar date.');
  if (transaction.recurringDueDate && !isValidIsoDate(transaction.recurringDueDate)) throw new Error('Recurring due date must be a valid calendar date.');
  if (legacyLocalId) {
    const existing = await supabase.from('transactions').select('*').eq('user_id', userId)
      .eq('legacy_local_id', legacyLocalId).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) {
      const row = existing.data as TransactionRow;
      return mapTransaction(row, new Map(row.category_id ? [[row.category_id, transaction.category]] : []));
    }
  }
  if (transaction.submissionId) {
    const existing = await supabase.from('transactions').select('*').eq('user_id', userId)
      .eq('submission_id', transaction.submissionId).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) {
      const row = existing.data as TransactionRow;
      return mapTransaction(row, new Map(row.category_id ? [[row.category_id, transaction.category]] : []));
    }
  }
  const categoryId = await getOrCreateCategoryId(
    supabase,
    userId,
    transaction.category,
    transaction.type
  );
  const { data, error } = await supabase
    .from('transactions')
    .insert(transactionPayload(transaction, userId, categoryId, legacyLocalId))
    .select('*')
    .single();

  if (error) {
    // Another request may have won the insert race on the UPI unique index
    // before PostgreSQL reports the submission-id index. Resolve by the stable
    // client request id for any unique violation before surfacing a duplicate.
    if (transaction.submissionId && error.code === '23505') {
      const existing = await supabase.from('transactions').select('*').eq('user_id', userId)
        .eq('submission_id', transaction.submissionId).maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) {
        return mapTransaction(existing.data as TransactionRow, new Map([[categoryId, transaction.category]]));
      }
    }
    if (legacyLocalId && error.code === '23505' && error.message.includes('transactions_user_legacy_local_id_key')) {
      const existing = await supabase.from('transactions').select('*').eq('user_id', userId)
        .eq('legacy_local_id', legacyLocalId).single();
      if (existing.error) throw existing.error;
      return mapTransaction(existing.data as TransactionRow, new Map([[categoryId, transaction.category]]));
    }
    if (error.code === '23505' && error.message.includes('transactions_user_upi_ref_unique')) {
      throw new Error('This UPI reference is already recorded for your account. Review the existing transaction before saving.');
    }
    throw error;
  }
  return mapTransaction(data as TransactionRow, new Map([[categoryId, transaction.category]]));
}

export async function updateFinancialTransaction(
  supabase: SupabaseClient,
  userId: string,
  transactionId: string,
  current: Omit<Transaction, 'id'>,
  updates: Partial<Omit<Transaction, 'id'>>
): Promise<void> {
  const merged = { ...current, ...updates };
  if (!Number.isFinite(merged.amount) || merged.amount <= 0) throw new Error('Transaction amount must be greater than ₹0.');
  if (!isValidIsoDate(merged.date)) throw new Error('Transaction date must be a valid calendar date.');
  const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if ('amount' in updates) payload.amount = updates.amount;
  if ('type' in updates) payload.transaction_type = updates.type?.toUpperCase();
  if ('type' in updates || 'expenseNature' in updates) {
    payload.expense_class = merged.type === 'expense'
      ? (merged.expenseNature || 'variable').toUpperCase()
      : null;
  }
  if ('merchant' in updates) payload.merchant = updates.merchant;
  if ('notes' in updates) payload.description = updates.notes || null;
  if ('date' in updates) payload.transaction_date = new Date(merged.date + 'T00:00:00.000Z').toISOString();
  if ('paymentMethod' in updates) payload.payment_method = updates.paymentMethod;
  if ('upiRef' in updates) payload.upi_ref = updates.upiRef || null;
  if ('source' in updates || 'supportingDocs' in updates) payload.source = toDatabaseSource(merged);
  if ('recurringExpenseId' in updates) payload.recurring_expense_id = merged.recurringExpenseId || null;
  if ('recurringDueDate' in updates) payload.recurring_due_date = merged.recurringDueDate || null;
  if ('category' in updates || 'type' in updates) {
    payload.category_id = await getOrCreateCategoryId(
      supabase,
      userId,
      merged.category,
      merged.type
    );
  }
  const { data: updated, error } = await supabase
    .from('transactions')
    .update(payload)
    .eq('transaction_id', transactionId)
    .eq('user_id', userId)
    .select('transaction_id')
    .maybeSingle();

  if (error) throw error;
  if (!updated) throw new Error('Transaction was not found for the authenticated account.');
}

export async function deleteFinancialTransaction(
  supabase: SupabaseClient,
  userId: string,
  transactionId: string
): Promise<void> {
  const { error } = await supabase.rpc('delete_financial_transaction_with_documents', {
    p_transaction_id: transactionId,
  });
  if (error) throw error;
  try {
    await processPendingFinancialDocumentCleanup(supabase, userId);
  } catch (cleanupError) {
    const detail = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
    throw new Error(`The transaction and its document records were deleted, but uploaded-file cleanup is still pending. Retry the delete to finish cleanup. ${detail}`);
  }
}

export async function saveCategoryBudget(
  supabase: SupabaseClient,
  userId: string,
  activeMonth: string,
  budget: Omit<Budget, 'id'>
): Promise<Budget> {
  const categoryId = await getOrCreateCategoryId(supabase, userId, budget.category, 'expense');
  const { data, error } = await supabase
    .from('category_budgets')
    .upsert(
      {
        user_id: userId,
        category_id: categoryId,
        period_start: activeMonth + '-01',
        monthly_limit: budget.limit,
        alert_threshold_pct: budget.alertThresholdPct,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,period_start,category_id' }
    )
    .select('category_budget_id')
    .single();
  if (error) throw error;
  return { ...budget, id: data.category_budget_id };
}

export async function removeCategoryBudget(
  supabase: SupabaseClient,
  userId: string,
  budgetId: string
): Promise<void> {
  const { error } = await supabase
    .from('category_budgets')
    .delete()
    .eq('category_budget_id', budgetId)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function saveMonthlyBudgetSettings(
  supabase: SupabaseClient,
  userId: string,
  activeMonth: string,
  settings: {
    monthlyIncomeTarget?: number;
    savingsReserve?: number;
  }
): Promise<void> {
  const payload: Record<string, unknown> = {
    user_id: userId,
    period_start: activeMonth + '-01',
    currency: 'INR',
  };
  if (settings.monthlyIncomeTarget !== undefined) {
    if (!Number.isFinite(settings.monthlyIncomeTarget) || settings.monthlyIncomeTarget < 0) {
      throw new Error('Monthly allowance target cannot be negative.');
    }
    payload.monthly_income_target = Math.round(settings.monthlyIncomeTarget * 100) / 100;
  }
  if (settings.savingsReserve !== undefined) {
    if (!Number.isFinite(settings.savingsReserve) || settings.savingsReserve < 0) {
      throw new Error('Planned savings reserve cannot be negative.');
    }
    payload.savings_reserve = Math.round(settings.savingsReserve * 100) / 100;
  }
  const { error } = await supabase
    .from('budgets')
    .upsert(payload, { onConflict: 'user_id,period_start' });
  if (error) throw error;
}

export async function saveMonthlyIncomeTarget(
  supabase: SupabaseClient,
  userId: string,
  activeMonth: string,
  monthlyIncomeTarget: number
): Promise<void> {
  await saveMonthlyBudgetSettings(supabase, userId, activeMonth, { monthlyIncomeTarget });
}

export async function saveProfileSettings(
  supabase: SupabaseClient,
  userId: string,
  updates: Partial<StudentProfile> & Partial<UserPreferences>
): Promise<void> {
  const payload: Record<string, unknown> = {
    clerk_user_id: userId,
    updated_at: new Date().toISOString(),
  };
  if ('name' in updates && updates.name !== undefined) payload.display_name = updates.name.trim() || null;
  if ('email' in updates && updates.email !== undefined) payload.email = updates.email.trim() || null;
  if ('university' in updates && updates.university !== undefined) payload.university = updates.university.trim() || null;
  if ('semester' in updates && updates.semester !== undefined) payload.semester = updates.semester.trim() || null;
  if ('openingBalance' in updates && updates.openingBalance !== undefined) {
    if (!Number.isFinite(updates.openingBalance) || updates.openingBalance < 0) {
      throw new Error('Opening balance cannot be negative.');
    }
    payload.opening_balance = Math.round(updates.openingBalance * 100) / 100;
  }
  if ('cycleStartDay' in updates && updates.cycleStartDay !== undefined) {
    if (!Number.isInteger(updates.cycleStartDay) || updates.cycleStartDay < 1 || updates.cycleStartDay > 31) {
      throw new Error('Budget cycle start day must be between 1 and 31.');
    }
    payload.cycle_start_day = updates.cycleStartDay;
  }
  if ('budgetPeriodMode' in updates && updates.budgetPeriodMode !== undefined) {
    payload.budget_period_mode = updates.budgetPeriodMode;
  }
  if ('projectedBudgetWarningPct' in updates && updates.projectedBudgetWarningPct !== undefined) {
    payload.projected_budget_warning_pct = updates.projectedBudgetWarningPct;
  }
  if ('projectedBudgetOverspendPct' in updates && updates.projectedBudgetOverspendPct !== undefined) {
    payload.projected_budget_overspend_pct = updates.projectedBudgetOverspendPct;
  }
  if ('theme' in updates && updates.theme !== undefined) {
    payload.theme = updates.theme;
  }

  const { error } = await supabase
    .from('user_profiles')
    .upsert(payload, { onConflict: 'clerk_user_id' });
  if (error) throw error;
}

export async function clearUserFinancialData(
  supabase: SupabaseClient,
  userId: string
): Promise<void> {
  const { error } = await supabase.rpc('clear_user_financial_data');
  if (error) throw new Error(`Ledger records were not confirmed as cleared: ${error.message}`);
  const profileQuery = supabase.from('user_profiles') as unknown as {
    update?: (values: Record<string, unknown>) => { eq: (col: string, val: string) => PromiseLike<{ error: { message?: string } | null }> };
  };
  if (typeof profileQuery.update === 'function') {
    const resetProfile = await profileQuery
      .update({ opening_balance: 0, updated_at: new Date().toISOString() })
      .eq('clerk_user_id', userId);
    if (resetProfile.error) {
      throw new Error(`Ledger records were cleared, but profile opening balance could not be reset: ${resetProfile.error.message ?? 'unknown error'}`);
    }
  }
  try {
    await processPendingFinancialDocumentCleanup(supabase, userId);
    await deleteUserStorageDocuments(supabase, userId);
  } catch (cleanupError) {
    const detail = cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
    throw new LedgerStorageCleanupPendingError(
      `Ledger records were cleared, but some uploaded files could not be deleted. Retry Clear All Ledger Data to remove any remaining files. ${detail}`
    );
  }
}

/** Signals a partial clear: PostgreSQL committed, but Storage cleanup is pending. */
export class LedgerStorageCleanupPendingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerStorageCleanupPendingError';
  }
}

export function mergeFinancialData(
  state: DemoStoreState,
  remote: Awaited<ReturnType<typeof loadFinancialData>>
): DemoStoreState {
  const remoteProfile = remote.profileSettings;
  return {
    ...state,
    monthlyBudgetCap: remote.monthlyIncomeTarget ?? state.monthlyBudgetCap,
    savingsReserve: remote.savingsReserve ?? state.savingsReserve,
    profile: {
      ...state.profile,
      name: remoteProfile?.name ?? state.profile.name,
      email: remoteProfile?.email ?? state.profile.email,
      university: remoteProfile?.university ?? state.profile.university,
      semester: remoteProfile?.semester ?? state.profile.semester,
      openingBalance: remoteProfile?.openingBalance ?? state.profile.openingBalance,
      cycleStartDay: remoteProfile?.cycleStartDay ?? state.profile.cycleStartDay,
      monthlyAllowanceTarget: remote.monthlyIncomeTarget ?? state.profile.monthlyAllowanceTarget,
    },
    preferences: {
      ...state.preferences,
      ...(remoteProfile?.budgetPeriodMode ? { budgetPeriodMode: remoteProfile.budgetPeriodMode } : {}),
      ...(remoteProfile?.projectedBudgetWarningPct !== undefined
        ? { projectedBudgetWarningPct: remoteProfile.projectedBudgetWarningPct }
        : {}),
      ...(remoteProfile?.projectedBudgetOverspendPct !== undefined
        ? { projectedBudgetOverspendPct: remoteProfile.projectedBudgetOverspendPct }
        : {}),
      ...(remoteProfile?.theme ? { theme: remoteProfile.theme } : {}),
    },
    transactions: remote.transactions,
    budgets: remote.categoryBudgets,
  };
}
