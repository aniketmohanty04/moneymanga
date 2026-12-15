import { createContext, useContext } from 'react';
import type { AnalyticsSummary, DashboardMetrics } from '../domain/financeEngine';
import type { AdvisorReport } from '../domain/advisorEngine';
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

export interface FinanceStoreContextValue {
  state: DemoStoreState;
  financeSyncStatus: 'local' | 'loading' | 'ready' | 'error';
  financeSyncError: string | null;
  retryFinanceSync: () => void;
  dashboardMetrics: DashboardMetrics;
  analytics: AnalyticsSummary;
  advisorReport: AdvisorReport;
  addTransaction: (input: Omit<Transaction, 'id'>) => Promise<Transaction>;
  updateTransaction: (id: string, updates: Partial<Omit<Transaction, 'id'>>) => Promise<void>;
  deleteTransaction: (id: string) => Promise<void>;
  attachSupportingDoc: (transactionId: string, doc: Omit<SupportingDoc, 'id'>, file?: File) => Promise<SupportingDoc>;
  upsertBudget: (budget: Omit<Budget, 'id'> & { id?: string }) => Promise<void>;
  deleteBudget: (id: string) => Promise<void>;
  confirmRecurringAmountChange: (
    recurringId: string,
    decision: 'confirm_new' | 'keep_existing'
  ) => Promise<void>;
  addRecurringExpense: (
    item: Omit<RecurringExpense, 'id' | 'paymentHistory' | 'changeHistory'>
  ) => Promise<RecurringExpense>;
  updateRecurringExpense: (
    id: string,
    updates: Partial<Omit<RecurringExpense, 'id'>>
  ) => Promise<void>;
  deleteRecurringExpense: (id: string) => Promise<void>;
  confirmRecurringUnpaid: (id: string) => Promise<void>;
  addSavingsGoal: (goal: Omit<SavingsGoal, 'id' | 'contributions'>) => Promise<void>;
  updateSavingsGoal: (id: string, updates: Partial<Omit<SavingsGoal, 'id'>>) => Promise<void>;
  deleteSavingsGoal: (id: string) => Promise<void>;
  contributeToGoal: (goalId: string, amount: number, note?: string) => Promise<void>;
  updateProfile: (updates: Partial<StudentProfile>) => Promise<void>;
  updateSavingsReserve: (amount: number) => Promise<void>;
  updatePreferences: (updates: Partial<UserPreferences>) => Promise<void>;
  hasGuestDataToImport: boolean;
  isGuestImporting: boolean;
  importGuestData: () => Promise<'imported' | 'skipped'>;
  resetDemoData: () => Promise<void>;
}

export const FinanceStoreContext =
  createContext<FinanceStoreContextValue | null>(null);

export function useFinanceStore(): FinanceStoreContextValue {
  const ctx = useContext(FinanceStoreContext);
  if (!ctx) {
    throw new Error('useFinanceStore must be used inside FinanceStoreProvider');
  }
  return ctx;
}
