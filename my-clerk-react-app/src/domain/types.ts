export type TransactionType = 'income' | 'expense';
export type ExpenseNature = 'fixed' | 'variable';

export type ExpenseCategory =
  | 'Food'
  | 'Fuel'
  | 'Laundry'
  | 'Rent'
  | 'Entertainment'
  | 'Shopping'
  | 'Education'
  | 'Miscellaneous';

export type IncomeCategory =
  | 'Allowance'
  | 'Salary'
  | 'Friend'
  | 'Scholarship'
  | 'Freelance'
  | 'Refund'
  | 'Miscellaneous';

export type Category = ExpenseCategory | IncomeCategory;

export type PaymentMethod =
  | 'UPI - PhonePe'
  | 'UPI - GPay'
  | 'UPI - Paytm'
  | 'Debit Card'
  | 'Bank Transfer'
  | 'Cash';

export type TransactionSource = 'manual' | 'scanner' | 'recurring';

export interface SupportingDoc {
  id: string;
  label: string;
  sourceType: 'phonepe' | 'gpay' | 'upi' | 'receipt';
  attachedAt: string;
  referenceId?: string;
  items?: Array<{ name: string; qty: number; price: number }>;
  filePath?: string;
  documentType?: 'upi_screenshot' | 'bill_receipt';
}

export interface Transaction {
  id: string;
  type: TransactionType;
  /** Marks a database SAVINGS row; it moves cash but is not a consumption expense. */
  isSavingsContribution?: boolean;
  expenseNature?: ExpenseNature;
  merchant: string;
  amount: number;
  date: string; // YYYY-MM-DD
  category: Category;
  paymentMethod: PaymentMethod;
  source: TransactionSource;
  notes?: string;
  recurringExpenseId?: string;
  recurringDueDate?: string;
  submissionId?: string;
  upiRef?: string;
  supportingDocs?: SupportingDoc[];
}

export interface Budget {
  id: string;
  category: ExpenseCategory;
  limit: number;
  alertThresholdPct: number; // e.g., 80
}

export interface BudgetHistoryEntry {
  month: string; // YYYY-MM
  label: string;
  plannedTotal: number;
  actualTotal: number;
}

export type RecurringFrequency = 'weekly' | 'monthly' | 'yearly';
export type RecurringStatus = 'active' | 'confirmation_needed' | 'paused' | 'cancelled';
export type RecurringDueStatus = 'upcoming' | 'due_today' | 'overdue' | 'paid' | 'paused' | 'cancelled' | 'confirmation_needed' | 'awaiting_confirmation';

export interface RecurringChangeRecord {
  id: string;
  date: string;
  previousAmount: number;
  newAmount: number;
  decision: 'confirmed_new' | 'kept_existing' | 'initial';
  note: string;
}

export interface RecurringPaymentRecord {
  id: string;
  dueDate?: string;
  date: string;
  amount: number;
  expectedAmount?: number;
  variance?: number;
  transactionId?: string;
  status: 'paid' | 'variance';
  confirmationDecision?: 'pending' | 'confirmed_new' | 'kept_existing' | 'manual';
}

export interface RecurringExpense {
  id: string;
  merchant: string;
  expectedAmount: number;
  frequency: RecurringFrequency;
  category: Category;
  paymentMethod: PaymentMethod;
  lastPaymentDate: string;
  nextPaymentDate: string;
  billingDay?: number;
  billingMonth?: number;
  overdueConfirmedThrough?: string;
  status: RecurringStatus;
  pendingAmountChange?: {
    detectedAmount: number;
    detectedDate: string;
    detectedTransactionId: string;
    reason: string;
  };
  paymentHistory: RecurringPaymentRecord[];
  changeHistory: RecurringChangeRecord[];
}

export interface SavingsContribution {
  id: string;
  amount: number;
  date: string;
  note?: string;
}

export interface SavingsGoal {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  targetDate: string;
  categoryTag: string;
  contributions: SavingsContribution[];
}

export type ScanState =
  | 'idle'
  | 'uploaded'
  | 'processing'
  | 'possible_duplicate'
  | 'awaiting_confirmation'
  | 'completed'
  | 'failed';

export interface ScannerReceiptItem {
  name: string;
  qty: number;
  price: number;
}

export interface ScannerPreset {
  id: string;
  label: string;
  kind: 'phonepe' | 'gpay' | 'upi' | 'bill_receipt' | 'grocery_receipt' | 'hostel_receipt';
  kindLabel: string;
  shouldFail?: boolean;
  failureReason?: string;
  extracted: {
    merchant: string;
    amount: number;
    date: string;
    paymentMethod: PaymentMethod;
    category: Category;
    expenseNature: ExpenseNature;
    upiRef: string;
    notes: string;
    items?: ScannerReceiptItem[];
  };
}

export interface StudentProfile {
  name: string;
  email: string;
  university: string;
  semester: string;
  monthlyAllowanceTarget: number;
  cycleStartDay: number;
  openingBalance: number;
}

export interface UserPreferences {
  theme: 'light' | 'dark';
  compactDensity: boolean;
  budgetThresholdAlerts: boolean;
  recurringReminders: boolean;
  weeklyDigest: boolean;
  currencyCode: 'INR';
  projectedBudgetWarningPct?: number;
  budgetPeriodMode?: 'calendar' | 'custom';
  projectedBudgetOverspendPct?: number;
}

export interface DemoStoreState {
  version: number;
  activeMonth: string; // e.g., '2026-12'
  monthlyBudgetCap: number;
  savingsReserve: number;
  transactions: Transaction[];
  budgets: Budget[];
  budgetHistory: BudgetHistoryEntry[];
  recurringExpenses: RecurringExpense[];
  savingsGoals: SavingsGoal[];
  profile: StudentProfile;
  preferences: UserPreferences;
}
