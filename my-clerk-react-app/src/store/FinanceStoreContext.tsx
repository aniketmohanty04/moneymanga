import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppAuth } from '../auth/useAppAuth';
import { useSupabase } from '../lib/supabase';
import {
  computeAnalyticsData,
  computeDashboardMetrics,
} from '../domain/financeEngine';
import { computeAdvisorReport } from '../domain/advisorEngine';
import { getLocalIsoDate } from '../domain/financeCalculations';
import { addRecurringFrequency, matchRecurringExpense, normalizeMerchant } from '../domain/recurringCalculations.ts';
import type {
  Budget,
  DemoStoreState,
  RecurringExpense,
  SavingsGoal,
  StudentProfile,
  SupportingDoc,
  Transaction,
  UserPreferences,
} from '../domain/types';
import {
  FinanceStoreContext,
  type FinanceStoreContextValue,
} from './useFinanceStore';
import {
  clearUserFinancialData,
  createFinancialTransaction,
  deleteFinancialTransaction,
  LedgerStorageCleanupPendingError,
  loadFinancialData,
  mergeFinancialData,
  removeCategoryBudget,
  saveCategoryBudget,
  saveMonthlyBudgetSettings,
  saveProfileSettings,
  updateFinancialTransaction,
} from '../services/financialDataService';
import {
  addGoalContribution,
  createFinancialGoal,
  deleteFinancialGoal,
  loadFinancialGoals,
  updateFinancialGoal,
} from '../services/goalsService';
import {
  confirmRecurringPaymentChange,
  confirmRecurringUnpaid as confirmRecurringUnpaidService,
  createRecurringExpense,
  importRecurringExpenseChanges,
  importRecurringPaymentHistory,
  loadRecurringExpenses,
  softDeleteRecurringExpense,
  updateRecurringExpense as updateRecurringExpenseService,
} from '../services/recurringExpenseService';
import { uploadTransactionDocument } from '../services/receiptService';

const GUEST_STORAGE_KEY = 'moneymanager_guest_v2';
const GUEST_IMPORT_KEY_PREFIX = 'moneymanager_guest_imported_v2_';

interface GuestImportProgress {
  transactionIds: string[];
  budgetKeys: string[];
  recurringIds: string[];
  recurringIdMap: Record<string, string>;
  transactionIdMap: Record<string, string>;
  savingsGoalIds: string[];
  profileSnapshot: string;
}

function budgetImportKey(budget: Budget, activeMonth: string): string {
  return `${budget.category}:${activeMonth}:${budget.limit}:${budget.alertThresholdPct}`;
}

function profileImportSnapshot(guest: DemoStoreState, activeMonth: string): string {
  return JSON.stringify([
    activeMonth,
    guest.profile.openingBalance,
    guest.profile.monthlyAllowanceTarget,
    guest.savingsReserve ?? 0,
    guest.profile.cycleStartDay,
    guest.preferences.budgetPeriodMode ?? 'calendar',
  ]);
}

function readImportProgress(raw: string | null): GuestImportProgress {
  const empty: GuestImportProgress = {
    transactionIds: [],
    budgetKeys: [],
    recurringIds: [],
    recurringIdMap: {},
    transactionIdMap: {},
    savingsGoalIds: [],
    profileSnapshot: '',
  };
  if (!raw || raw === 'true') return empty;
  try {
    const value = JSON.parse(raw) as Partial<GuestImportProgress>;
    return {
      transactionIds: Array.isArray(value.transactionIds) ? value.transactionIds : [],
      budgetKeys: Array.isArray(value.budgetKeys) ? value.budgetKeys : [],
      recurringIds: Array.isArray(value.recurringIds) ? value.recurringIds : [],
      recurringIdMap: value.recurringIdMap && typeof value.recurringIdMap === 'object' ? value.recurringIdMap : {},
      transactionIdMap: value.transactionIdMap && typeof value.transactionIdMap === 'object' ? value.transactionIdMap : {},
      savingsGoalIds: Array.isArray(value.savingsGoalIds) ? value.savingsGoalIds : [],
      profileSnapshot: typeof value.profileSnapshot === 'string' ? value.profileSnapshot : '',
    };
  } catch {
    return empty;
  }
}

function getStorageKey(userId: string | null): string {
  return userId ? `moneymanager_user_${userId}_v2` : GUEST_STORAGE_KEY;
}

function createEmptyState(overrides?: { name?: string; email?: string }): DemoStoreState {
  const now = new Date();
  const activeMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  return {
    version: 2,
    activeMonth,
    monthlyBudgetCap: 0,
    savingsReserve: 0,
    transactions: [],
    budgets: [],
    budgetHistory: [],
    recurringExpenses: [],
    savingsGoals: [],
    profile: {
      name: overrides?.name || 'Guest',
      email: overrides?.email || '',
      university: '',
      semester: '',
      monthlyAllowanceTarget: 0,
      cycleStartDay: 1,
      openingBalance: 0,
    },
    preferences: {
      theme: 'light',
      compactDensity: false,
      budgetThresholdAlerts: true,
      recurringReminders: true,
      weeklyDigest: true,
      currencyCode: 'INR',
    },
  };
}

function loadStateForKey(
  storageKey: string,
  overrides?: { name?: string; email?: string }
): DemoStoreState {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return createEmptyState(overrides);
    const parsed = JSON.parse(raw) as DemoStoreState;
    if (!parsed || parsed.version !== 2 || !Array.isArray(parsed.transactions)) {
      return createEmptyState(overrides);
    }
    if (overrides?.name || overrides?.email) {
      return {
        ...parsed,
        profile: {
          ...parsed.profile,
          name:
            parsed.profile.name === 'Guest' || parsed.profile.name === 'Student Account'
              ? overrides.name || parsed.profile.name
              : parsed.profile.name,
          email: parsed.profile.email || overrides.email || '',
        },
      };
    }
    return parsed;
  } catch {
    return createEmptyState(overrides);
  }
}

export function FinanceStoreProvider({ children }: { children: React.ReactNode }) {
  const auth = useAppAuth();
  const { supabase } = useSupabase();
  const activeStorageKey = getStorageKey(auth.isSignedIn ? auth.userId : null);
  const [financeSyncStatus, setFinanceSyncStatus] = useState<
    'local' | 'loading' | 'ready' | 'error'
  >(auth.isSignedIn ? 'loading' : 'local');
  const [financeSyncError, setFinanceSyncError] = useState<string | null>(null);
  const [financeSyncRetry, setFinanceSyncRetry] = useState(0);
  const [isGuestImporting, setIsGuestImporting] = useState(false);
  const [guestProgressRevision, setGuestProgressRevision] = useState(0);
  const financeOperationInFlight = useRef(false);
  const activeFinanceMutations = useRef(0);
  const transactionKeysInFlight = useRef(new Set<string>());
  const resetInFlight = useRef(false);
  const activeStorageKeyRef = useRef(activeStorageKey);
  activeStorageKeyRef.current = activeStorageKey;
  const retryFinanceSync = useCallback(() => setFinanceSyncRetry((count) => count + 1), []);
  const withFinanceMutation = useCallback(async <T,>(operation: () => Promise<T>): Promise<T> => {
    if (resetInFlight.current) {
      throw new Error('Finance data is being cleared. Try your change again when it finishes.');
    }
    activeFinanceMutations.current += 1;
    try {
      return await operation();
    } finally {
      activeFinanceMutations.current -= 1;
    }
  }, []);

  const [storeRecord, setStoreRecord] = useState<{
    key: string;
    data: DemoStoreState;
  }>(() => ({
    key: activeStorageKey,
    data: loadStateForKey(activeStorageKey, {
      name: auth.isSignedIn ? auth.displayName : 'Guest',
      email: auth.isSignedIn ? auth.email : '',
    }),
  }));

  const state = storeRecord.data;

  const setState = useCallback(
    (updater: DemoStoreState | ((prev: DemoStoreState) => DemoStoreState)) => {
      setStoreRecord((prev) => ({
        key: prev.key,
        data: prev.key !== activeStorageKeyRef.current
          ? prev.data
          : typeof updater === 'function' ? updater(prev.data) : updater,
      }));
    },
    []
  );
  const setStateForKey = useCallback((
    expectedKey: string,
    updater: DemoStoreState | ((prev: DemoStoreState) => DemoStoreState)
  ) => {
    setStoreRecord((prev) => {
      if (activeStorageKeyRef.current !== expectedKey || prev.key !== expectedKey) return prev;
      return {
        key: expectedKey,
        data: typeof updater === 'function' ? updater(prev.data) : updater,
      };
    });
  }, []);

  // Switch between Guest local storage and Clerk per-user storage when auth changes
  useEffect(() => {
    setStoreRecord({
      key: activeStorageKey,
      data: loadStateForKey(activeStorageKey, {
        name: auth.isSignedIn ? auth.displayName : 'Guest',
        email: auth.isSignedIn ? auth.email : '',
      }),
    });
  }, [activeStorageKey, auth.isSignedIn, auth.displayName, auth.email]);

  useEffect(() => {
    if (!auth.isClerkLoaded) return;
    if (!auth.isSignedIn || !auth.userId) {
      setFinanceSyncStatus('local');
      setFinanceSyncError(null);
      return;
    }

    let cancelled = false;
    setFinanceSyncStatus('loading');
    setFinanceSyncError(null);

    Promise.all([
      loadFinancialData(supabase, auth.userId, state.activeMonth),
      loadRecurringExpenses(supabase, auth.userId),
      loadFinancialGoals(supabase, auth.userId),
    ])
      .then(([remote, recurringExpenses, savingsGoals]) => {
        if (cancelled) return;
        setStoreRecord((previous) =>
          previous.key === activeStorageKey
            ? {
                ...previous,
                data: {
                  ...mergeFinancialData(previous.data, remote),
                  recurringExpenses,
                  savingsGoals,
                },
              }
            : previous
        );
        setFinanceSyncStatus('ready');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setFinanceSyncStatus('error');
        setFinanceSyncError(
          error instanceof Error ? error.message : 'Could not load financial data from Supabase.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeStorageKey,
    auth.isClerkLoaded,
    auth.isSignedIn,
    auth.userId,
    state.activeMonth,
    financeSyncRetry,
    supabase,
  ]);

  useEffect(() => {
    if (storeRecord.key !== activeStorageKey) return;
    try {
      localStorage.setItem(activeStorageKey, JSON.stringify(storeRecord.data));
    } catch {
      // Ignore storage quota errors in restricted environments
    }
  }, [activeStorageKey, storeRecord]);

  useEffect(() => {
    if (!auth.isSignedIn || !auth.userId) return;
    const markerKey = GUEST_IMPORT_KEY_PREFIX + auth.userId;
    try {
      if (localStorage.getItem(markerKey) !== 'true') return;
      const rawGuest = localStorage.getItem(GUEST_STORAGE_KEY);
      if (!rawGuest) return;
      const guest = JSON.parse(rawGuest) as DemoStoreState;
      const migrated: GuestImportProgress = {
        transactionIds: guest.transactions.map((item) => item.id),
        budgetKeys: guest.budgets.map((item) => budgetImportKey(item, state.activeMonth)),
        recurringIds: guest.recurringExpenses.map((item) => item.id),
        recurringIdMap: {},
        transactionIdMap: {},
        savingsGoalIds: guest.savingsGoals.map((item) => item.id),
        profileSnapshot: profileImportSnapshot(guest, state.activeMonth),
      };
      localStorage.setItem(markerKey, JSON.stringify(migrated));
      setGuestProgressRevision((revision) => revision + 1);
    } catch {
      // Leave the legacy completion marker in place if local storage is unavailable.
    }
  }, [auth.isSignedIn, auth.userId, state.activeMonth]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state.preferences.theme);
  }, [state.preferences.theme]);

  const hasGuestDataToImport = useMemo(() => {
    if (!auth.isSignedIn) return false;
    try {
      const rawGuest = localStorage.getItem(GUEST_STORAGE_KEY);
      if (!rawGuest) return false;
      const guest = JSON.parse(rawGuest) as DemoStoreState;
      const progress = readImportProgress(
        auth.userId ? localStorage.getItem(GUEST_IMPORT_KEY_PREFIX + auth.userId) : null
      );
      const hasProfileData = guest.profile.openingBalance > 0 || guest.profile.monthlyAllowanceTarget > 0;
      if (auth.userId && localStorage.getItem(GUEST_IMPORT_KEY_PREFIX + auth.userId) === 'true') return false;
      return guest.transactions.some((item) => !progress.transactionIds.includes(item.id)) ||
        guest.budgets.some((item) => !progress.budgetKeys.includes(budgetImportKey(item, state.activeMonth))) ||
        guest.recurringExpenses.some((item) => !progress.recurringIdMap[item.id]) ||
        guest.savingsGoals.some((item) => !progress.savingsGoalIds.includes(item.id)) ||
        (hasProfileData && progress.profileSnapshot !== profileImportSnapshot(guest, state.activeMonth));
    } catch {
      return false;
    }
  }, [auth.isSignedIn, auth.userId, guestProgressRevision, state]);

  const importGuestData = useCallback(async (): Promise<'imported' | 'skipped'> => {
    const originKey = activeStorageKey;
    if (!auth.isSignedIn) return 'skipped';
    if (!auth.userId || financeSyncStatus !== 'ready') {
      throw new Error(financeSyncStatus === 'error'
        ? 'Supabase account data failed to load. Retry the finance sync before importing.'
        : 'Wait for your Supabase account data to finish loading before importing.');
    }
    if (financeOperationInFlight.current) return 'skipped';
    financeOperationInFlight.current = true;
    setIsGuestImporting(true);
    try {
      const rawGuest = localStorage.getItem(GUEST_STORAGE_KEY);
      if (!rawGuest) return 'skipped';
      const guest = JSON.parse(rawGuest) as DemoStoreState;
      const markerKey = GUEST_IMPORT_KEY_PREFIX + auth.userId;
      const rawProgress = localStorage.getItem(markerKey);
      if (rawProgress === 'true') {
        const migrated = readImportProgress(null);
        migrated.transactionIds = guest.transactions.map((item) => item.id);
        migrated.budgetKeys = guest.budgets.map((item) => budgetImportKey(item, state.activeMonth));
        migrated.recurringIds = guest.recurringExpenses.map((item) => item.id);
        migrated.savingsGoalIds = guest.savingsGoals.map((item) => item.id);
        migrated.profileSnapshot = profileImportSnapshot(guest, state.activeMonth);
        localStorage.setItem(markerKey, JSON.stringify(migrated));
        setGuestProgressRevision((revision) => revision + 1);
        return 'skipped';
      }
      const progress = readImportProgress(rawProgress);
      const saveProgress = () => {
        try { localStorage.setItem(markerKey, JSON.stringify(progress)); } catch { /* Best effort progress marker */ }
      };

      // Import rules first and preserve a local-to-Supabase id map. This keeps
      // imported payment links under the authenticated user's database IDs.
      for (const { id, paymentHistory: _payments, changeHistory: _changes, pendingAmountChange: _pending, ...rule } of guest.recurringExpenses) {
        if (progress.recurringIdMap[id]) continue;
        const importedRule = await createRecurringExpense(supabase, auth.userId, {
          ...rule,
          status: rule.status === 'paused' || rule.status === 'cancelled' ? rule.status : 'active',
          pendingAmountChange: undefined,
        }, id);
        progress.recurringIdMap[id] = importedRule.id;
        if (!progress.recurringIds.includes(id)) progress.recurringIds.push(id);
        saveProgress();
      }
      for (const guestRule of guest.recurringExpenses) {
        const remoteId = progress.recurringIdMap[guestRule.id];
        if (!remoteId) continue;
        await importRecurringExpenseChanges(supabase, auth.userId, remoteId, guestRule.id, guestRule.changeHistory);
      }

      // Transactions are inserted without their local recurring IDs. Payment
      // snapshots below attach the mapped IDs atomically after their rows exist.
      for (const guestTransaction of guest.transactions) {
        const { id, ...rawTransaction } = guestTransaction;
        if (progress.transactionIdMap[id] || progress.transactionIds.includes(id)) continue;
        const transaction = { ...rawTransaction, recurringExpenseId: undefined, recurringDueDate: undefined };
        const imported = await createFinancialTransaction(supabase, auth.userId, transaction, id);
        progress.transactionIdMap[id] = imported.id;
        if (!progress.transactionIds.includes(id)) progress.transactionIds.push(id);
        setStateForKey(originKey, (prev) => prev.transactions.some((item) => item.id === imported.id)
          ? prev
          : { ...prev, transactions: [imported, ...prev.transactions] });
        saveProgress();
      }
      for (const guestRule of guest.recurringExpenses) {
        const remoteRecurringId = progress.recurringIdMap[guestRule.id];
        if (!remoteRecurringId) continue;
        for (const payment of [...guestRule.paymentHistory].sort((left, right) => left.date.localeCompare(right.date))) {
          await importRecurringPaymentHistory(
            supabase,
            remoteRecurringId,
            payment.id,
            payment.transactionId ? progress.transactionIdMap[payment.transactionId] ?? null : null,
            payment.dueDate ?? payment.date,
            payment.date,
            payment.expectedAmount ?? guestRule.expectedAmount,
            payment.amount,
            payment.confirmationDecision ?? 'manual',
          );
        }
      }
      for (const budget of guest.budgets) {
        const budgetKey = budgetImportKey(budget, state.activeMonth);
        if (progress.budgetKeys.includes(budgetKey)) continue;
        const saved = await saveCategoryBudget(supabase, auth.userId, state.activeMonth, budget);
        progress.budgetKeys.push(budgetKey);
        setStateForKey(originKey, (prev) => ({
          ...prev,
          budgets: [...prev.budgets.filter((item) => item.category !== saved.category), saved],
        }));
        try { localStorage.setItem(markerKey, JSON.stringify(progress)); } catch { /* Best effort progress marker */ }
      }
      const importProfile = progress.profileSnapshot !== profileImportSnapshot(guest, state.activeMonth);
      const previouslyImportedRecurringIds = new Set(progress.recurringIds);
      const previouslyImportedGoalIds = new Set(progress.savingsGoalIds);
      for (const guestGoal of guest.savingsGoals) {
        if (progress.savingsGoalIds.includes(guestGoal.id)) continue;
        const { id: _localGoalId, contributions: _localContribs, ...goalInput } = guestGoal;
        await createFinancialGoal(supabase, auth.userId, goalInput);
        progress.savingsGoalIds.push(guestGoal.id);
        saveProgress();
      }
      if (importProfile) {
        if (guest.profile.monthlyAllowanceTarget > 0 || guest.savingsReserve > 0) {
          await saveMonthlyBudgetSettings(supabase, auth.userId, state.activeMonth, {
            ...(guest.profile.monthlyAllowanceTarget > 0 ? { monthlyIncomeTarget: guest.profile.monthlyAllowanceTarget } : {}),
            ...(guest.savingsReserve > 0 ? { savingsReserve: guest.savingsReserve } : {}),
          });
        }
        await saveProfileSettings(supabase, auth.userId, {
          ...(guest.profile.openingBalance > 0 ? { openingBalance: guest.profile.openingBalance } : {}),
          ...(guest.profile.university ? { university: guest.profile.university } : {}),
          ...(guest.profile.semester ? { semester: guest.profile.semester } : {}),
          cycleStartDay: guest.profile.cycleStartDay,
          budgetPeriodMode: guest.preferences.budgetPeriodMode,
          projectedBudgetWarningPct: guest.preferences.projectedBudgetWarningPct,
          projectedBudgetOverspendPct: guest.preferences.projectedBudgetOverspendPct,
        });
      }
      const mergeLocalOnly = (latest: DemoStoreState): DemoStoreState => ({
        ...latest,
        recurringExpenses: [
          ...guest.recurringExpenses.filter((item) =>
            !previouslyImportedRecurringIds.has(item.id) &&
            !latest.recurringExpenses.some((existing) => existing.id === item.id)
          ),
          ...latest.recurringExpenses,
        ],
        savingsGoals: [
          ...guest.savingsGoals.filter((item) =>
            !previouslyImportedGoalIds.has(item.id) &&
            !latest.savingsGoals.some((existing) => existing.id === item.id)
          ),
          ...latest.savingsGoals,
        ],
        profile: importProfile ? {
          ...latest.profile,
          openingBalance: latest.profile.openingBalance > 0
            ? latest.profile.openingBalance
            : guest.profile.openingBalance,
          monthlyAllowanceTarget: guest.profile.monthlyAllowanceTarget > 0
            ? guest.profile.monthlyAllowanceTarget
            : latest.profile.monthlyAllowanceTarget,
        } : latest.profile,
        monthlyBudgetCap: importProfile && guest.profile.monthlyAllowanceTarget > 0
          ? guest.profile.monthlyAllowanceTarget
          : latest.monthlyBudgetCap,
      });
      const [remoteFinancialData, remoteRecurringExpenses, remoteGoals] = await Promise.all([
        loadFinancialData(supabase, auth.userId, state.activeMonth),
        loadRecurringExpenses(supabase, auth.userId),
        loadFinancialGoals(supabase, auth.userId),
      ]);
      const cachedLocal = loadStateForKey(originKey, { name: auth.displayName, email: auth.email });
      const merged = mergeLocalOnly(mergeFinancialData(cachedLocal, remoteFinancialData));
      merged.recurringExpenses = remoteRecurringExpenses;
      merged.savingsGoals = remoteGoals;
      localStorage.setItem(originKey, JSON.stringify(merged));
      setStateForKey(originKey, merged);
      progress.recurringIds = [...new Set([...progress.recurringIds, ...guest.recurringExpenses.map((item) => item.id)])];
      progress.savingsGoalIds = [...new Set([...progress.savingsGoalIds, ...guest.savingsGoals.map((item) => item.id)])];
      progress.profileSnapshot = profileImportSnapshot(guest, state.activeMonth);
      saveProgress();
      setGuestProgressRevision((revision) => revision + 1);
      return 'imported';
    } catch (error) {
      throw new Error(error instanceof Error
        ? `Guest data import failed: ${error.message}`
        : 'Guest data import failed. Check your connection and try again.');
    } finally {
      financeOperationInFlight.current = false;
      setIsGuestImporting(false);
    }
  }, [
    auth.isSignedIn,
    auth.userId,
    auth.displayName,
    auth.email,
    activeStorageKey,
    financeSyncStatus,
    setStateForKey,
    state.activeMonth,
    supabase,
  ]);

  const addTransaction = useCallback((input: Omit<Transaction, 'id'>): Promise<Transaction> => withFinanceMutation(async () => {
    const originKey = activeStorageKey;
    const transactionKey = [originKey, input.type, input.date, input.amount.toFixed(2), normalizeMerchant(input.merchant), input.upiRef?.trim().toLowerCase() ?? ''].join('|');
    if (transactionKeysInFlight.current.has(transactionKey)) {
      throw new Error('This transaction is already being saved. Wait for the first save to finish.');
    }
    transactionKeysInFlight.current.add(transactionKey);
    try {
      const created: Transaction = {
        ...input,
        id: `txn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      };
      let remoteRecurring: RecurringExpense[] | null = null;
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before saving.' : 'Wait for your Supabase account data to finish loading before saving.');
        }
        const persisted = await createFinancialTransaction(supabase, auth.userId, input);
        Object.assign(created, persisted, { supportingDocs: input.supportingDocs });
        try {
          remoteRecurring = await loadRecurringExpenses(supabase, auth.userId);
        } catch (error) {
          // The transaction insert already committed. Preserve that confirmed
          // result and surface a retryable sync notice instead of inviting the
          // user to submit the same payment a second time.
          setFinanceSyncError(error instanceof Error
            ? `Transaction saved, but recurring history could not refresh: ${error.message}`
            : 'Transaction saved, but recurring history could not refresh. Retry finance sync.');
        }
      }
      setStateForKey(originKey, (prev) => {
        let updatedRecurring = remoteRecurring ?? prev.recurringExpenses;
        if (!auth.isSignedIn) {
          const match = matchRecurringExpense(created, prev.recurringExpenses);
          if (match) {
            const expense = match.expense;
            const hasVariance = Math.abs(created.amount - expense.expectedAmount) > 0.01;
            const nextPaymentDate = addRecurringFrequency(match.dueDate, expense.frequency, expense.billingDay, expense.billingMonth);
            const payment = {
              id: `rph_${crypto.randomUUID()}`,
              dueDate: match.dueDate,
              date: created.date,
              amount: created.amount,
              expectedAmount: expense.expectedAmount,
              variance: created.amount - expense.expectedAmount,
              transactionId: created.id,
              status: hasVariance ? 'variance' as const : 'paid' as const,
              confirmationDecision: hasVariance ? 'pending' as const : 'manual' as const,
            };
            updatedRecurring = prev.recurringExpenses.map((item) => item.id !== expense.id ? item : {
              ...item,
              lastPaymentDate: created.date,
              nextPaymentDate,
              status: hasVariance ? 'confirmation_needed' as const : item.status,
              pendingAmountChange: hasVariance ? {
                detectedAmount: created.amount,
                detectedDate: created.date,
                detectedTransactionId: created.id,
                reason: `Your usual payment is ₹${expense.expectedAmount.toLocaleString('en-IN')}, but this payment was ₹${created.amount.toLocaleString('en-IN')}.`,
              } : undefined,
              paymentHistory: [payment, ...item.paymentHistory],
            });
            created.recurringExpenseId = expense.id;
            created.recurringDueDate = match.dueDate;
          }
        }
        return { ...prev, transactions: [created, ...prev.transactions], recurringExpenses: updatedRecurring };
      });
      return created;
    } finally {
      transactionKeysInFlight.current.delete(transactionKey);
    }
  }), [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setFinanceSyncError, setStateForKey, supabase, withFinanceMutation]);

  const updateTransaction = useCallback(
    (id: string, updates: Partial<Omit<Transaction, 'id'>>) => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      const current = storeRecord.data.transactions.find((transaction) => transaction.id === id);
      if (!current) return;
      let remoteRecurring: RecurringExpense[] | null = null;
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before saving.' : 'Wait for your Supabase account data to finish loading before saving.');
        }
        await updateFinancialTransaction(supabase, auth.userId, id, current, updates);
        if (current.recurringExpenseId && ('amount' in updates || 'date' in updates || 'merchant' in updates)) {
          try {
            remoteRecurring = await loadRecurringExpenses(supabase, auth.userId);
          } catch (error) {
            setFinanceSyncError(error instanceof Error
              ? `Transaction saved, but recurring history could not refresh: ${error.message}`
              : 'Transaction saved, but recurring history could not refresh. Retry finance sync.');
          }
        }
      }
      setStateForKey(originKey, (prev) => {
        const nextTransaction = { ...current, ...updates };
        const recurringExpenses = remoteRecurring ?? (!auth.isSignedIn && current.recurringExpenseId
          ? prev.recurringExpenses.map((expense) => {
              const payment = expense.paymentHistory.find((entry) => entry.transactionId === id);
              if (!payment) return expense;
              const amount = nextTransaction.amount;
              const date = nextTransaction.date;
              const variance = amount - (payment.expectedAmount ?? expense.expectedAmount);
              const hasVariance = Math.abs(variance) > 0.01;
              const paymentHistory = expense.paymentHistory
                .map((entry) => entry.transactionId === id
                  ? { ...entry, amount, date, variance, status: hasVariance ? 'variance' as const : 'paid' as const, confirmationDecision: hasVariance ? 'pending' as const : 'manual' as const }
                  : entry)
                .sort((left, right) => right.date.localeCompare(left.date));
              return {
                ...expense,
                lastPaymentDate: paymentHistory[0]?.date ?? expense.lastPaymentDate,
                status: hasVariance ? 'confirmation_needed' as const : expense.status === 'confirmation_needed' ? 'active' as const : expense.status,
                pendingAmountChange: hasVariance ? {
                  detectedAmount: amount,
                  detectedDate: date,
                  detectedTransactionId: id,
                  reason: `Your usual payment is ₹${expense.expectedAmount.toLocaleString('en-IN')}, but this payment was ₹${amount.toLocaleString('en-IN')}.`,
                } : undefined,
                paymentHistory,
              };
            })
          : prev.recurringExpenses);
        return {
          ...prev,
          transactions: prev.transactions.map((t) => t.id === id ? nextTransaction : t),
          recurringExpenses,
        };
      });
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setFinanceSyncError, setStateForKey, storeRecord.data.transactions, supabase, withFinanceMutation]
  );

  const deleteTransaction = useCallback((id: string) => withFinanceMutation(async () => {
    const originKey = activeStorageKey;
    const currentTx = storeRecord.data.transactions.find((t) => t.id === id);
    const affectedRecurring = storeRecord.data.recurringExpenses.some(
      (expense) => expense.id === currentTx?.recurringExpenseId || expense.pendingAmountChange?.detectedTransactionId === id
    );
    let remoteRecurring: RecurringExpense[] | null = null;
    if (auth.isSignedIn) {
      if (!auth.userId || financeSyncStatus !== 'ready') {
        throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before deleting.' : 'Wait for your Supabase account data to finish loading before deleting.');
      }
      await deleteFinancialTransaction(supabase, auth.userId, id);
      if (affectedRecurring) {
        await supabase
          .from('recurring_expenses')
          .update({
            status: 'active',
            pending_amount: null,
            pending_date: null,
            pending_transaction_id: null,
          })
          .eq('user_id', auth.userId)
          .eq('pending_transaction_id', id)
          .eq('status', 'confirmation_needed');
        try {
          remoteRecurring = await loadRecurringExpenses(supabase, auth.userId);
        } catch (error) {
          setFinanceSyncError(error instanceof Error
            ? `Transaction deleted, but recurring history could not refresh: ${error.message}`
            : 'Transaction deleted, but recurring history could not refresh. Retry finance sync.');
        }
      }
    }
    setStateForKey(originKey, (prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => t.id !== id),
      recurringExpenses: remoteRecurring ?? prev.recurringExpenses.map((expense) => {
        const hadPendingForDeleted = expense.pendingAmountChange?.detectedTransactionId === id;
        const removedPendingPayment = expense.paymentHistory.some(
          (payment) => payment.transactionId === id && payment.confirmationDecision === 'pending'
        );
        const remainingPayments = expense.paymentHistory
          .filter((payment) => !(payment.transactionId === id && payment.confirmationDecision === 'pending'))
          .map((payment) => payment.transactionId === id ? { ...payment, transactionId: undefined } : payment);
        return {
          ...expense,
          status: hadPendingForDeleted && expense.status === 'confirmation_needed' ? 'active' : expense.status,
          pendingAmountChange: hadPendingForDeleted ? undefined : expense.pendingAmountChange,
          lastPaymentDate: removedPendingPayment ? (remainingPayments[0]?.date ?? '') : expense.lastPaymentDate,
          paymentHistory: remainingPayments,
        };
      }),
    }));
  }), [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setFinanceSyncError, setStateForKey, storeRecord.data.recurringExpenses, storeRecord.data.transactions, supabase, withFinanceMutation]);

  const attachSupportingDoc = useCallback(
    (transactionId: string, doc: Omit<SupportingDoc, 'id'>, file?: File) => withFinanceMutation(async () => {
      let newDoc: SupportingDoc = {
        ...doc,
        id: `doc_${crypto.randomUUID()}`,
        ...(file ? { label: doc.label || file.name } : {}),
      };
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry before uploading.' : 'Wait for your account data to finish loading before uploading.');
        }
        if (!file) throw new Error('Choose a file to upload with a signed-in account.');
        const ownedTransaction = await supabase.from('transactions').select('transaction_id')
          .eq('transaction_id', transactionId).eq('user_id', auth.userId).maybeSingle();
        if (ownedTransaction.error) throw ownedTransaction.error;
        if (!ownedTransaction.data) throw new Error('The transaction for this document does not belong to the authenticated account.');
        newDoc = await uploadTransactionDocument(supabase, auth.userId, transactionId, doc, file);
      } else if (!storeRecord.data.transactions.some((item) => item.id === transactionId)) {
        throw new Error('The transaction for this document no longer exists.');
      }
      setStateForKey(activeStorageKey, (prev) => ({
        ...prev,
        transactions: prev.transactions.map((item) => item.id === transactionId
          ? { ...item, supportingDocs: [...(item.supportingDocs ?? []), newDoc] }
          : item),
      }));
      return newDoc;
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, storeRecord.data.transactions, supabase, withFinanceMutation]
  );

  const upsertBudget = useCallback(
    (budget: Omit<Budget, 'id'> & { id?: string }) => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before saving.' : 'Wait for your Supabase account data to finish loading before saving.');
        }
        const saved = await saveCategoryBudget(supabase, auth.userId, state.activeMonth, budget);
        setStateForKey(originKey, (prev) => ({
          ...prev,
          budgets: [
            ...prev.budgets.filter((item) => item.category !== saved.category),
            saved,
          ],
        }));
        return;
      }
      setState((prev) => {
        if (budget.id) {
          return {
            ...prev,
            budgets: prev.budgets.map((b) =>
              b.id === budget.id ? { ...b, ...budget } : b
            ),
          };
        }
        const existingByCategory = prev.budgets.find(
          (b) => b.category === budget.category
        );
        if (existingByCategory) {
          return {
            ...prev,
            budgets: prev.budgets.map((b) =>
              b.id === existingByCategory.id ? { ...b, ...budget } : b
            ),
          };
        }
        const created: Budget = {
          id: `bgt_${Date.now()}`,
          category: budget.category,
          limit: budget.limit,
          alertThresholdPct: budget.alertThresholdPct,
        };
        return {
          ...prev,
          budgets: [...prev.budgets, created],
        };
      });
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setState, setStateForKey, state.activeMonth, supabase, withFinanceMutation]
  );

  const deleteBudget = useCallback((id: string) => withFinanceMutation(async () => {
    const originKey = activeStorageKey;
    if (auth.isSignedIn) {
      if (!auth.userId || financeSyncStatus !== 'ready') {
        throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before deleting.' : 'Wait for your Supabase account data to finish loading before deleting.');
      }
      await removeCategoryBudget(supabase, auth.userId, id);
    }
    setStateForKey(originKey, (prev) => ({
      ...prev,
      budgets: prev.budgets.filter((b) => b.id !== id),
    }));
  }), [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, supabase, withFinanceMutation]);

  const confirmRecurringAmountChange = useCallback(
    (recurringId: string, decision: 'confirm_new' | 'keep_existing') => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      const current = storeRecord.data.recurringExpenses.find((expense) => expense.id === recurringId);
      if (!current?.pendingAmountChange) return;
      const detected = current.pendingAmountChange.detectedAmount;
      const nextExpected = decision === 'confirm_new' ? detected : current.expectedAmount;
      const todayIso = getLocalIsoDate();
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') throw new Error('Wait for Supabase sync before resolving this payment.');
        const payment = current.paymentHistory.find((entry) => entry.transactionId === current.pendingAmountChange?.detectedTransactionId);
        if (!payment) throw new Error('The recurring payment record could not be found. Retry the finance sync.');
        await confirmRecurringPaymentChange(supabase, auth.userId, payment.id, decision === 'confirm_new' ? 'confirmed_new' : 'kept_existing');
        const recurringExpenses = await loadRecurringExpenses(supabase, auth.userId);
        setStateForKey(originKey, (prev) => ({ ...prev, recurringExpenses }));
        return;
      }
      setStateForKey(originKey, (prev) => ({
        ...prev,
        recurringExpenses: prev.recurringExpenses.map((rec) => {
          if (rec.id !== recurringId || !rec.pendingAmountChange) return rec;
          return {
            ...rec,
            expectedAmount: nextExpected,
            status: rec.status === 'paused' || rec.status === 'cancelled' ? rec.status : 'active',
            pendingAmountChange: undefined,
            paymentHistory: rec.paymentHistory.map((payment) => payment.transactionId === rec.pendingAmountChange?.detectedTransactionId
              ? { ...payment, confirmationDecision: decision === 'confirm_new' ? 'confirmed_new' : 'kept_existing' }
              : payment),
            changeHistory: [
              {
                id: `rch_${crypto.randomUUID()}`,
                date: todayIso,
                previousAmount: rec.expectedAmount,
                newAmount: nextExpected,
                decision: decision === 'confirm_new' ? 'confirmed_new' : 'kept_existing',
                note: decision === 'confirm_new'
                  ? `Updated future expected amount from ₹${rec.expectedAmount} to ₹${detected}; historical transactions preserved.`
                  : `Kept ₹${rec.expectedAmount} recurring baseline; recorded ₹${detected} as a one-time variance.`,
              },
              ...rec.changeHistory,
            ],
          };
        }),
      }));
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, storeRecord.data.recurringExpenses, supabase, withFinanceMutation]
  );

  const addRecurringExpense = useCallback(
    (item: Omit<RecurringExpense, 'id' | 'paymentHistory' | 'changeHistory'>) => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      const todayIso = getLocalIsoDate();
      let created: RecurringExpense;
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') throw new Error('Wait for Supabase sync before adding a recurring expense.');
        created = await createRecurringExpense(supabase, auth.userId, item);
      } else {
        created = {
          ...item,
          id: `rec_${crypto.randomUUID()}`,
          paymentHistory: [],
          changeHistory: [{
            id: `rch_${crypto.randomUUID()}`, date: todayIso,
            previousAmount: item.expectedAmount, newAmount: item.expectedAmount,
            decision: 'initial', note: 'Created recurring schedule',
          }],
        };
      }
      setStateForKey(originKey, (prev) => ({ ...prev, recurringExpenses: [created, ...prev.recurringExpenses] }));
      return created;
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, supabase, withFinanceMutation]
  );

  const updateRecurringExpense = useCallback(
    (id: string, updates: Partial<Omit<RecurringExpense, 'id'>>) => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      const current = storeRecord.data.recurringExpenses.find((expense) => expense.id === id);
      if (!current) return;
      let updated: RecurringExpense = { ...current, ...updates };
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') throw new Error('Wait for Supabase sync before updating this recurring expense.');
        updated = await updateRecurringExpenseService(supabase, auth.userId, id, current, updates);
      } else if ('expectedAmount' in updates && updates.expectedAmount !== undefined && updates.expectedAmount !== current.expectedAmount) {
        updated = { ...updated, changeHistory: [{
          id: `rch_${crypto.randomUUID()}`, date: getLocalIsoDate(), previousAmount: current.expectedAmount,
          newAmount: updates.expectedAmount, decision: 'confirmed_new', note: 'Future expected amount updated; historical payments remain unchanged.',
        }, ...current.changeHistory] };
      }
      setStateForKey(originKey, (prev) => ({
        ...prev,
        recurringExpenses: prev.recurringExpenses.map((expense) => expense.id === id ? updated : expense),
      }));
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, storeRecord.data.recurringExpenses, supabase, withFinanceMutation]
  );

  const deleteRecurringExpense = useCallback((id: string) => withFinanceMutation(async () => {
    const originKey = activeStorageKey;
    const current = storeRecord.data.recurringExpenses.find((expense) => expense.id === id);
    if (!current) return;
    if (auth.isSignedIn) {
      if (!auth.userId || financeSyncStatus !== 'ready') throw new Error('Wait for Supabase sync before cancelling this recurring expense.');
      await softDeleteRecurringExpense(supabase, auth.userId, id);
    }
    setStateForKey(originKey, (prev) => ({
      ...prev,
      recurringExpenses: prev.recurringExpenses.map((expense) => expense.id === id
        ? { ...expense, status: 'cancelled' }
        : expense),
    }));
  }), [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, storeRecord.data.recurringExpenses, supabase, withFinanceMutation]);

  const confirmRecurringUnpaid = useCallback((id: string) => withFinanceMutation(async () => {
    const originKey = activeStorageKey;
    const current = storeRecord.data.recurringExpenses.find((expense) => expense.id === id);
    if (!current) return;
    if (auth.isSignedIn) {
      if (!auth.userId || financeSyncStatus !== 'ready') throw new Error('Wait for Supabase sync before updating this due status.');
      await confirmRecurringUnpaidService(supabase, auth.userId, current);
    }
    setStateForKey(originKey, (prev) => ({
      ...prev,
      recurringExpenses: prev.recurringExpenses.map((expense) => expense.id === id
        ? { ...expense, overdueConfirmedThrough: expense.nextPaymentDate }
        : expense),
    }));
  }), [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, storeRecord.data.recurringExpenses, supabase, withFinanceMutation]);

  const addSavingsGoal = useCallback(
    (goal: Omit<SavingsGoal, 'id' | 'contributions'>) => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      const todayIso = getLocalIsoDate();
      let created: SavingsGoal;
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry before saving.' : 'Wait for Supabase sync before creating a savings goal.');
        }
        created = await createFinancialGoal(supabase, auth.userId, goal);
      } else {
        created = {
          ...goal,
          id: `goal_${Date.now()}`,
          contributions:
            goal.currentAmount > 0
              ? [
                  {
                    id: `gc_${Date.now()}`,
                    amount: goal.currentAmount,
                    date: todayIso,
                    note: 'Initial deposit',
                  },
                ]
              : [],
        };
      }
      setStateForKey(originKey, (prev) => ({
        ...prev,
        savingsGoals: [created, ...prev.savingsGoals],
      }));
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, supabase, withFinanceMutation]
  );

  const updateSavingsGoal = useCallback(
    (id: string, updates: Partial<Omit<SavingsGoal, 'id'>>) => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      const current = storeRecord.data.savingsGoals.find((goal) => goal.id === id);
      if (!current) return;
      let updated: SavingsGoal = { ...current, ...updates };
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry before saving.' : 'Wait for Supabase sync before updating a savings goal.');
        }
        updated = await updateFinancialGoal(supabase, auth.userId, id, current, updates);
      }
      setStateForKey(originKey, (prev) => ({
        ...prev,
        savingsGoals: prev.savingsGoals.map((g) => g.id === id ? updated : g),
      }));
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, storeRecord.data.savingsGoals, supabase, withFinanceMutation]
  );

  const deleteSavingsGoal = useCallback(
    (id: string) => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry before deleting.' : 'Wait for Supabase sync before deleting a savings goal.');
        }
        await deleteFinancialGoal(supabase, auth.userId, id);
      }
      setStateForKey(originKey, (prev) => ({
        ...prev,
        savingsGoals: prev.savingsGoals.filter((g) => g.id !== id),
      }));
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, supabase, withFinanceMutation]
  );

  const contributeToGoal = useCallback(
    (goalId: string, amount: number, note?: string) => withFinanceMutation(async () => {
      const originKey = activeStorageKey;
      const goal = storeRecord.data.savingsGoals.find((g) => g.id === goalId);
      if (!goal) return;
      const todayIso = getLocalIsoDate();
      let contribution: SavingsGoal['contributions'][number] = {
        id: `gc_${Date.now()}`,
        amount,
        date: todayIso,
        note: note || 'Goal contribution',
      };
      let nextCurrentAmount = goal.currentAmount + amount;
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry before saving.' : 'Wait for Supabase sync before adding a goal contribution.');
        }
        const saved = await addGoalContribution(supabase, auth.userId, goal, amount, note);
        contribution = saved.contribution;
        nextCurrentAmount = saved.nextCurrentAmount;
      }
      setStateForKey(originKey, (prev) => ({
        ...prev,
        savingsGoals: prev.savingsGoals.map((g) => g.id !== goalId ? g : {
          ...g,
          currentAmount: nextCurrentAmount,
          contributions: [contribution, ...g.contributions],
        }),
      }));
    }),
    [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, storeRecord.data.savingsGoals, supabase, withFinanceMutation]
  );

  const updateProfile = useCallback((updates: Partial<StudentProfile>) => withFinanceMutation(async () => {
    const originKey = activeStorageKey;
    if (auth.isSignedIn) {
      if (!auth.userId || financeSyncStatus !== 'ready') {
        throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before saving.' : 'Wait for your Supabase account data to finish loading before saving.');
      }
      if (
        updates.monthlyAllowanceTarget !== undefined &&
        updates.monthlyAllowanceTarget !== state.profile.monthlyAllowanceTarget
      ) {
        await saveMonthlyBudgetSettings(supabase, auth.userId, state.activeMonth, {
          monthlyIncomeTarget: updates.monthlyAllowanceTarget,
        });
      }
      await saveProfileSettings(supabase, auth.userId, updates);
    }
    setStateForKey(originKey, (prev) => ({
      ...prev,
      profile: { ...prev.profile, ...updates },
      monthlyBudgetCap:
        updates.monthlyAllowanceTarget ?? prev.monthlyBudgetCap,
    }));
  }), [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, state.activeMonth, state.profile.monthlyAllowanceTarget, supabase, withFinanceMutation]);

  const updatePreferences = useCallback((updates: Partial<UserPreferences>) => withFinanceMutation(async () => {
    const originKey = activeStorageKey;
    if (auth.isSignedIn) {
      if (!auth.userId || financeSyncStatus !== 'ready') {
        throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before saving.' : 'Wait for your Supabase account data to finish loading before saving.');
      }
      if (
        'budgetPeriodMode' in updates ||
        'projectedBudgetWarningPct' in updates ||
        'projectedBudgetOverspendPct' in updates ||
        'theme' in updates
      ) {
        await saveProfileSettings(supabase, auth.userId, updates);
      }
    }
    setStateForKey(originKey, (prev) => ({
      ...prev,
      preferences: { ...prev.preferences, ...updates },
    }));
  }), [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, supabase, withFinanceMutation]);

  const updateSavingsReserve = useCallback((amount: number) => withFinanceMutation(async () => {
    const originKey = activeStorageKey;
    const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100) / 100) : 0;
    if (auth.isSignedIn) {
      if (!auth.userId || financeSyncStatus !== 'ready') {
        throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before saving.' : 'Wait for your Supabase account data to finish loading before saving.');
      }
      await saveMonthlyBudgetSettings(supabase, auth.userId, state.activeMonth, {
        savingsReserve: safeAmount,
      });
    }
    setStateForKey(originKey, (prev) => ({ ...prev, savingsReserve: safeAmount }));
  }), [activeStorageKey, auth.isSignedIn, auth.userId, financeSyncStatus, setStateForKey, state.activeMonth, supabase, withFinanceMutation]);

  const resetDemoData = useCallback(async () => {
    const originKey = activeStorageKey;
    if (financeOperationInFlight.current || resetInFlight.current || activeFinanceMutations.current > 0) {
      throw new Error('Another finance operation is in progress. Try clearing data again when it finishes.');
    }
    financeOperationInFlight.current = true;
    resetInFlight.current = true;
    try {
      let storageCleanupWarning: string | null = null;
      if (auth.isSignedIn) {
        if (!auth.userId || financeSyncStatus !== 'ready') {
          throw new Error(financeSyncStatus === 'error' ? 'Supabase finance sync failed. Retry the sync before clearing data.' : 'Wait for your Supabase account data to finish loading before clearing data.');
        }
        try {
          await clearUserFinancialData(supabase, auth.userId);
        } catch (error) {
          if (!(error instanceof LedgerStorageCleanupPendingError)) throw error;
          storageCleanupWarning = error.message;
        }
      }
      if (activeStorageKeyRef.current !== originKey) return;
      const previous = loadStateForKey(originKey, {
        name: auth.isSignedIn ? auth.displayName : 'Guest',
        email: auth.isSignedIn ? auth.email : '',
      });
      const fresh = createEmptyState({
        name: auth.isSignedIn ? auth.displayName : 'Guest',
        email: auth.isSignedIn ? auth.email : '',
      });
      fresh.activeMonth = previous.activeMonth;
      fresh.profile = {
        ...previous.profile,
        openingBalance: 0,
        monthlyAllowanceTarget: 0,
      };
      fresh.preferences = previous.preferences;
      fresh.savingsReserve = 0;
      setStoreRecord({ key: originKey, data: fresh });
      let cacheCleared = false;
      try {
        localStorage.removeItem(originKey);
        cacheCleared = localStorage.getItem(originKey) === null;
        localStorage.setItem(originKey, JSON.stringify(fresh));
      } catch {
        // Check below so the UI does not report a fully cleared cache when
        // browser storage rejected the operation.
      }
      if (!cacheCleared) {
        const cacheError = auth.isSignedIn
          ? 'Supabase ledger data was cleared, but this browser could not clear its cached copy. Clear this site’s storage before using the account again.'
          : 'Ledger data could not be cleared from this browser. Clear this site’s storage before continuing.';
        throw new Error(storageCleanupWarning ? `${cacheError} ${storageCleanupWarning}` : cacheError);
      }
      if (storageCleanupWarning) throw new Error(storageCleanupWarning);
    } finally {
      resetInFlight.current = false;
      financeOperationInFlight.current = false;
    }
  }, [
    activeStorageKey,
    auth.isSignedIn,
    auth.userId,
    auth.displayName,
    auth.email,
    financeSyncStatus,
    supabase,
  ]);

  const todayIso = getLocalIsoDate();
  const dashboardMetrics = useMemo(
    () => computeDashboardMetrics(state, todayIso),
    [state, todayIso]
  );
  const analytics = useMemo(() => computeAnalyticsData(state), [state]);
  const advisorReport = useMemo(
    () => computeAdvisorReport(state, todayIso),
    [state, todayIso]
  );

  const value = useMemo<FinanceStoreContextValue>(
    () => ({
      state,
      financeSyncStatus,
      financeSyncError,
      retryFinanceSync,
      dashboardMetrics,
      analytics,
      advisorReport,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      attachSupportingDoc,
      upsertBudget,
      deleteBudget,
      confirmRecurringAmountChange,
      addRecurringExpense,
      updateRecurringExpense,
      deleteRecurringExpense,
      confirmRecurringUnpaid,
      addSavingsGoal,
      updateSavingsGoal,
      deleteSavingsGoal,
      contributeToGoal,
      updateProfile,
      updateSavingsReserve,
      updatePreferences,
      hasGuestDataToImport,
      isGuestImporting,
      importGuestData,
      resetDemoData,
    }),
    [
      state,
      financeSyncStatus,
      financeSyncError,
      retryFinanceSync,
      dashboardMetrics,
      analytics,
      advisorReport,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      attachSupportingDoc,
      upsertBudget,
      deleteBudget,
      confirmRecurringAmountChange,
      addRecurringExpense,
      updateRecurringExpense,
      deleteRecurringExpense,
      confirmRecurringUnpaid,
      addSavingsGoal,
      updateSavingsGoal,
      deleteSavingsGoal,
      contributeToGoal,
      updateProfile,
      updateSavingsReserve,
      updatePreferences,
      hasGuestDataToImport,
      isGuestImporting,
      importGuestData,
      resetDemoData,
    ]
  );

  return (
    <FinanceStoreContext.Provider value={value}>
      {children}
    </FinanceStoreContext.Provider>
  );
}
