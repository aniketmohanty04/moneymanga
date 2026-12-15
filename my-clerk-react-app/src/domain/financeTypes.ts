import type { Transaction } from './types';

export type BudgetPeriodMode = 'calendar' | 'custom';

export type BudgetCondition =
  | 'insufficient_income_to_cover_fixed'
  | 'savings_reserve_exceeds_post_fixed_income'
  | 'variable_expenses_exceed_remaining_spendable'
  | 'projected_spending_exceeds_budget'
  | 'healthy';

export interface BudgetPeriod {
  monthKey: string;
  startDate: string;
  endDate: string;
  daysInPeriod: number;
  label: string;
  mode: BudgetPeriodMode;
  cycleStartDay: number;
}

export type ProjectedBudgetStatus = 'healthy' | 'warning' | 'overspending';

export interface FinancialCalculationSummary {
  period: BudgetPeriod;
  transactions: Transaction[];
  totalIncome: number;
  fixedExpenses: number;
  variableExpenses: number;
  savingsReserve: number;
  spendableBudget: number;
  remainingBudget: number;
  elapsedDays: number;
  daysRemaining: number;
  dailySafeToSpend: number;
  budgetUtilizationPct: number | null;
  projectedVariableExpenses: number;
  projectedUtilizationPct: number | null;
  projectedBudgetStatus: ProjectedBudgetStatus;
  budgetCondition: BudgetCondition;
  hasVariableSpendingHistory: boolean;
}

export interface BudgetStatusThresholds {
  warningPct: number;
  overspendPct: number;
}
