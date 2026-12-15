import { useState, type FormEvent } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  PauseCircle,
  PencilLine,
  PlayCircle,
  Plus,
  ShieldCheck,
  Trash2,
  CircleDollarSign,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { EmptyState } from '../components/shared/EmptyState';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { CATEGORIES, CATEGORY_DOT_COLORS } from '../domain/financeEngine';
import { formatFullDate, formatINR, formatShortDate } from '../domain/formatters';
import type { RecurringExpense } from '../domain/types';
import { getBudgetPeriod } from '../domain/financeCalculations.ts';
import { getLocalIsoDate } from '../domain/financeCalculations';
import { getRecurringDueStatus, getRecurringForecast } from '../domain/recurringCalculations.ts';
import { getErrorMessage } from '../services/errorMessage.ts';
import { useFinanceStore } from '../store/useFinanceStore';

const recurringSchema = z.object({
  merchant: z.string().trim().min(2, 'Enter merchant name'),
  expectedAmount: z.number({ message: 'Enter a valid amount' }).positive('Enter expected ₹ amount'),
  frequency: z.enum(['weekly', 'monthly', 'yearly']),
  category: z.enum([
    'Food',
    'Fuel',
    'Laundry',
    'Rent',
    'Entertainment',
    'Shopping',
    'Education',
    'Miscellaneous',
  ]),
  paymentMethod: z.enum([
    'UPI - PhonePe',
    'UPI - GPay',
    'UPI - Paytm',
    'Debit Card',
    'Bank Transfer',
    'Cash',
  ]),
  nextPaymentDate: z.string().min(10),
});

type RecurringFormValues = z.infer<typeof recurringSchema>;

export function RecurringPage() {
  const {
    state,
    confirmRecurringAmountChange,
    addRecurringExpense,
    updateRecurringExpense,
    deleteRecurringExpense,
    confirmRecurringUnpaid,
    addTransaction,
  } = useFinanceStore();

  const [expandedId, setExpandedId] = useState<string | null>('rec_hostel');
  const [showCancelledArchive, setShowCancelledArchive] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RecurringExpense | null>(null);
  const [editingTarget, setEditingTarget] = useState<RecurringExpense | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<RecurringExpense | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(getLocalIsoDate());
  const [paymentSubmissionId, setPaymentSubmissionId] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<RecurringFormValues>({
    resolver: zodResolver(recurringSchema),
    defaultValues: {
      merchant: '',
      expectedAmount: 500,
      frequency: 'monthly',
      category: 'Miscellaneous',
      paymentMethod: 'UPI - PhonePe',
      nextPaymentDate: getLocalIsoDate(),
    },
  });

  const pendingConfirmations = state.recurringExpenses.filter(
    (r) => Boolean(r.pendingAmountChange)
  );
  const visibleRecurring = state.recurringExpenses.filter((r) => r.status !== 'cancelled');
  const cancelledWithHistory = state.recurringExpenses.filter(
    (r) => r.status === 'cancelled' && r.paymentHistory.length > 0
  );

  const period = getBudgetPeriod(
    state.activeMonth,
    state.profile.cycleStartDay,
    state.preferences.budgetPeriodMode ?? (state.profile.cycleStartDay > 1 ? 'custom' : 'calendar'),
  );
  const forecast = getRecurringForecast(state.recurringExpenses, period.startDate, period.endDate);
  const upcomingPayments = forecast.filter((payment) => payment.dueDate >= getLocalIsoDate());
  const upcomingTotal = upcomingPayments.reduce((sum, payment) => sum + payment.amount, 0);

  const monthlyEquivalentTotal = state.recurringExpenses
    .filter((r) => r.status !== 'paused' && r.status !== 'cancelled')
    .reduce((sum, r) => {
      if (r.frequency === 'monthly') return sum + r.expectedAmount;
      if (r.frequency === 'weekly') return sum + r.expectedAmount * 52 / 12;
      return sum + r.expectedAmount / 12;
    }, 0);

  const handleConfirmChange = async (
    item: RecurringExpense,
    decision: 'confirm_new' | 'keep_existing'
  ) => {
    try {
      await confirmRecurringAmountChange(item.id, decision);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not save the recurring amount decision.'));
      return;
    }
    if (decision === 'confirm_new') {
      toast.success(
        `${item.merchant} future expectation updated to ${formatINR(item.pendingAmountChange?.detectedAmount ?? item.expectedAmount)} (no duplicate transaction created)`
      );
    } else {
      toast.info(
        `Kept ${item.merchant} baseline at ${formatINR(item.expectedAmount)}; actual payment preserved once.`
      );
    }
  };

  const onSubmitNew = async (values: RecurringFormValues) => {
    setSaving(true);
    try {
      const fields = {
        merchant: values.merchant,
        expectedAmount: Math.round(values.expectedAmount * 100) / 100,
        frequency: values.frequency,
        category: values.category,
        paymentMethod: values.paymentMethod,
        lastPaymentDate: editingTarget?.lastPaymentDate ?? '',
        nextPaymentDate: values.nextPaymentDate,
        billingDay: Number(values.nextPaymentDate.slice(8, 10)),
        billingMonth: Number(values.nextPaymentDate.slice(5, 7)),
        status: editingTarget?.status ?? 'active' as const,
      };
      if (editingTarget) {
        await updateRecurringExpense(editingTarget.id, fields);
        toast.success(`Updated ${values.merchant}`);
      } else {
        await addRecurringExpense(fields);
        toast.success(`Added recurring rule for ${values.merchant}`);
      }
      reset();
      setEditingTarget(null);
      setAddOpen(false);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not save recurring expense.'));
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (item: RecurringExpense) => {
    setEditingTarget(item);
    reset({
      merchant: item.merchant,
      expectedAmount: item.expectedAmount,
      frequency: item.frequency,
      category: item.category as RecurringFormValues['category'],
      paymentMethod: item.paymentMethod,
      nextPaymentDate: item.nextPaymentDate,
    });
    setAddOpen(true);
  };

  const confirmPayment = async (event: FormEvent) => {
    event.preventDefault();
    if (!paymentTarget) return;
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error('Enter the actual payment amount.');
      return;
    }
    setSaving(true);
    try {
      const transaction = await addTransaction({
        type: 'expense',
        expenseNature: 'fixed',
        merchant: paymentTarget.merchant,
        amount: Math.round(amount * 100) / 100,
        date: paymentDate,
        category: paymentTarget.category,
        paymentMethod: paymentTarget.paymentMethod,
        source: 'recurring',
        notes: `Manually confirmed recurring payment due ${paymentTarget.nextPaymentDate}`,
        recurringExpenseId: paymentTarget.id,
        recurringDueDate: paymentTarget.nextPaymentDate,
        submissionId: paymentSubmissionId,
      });
      toast.success(`Recorded the confirmed ${formatINR(transaction.amount)} payment for ${paymentTarget.merchant}`);
      setPaymentTarget(null);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not record the payment.'));
    } finally {
      setSaving(false);
    }
  };

  const changeRecurringStatus = async (item: RecurringExpense, status: 'active' | 'paused') => {
    setSaving(true);
    try {
      await updateRecurringExpense(item.id, { status });
      toast.success(`${item.merchant} ${status === 'paused' ? 'paused' : 'resumed'}`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not update this recurring rule.'));
    } finally {
      setSaving(false);
    }
  };

  const confirmOverdue = async (item: RecurringExpense) => {
    setSaving(true);
    try {
      await confirmRecurringUnpaid(item.id);
      toast.success(`${item.merchant} marked overdue after your confirmation`);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Could not confirm this overdue payment.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pending Recurring Amount Change Scenarios (e.g. ABC Hostel) */}
      {pendingConfirmations.map((rec) => {
        const pending = rec.pendingAmountChange!;
        return (
          <section
            key={rec.id}
            aria-label="Recurring amount confirmation required"
            className="rounded-[14px] border border-[var(--warning)]/45 bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div
                  className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px]"
                  style={{
                    backgroundColor: 'var(--warning-soft)',
                    color: 'var(--warning)',
                  }}
                >
                  <AlertTriangle className="w-4 h-4" strokeWidth={1.5} />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                      Confirm recurring change: {rec.merchant}
                    </h2>
                    <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                      Detected {formatFullDate(pending.detectedDate)}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                    {pending.reason}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 p-4">
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">
                  Previous expected amount
                </div>
                <div className="mt-1 font-mono-tabular text-[22px] font-medium text-[var(--text-secondary)]">
                  {formatINR(rec.expectedAmount)}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">
                  Detected actual payment (logged once)
                </div>
                <div
                  className="mt-1 font-mono-tabular text-[22px] font-medium"
                  style={{ color: 'var(--warning)' }}
                >
                  {formatINR(pending.detectedAmount)}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                <ShieldCheck className="w-4 h-4 text-[var(--positive)]" strokeWidth={1.5} />
                <span>
                  Actual payment is recorded once. Confirming updates future cycles only without rewriting past history.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  onClick={() => handleConfirmChange(rec, 'keep_existing')}
                >
                  Keep {formatINR(rec.expectedAmount)} recurring
                </Button>
                <Button
                  variant="primary"
                  onClick={() => handleConfirmChange(rec, 'confirm_new')}
                >
                  <Check className="w-4 h-4" strokeWidth={1.5} />
                  Confirm new amount ({formatINR(pending.detectedAmount)})
                </Button>
              </div>
            </div>
          </section>
        );
      })}

      {/* Summary & Action Header */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Active recurring rules
            </div>
            <div className="mt-1 text-[22px] font-medium font-mono-tabular text-[var(--text-primary)]">
              {state.recurringExpenses.filter((r) => r.status !== 'paused' && r.status !== 'cancelled').length}
            </div>
          </div>
          <div className="h-8 w-[1px] bg-[var(--border-hairline)] hidden sm:block" />
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Estimated monthly baseline
            </div>
            <div className="mt-1 text-[22px] font-medium font-mono-tabular text-[var(--text-primary)]">
              {formatINR(monthlyEquivalentTotal)}
            </div>
          </div>
          <div className="h-8 w-[1px] bg-[var(--border-hairline)] hidden sm:block" />
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Upcoming in this budget period
            </div>
            <div className="mt-1 text-[22px] font-medium font-mono-tabular text-[var(--text-primary)]">
              {formatINR(upcomingTotal)}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {upcomingPayments.length} expected payment{upcomingPayments.length === 1 ? '' : 's'} · {period.label}
            </div>
          </div>
        </div>
        <Button variant="primary" onClick={() => setAddOpen(true)}>
          <Plus className="w-4 h-4" strokeWidth={1.5} />
          Add recurring bill
        </Button>
      </section>

      {/* Recurring Ledger Rows */}
      {visibleRecurring.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No recurring bills tracked yet"
          description="Add your hostel rent, mess plan, broadband, or commute passes. When you later log a transaction for the same merchant with a different amount, MoneyManga asks whether to update your baseline."
          action={
            <Button variant="primary" onClick={() => setAddOpen(true)}>
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              Add first recurring bill
            </Button>
          }
        />
      ) : (
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] divide-y divide-[var(--border-hairline)]">
        {visibleRecurring.map((item) => {
          const isExpanded = expandedId === item.id;
          const dueStatus = getRecurringDueStatus(item, getLocalIsoDate());
          const dueStatusLabel = {
            upcoming: 'Upcoming',
            due_today: 'Due today',
            overdue: 'Overdue',
            paid: 'Paid',
            paused: 'Paused',
            cancelled: 'Cancelled',
            confirmation_needed: 'Amount review',
            awaiting_confirmation: 'Confirm payment status',
          }[dueStatus];
          const dueStatusColor = dueStatus === 'overdue'
            ? 'var(--negative)'
            : dueStatus === 'awaiting_confirmation' || dueStatus === 'confirmation_needed'
              ? 'var(--warning)'
              : dueStatus === 'paid'
                ? 'var(--positive)'
                : 'var(--text-muted)';
          return (
            <div key={item.id}>
              <div className="p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className="mt-1.5 h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: CATEGORY_DOT_COLORS[item.category] }}
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-medium text-[var(--text-primary)]">
                        {item.merchant}
                      </span>
                      <span className="rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 text-[11px] capitalize text-[var(--text-secondary)]">
                        {item.frequency}
                      </span>
                      <span
                        className="rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: dueStatus === 'overdue' ? 'var(--negative-soft)' : 'var(--bg-raised)', color: dueStatusColor }}
                      >
                        {dueStatusLabel}
                      </span>
                      {item.status === 'confirmation_needed' && (
                        <span
                          className="rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--warning-soft)',
                            color: 'var(--warning)',
                          }}
                        >
                          Confirmation needed
                        </span>
                      )}
                      {item.status === 'paused' && (
                        <span className="rounded-[5px] bg-[var(--bg-raised)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                          Paused
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[12px] text-[var(--text-muted)] font-mono-tabular">
                      {item.category} · {item.paymentMethod} ·{' '}
                      {item.lastPaymentDate
                        ? `Last paid ${formatShortDate(item.lastPaymentDate)}`
                        : 'No payment recorded yet'}{' '}
                      · Next {formatShortDate(item.nextPaymentDate)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <div className="font-mono-tabular text-[16px] font-medium text-[var(--text-primary)]">
                      {formatINR(item.expectedAmount)}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Expected / {item.frequency.replace('ly', '')}
                    </div>
                  </div>

                  {item.status !== 'cancelled' && <>
                    {!item.pendingAmountChange && <button
                      type="button"
                      aria-label={`Edit ${item.merchant}`}
                      title="Edit recurring rule"
                      onClick={() => openEdit(item)}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] cursor-pointer"
                    >
                      <PencilLine className="w-4 h-4" strokeWidth={1.5} />
                    </button>}
                    {!item.pendingAmountChange && <button
                      type="button"
                      aria-label={`Record payment for ${item.merchant}`}
                      title="Record actual payment"
                      onClick={() => {
                        setPaymentTarget(item);
                        setPaymentAmount(String(item.expectedAmount));
                        setPaymentDate(getLocalIsoDate());
                        setPaymentSubmissionId(crypto.randomUUID());
                      }}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
                    >
                      <CircleDollarSign className="w-4 h-4" strokeWidth={1.5} />
                    </button>}
                    {dueStatus === 'awaiting_confirmation' && (
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={`Confirm overdue status for ${item.merchant}`}
                        title="Confirm that this payment is overdue"
                        onClick={() => void confirmOverdue(item)}
                        className="h-8 px-2 inline-flex items-center justify-center rounded-[6px] text-[11px] text-[var(--warning)] hover:bg-[var(--warning-soft)] disabled:opacity-50 cursor-pointer"
                      >
                        Confirm overdue
                      </button>
                    )}
                    {!item.pendingAmountChange && <button
                      type="button"
                      disabled={saving}
                      aria-label={item.status === 'paused' ? `Resume ${item.merchant}` : `Pause ${item.merchant}`}
                      onClick={() => void changeRecurringStatus(item, item.status === 'paused' ? 'active' : 'paused')}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] disabled:opacity-50 cursor-pointer"
                    >
                      {item.status === 'paused' ? <PlayCircle className="w-4 h-4" strokeWidth={1.5} /> : <PauseCircle className="w-4 h-4" strokeWidth={1.5} />}
                    </button>}
                    <button
                      type="button"
                      aria-label={`Cancel ${item.merchant} recurring rule`}
                      title="Cancel recurring rule; keep its history"
                      onClick={() => setDeleteTarget(item)}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--negative)] hover:bg-[var(--negative-soft)] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                    </button>
                  </>}

                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`Toggle history for ${item.merchant}`}
                    onClick={() => setExpandedId(isExpanded ? null : item.id)}
                    className="h-8 px-2.5 inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] cursor-pointer"
                  >
                    History
                    {isExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                    )}
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-raised)]/35 px-5 py-4 grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)] mb-2.5">
                      <CalendarClock className="w-3.5 h-3.5" strokeWidth={1.5} />
                      Recorded payments ({item.paymentHistory.length})
                    </div>
                    {item.paymentHistory.length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)]">
                        No historical payments recorded yet.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {item.paymentHistory.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-3 py-1.5 text-[12px]"
                          >
                            <span className="font-mono-tabular text-[var(--text-secondary)]">
                              {formatFullDate(p.date)}
                            </span>
                            <div className="flex items-center gap-2">
                              {p.status === 'variance' && (
                                <span
                                  className="text-[11px]"
                                  style={{ color: 'var(--warning)' }}
                                >
                                  Variance
                                </span>
                              )}
                              <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                                {formatINR(p.amount)}
                              </span>
                              {p.status === 'paid' && <span className="text-[10px] text-[var(--positive)]">Paid</span>}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="text-[12px] font-medium text-[var(--text-secondary)] mb-2.5">
                      Recurring baseline change log
                    </div>
                    <div className="space-y-1.5">
                      {item.changeHistory.map((chg) => (
                        <div
                          key={chg.id}
                          className="rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-3 py-2 text-[12px]"
                        >
                          <div className="flex items-center justify-between font-mono-tabular">
                            <span className="text-[var(--text-primary)] font-medium">
                              {formatINR(chg.previousAmount)} → {formatINR(chg.newAmount)}
                            </span>
                            <span className="text-[var(--text-muted)]">
                              {formatShortDate(chg.date)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[var(--text-secondary)]">
                            {chg.note}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>
      )}

      {cancelledWithHistory.length > 0 && (
        <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-3">
          <button
            type="button"
            aria-expanded={showCancelledArchive}
            onClick={() => setShowCancelledArchive((prev) => !prev)}
            className="w-full flex items-center justify-between text-left text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span>Cancelled recurring rules with preserved payment history ({cancelledWithHistory.length})</span>
            {showCancelledArchive ? <ChevronUp className="w-4 h-4" strokeWidth={1.5} /> : <ChevronDown className="w-4 h-4" strokeWidth={1.5} />}
          </button>
          {showCancelledArchive && (
            <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)] pt-2">
              {cancelledWithHistory.map((item) => (
                <div key={item.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-[13px]">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{item.merchant}</div>
                    <div className="text-[12px] text-[var(--text-muted)] font-mono-tabular">
                      {item.category} · {item.frequency} · {item.paymentHistory.length} historical payment{item.paymentHistory.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  <div className="font-mono-tabular text-[var(--text-secondary)]">
                    Last baseline {formatINR(item.expectedAmount)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Add or edit recurring rule */}
      <Modal
        open={addOpen}
        onClose={() => { if (!saving) { setAddOpen(false); setEditingTarget(null); } }}
        title={editingTarget ? 'Edit recurring expense' : 'Add recurring expense'}
        description="Track weekly, monthly, or yearly commitments separately from one-off purchases."
      >
        <form onSubmit={handleSubmit(onSubmitNew)} className="space-y-4">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Merchant
            </label>
            <input
              {...register('merchant')}
              placeholder="e.g. Hostel Mess Plan"
              className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px]"
            />
            {errors.merchant && (
              <p className="mt-1 text-[12px] text-[var(--negative)]">
                {errors.merchant.message}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Expected amount (₹)
              </label>
              <input
                type="number"
                {...register('expectedAmount', { valueAsNumber: true })}
                className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Frequency
              </label>
              <select
                {...register('frequency')}
                className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px]"
              >
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Category
              </label>
              <select
                {...register('category')}
                className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px]"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Payment method
              </label>
              <select
                {...register('paymentMethod')}
                className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px]"
              >
                {(['UPI - PhonePe', 'UPI - GPay', 'UPI - Paytm', 'Debit Card', 'Bank Transfer', 'Cash'] as const).map((pm) => (
                  <option key={pm} value={pm}>
                    {pm}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Next payment date
              </label>
              <input
                type="date"
                {...register('nextPaymentDate')}
                className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] font-mono-tabular"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
            <Button type="button" variant="secondary" onClick={() => { setAddOpen(false); setEditingTarget(null); }}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editingTarget ? 'Save changes' : 'Add rule'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(paymentTarget)}
        onClose={() => { if (!saving) setPaymentTarget(null); }}
        title={paymentTarget ? `Record payment — ${paymentTarget.merchant}` : 'Record payment'}
        description="This records one actual expense transaction and updates the recurring payment history. Expected obligations alone never create transactions."
      >
        {paymentTarget && <form onSubmit={confirmPayment} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-[13px] text-[var(--text-secondary)]">
              Expected amount
              <div className="mt-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-2 font-mono-tabular text-[var(--text-primary)]">
                {formatINR(paymentTarget.expectedAmount)}
              </div>
            </label>
            <label className="text-[13px] text-[var(--text-secondary)]">
              Actual amount (₹)
              <input type="number" min="0.01" step="0.01" required value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} className="mt-1 w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono-tabular text-[14px]" />
            </label>
          </div>
          <label className="block text-[13px] text-[var(--text-secondary)]">
            Payment date
            <input type="date" required max={getLocalIsoDate()} value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className="mt-1 w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono-tabular text-[14px]" />
          </label>
          <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3">
            <Button type="button" variant="secondary" disabled={saving} onClick={() => setPaymentTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Recording…' : 'Record actual payment'}</Button>
          </div>
        </form>}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          void deleteRecurringExpense(deleteTarget.id).then(() => {
            toast.success(`Cancelled ${deleteTarget.merchant} recurring rule; history preserved`);
            setDeleteTarget(null);
          }).catch((error: unknown) => {
            toast.error(getErrorMessage(error, 'Could not cancel recurring rule.'));
          });
        }}
        title="Cancel recurring rule"
        description={
          deleteTarget
            ? `Stop tracking "${deleteTarget.merchant}" as an active recurring commitment? The rule will be cancelled and its payment history and transactions will remain intact.`
            : ''
        }
      />
    </div>
  );
}
