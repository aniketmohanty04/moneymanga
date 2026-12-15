import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, CheckCircle2, Edit3, PiggyBank, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { EmptyState } from '../components/shared/EmptyState';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { CATEGORIES, CATEGORY_DOT_COLORS } from '../domain/financeEngine';
import { formatINR } from '../domain/formatters';
import type { Budget, Category } from '../domain/types';
import { useFinanceStore } from '../store/useFinanceStore';

const budgetSchema = z.object({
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
  limit: z.number({ message: 'Enter a valid limit' }).positive('Limit must be greater than ₹0').max(200000),
  alertThresholdPct: z.number({ message: 'Enter a valid percentage' }).min(50).max(99),
});

type BudgetFormValues = z.infer<typeof budgetSchema>;

export function BudgetsPage() {
  const { state, dashboardMetrics, upsertBudget, deleteBudget } = useFinanceStore();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<Budget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; category: Category } | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<BudgetFormValues>({
    resolver: zodResolver(budgetSchema),
    defaultValues: {
      category: 'Food',
      limit: 4000,
      alertThresholdPct: 80,
    },
  });

  const openCreate = () => {
    setEditingBudget(null);
    reset({ category: 'Food', limit: 3500, alertThresholdPct: 80 });
    setModalOpen(true);
  };

  const openEdit = (budget: Budget) => {
    setEditingBudget(budget);
    reset({
      category: budget.category,
      limit: budget.limit,
      alertThresholdPct: budget.alertThresholdPct,
    });
    setModalOpen(true);
  };

  const onSubmit = async (values: BudgetFormValues) => {
    try {
      await upsertBudget({
      id: editingBudget?.id,
      category: values.category,
      limit: Math.round(values.limit),
      alertThresholdPct: Math.round(values.alertThresholdPct),
      });
      toast.success('Saved ' + values.category + ' budget (' + formatINR(values.limit) + ')');
      setModalOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save category budget.');
    }
  };

  const totalCategoryAllocated = state.budgets.reduce((s, b) => s + b.limit, 0);
  const totalCategorySpent = dashboardMetrics.categoryProgress.reduce(
    (s, c) => s + c.spent,
    0
  );
  const totalAllocatedRemaining = totalCategoryAllocated - totalCategorySpent;
  const overallPct =
    totalCategoryAllocated > 0
      ? Math.round((totalCategorySpent / totalCategoryAllocated) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Overall Monthly Budget Header */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
              {dashboardMetrics.budgetPeriodLabel} category limits
            </h2>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              Allocated across {state.budgets.length} categories against your{' '}
              <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                {formatINR(dashboardMetrics.monthlyIncome)}
              </span>{' '}
              monthly income
            </p>
          </div>
          <Button variant="primary" onClick={openCreate}>
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            Set category budget
          </Button>
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-[var(--border-hairline)] pt-5">
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Total allocated limit
            </div>
            <div className="mt-1 text-[24px] font-medium font-mono-tabular text-[var(--text-primary)]">
              {formatINR(totalCategoryAllocated)}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Spent across categories
            </div>
            <div className="mt-1 text-[24px] font-medium font-mono-tabular text-[var(--text-primary)]">
              {formatINR(totalCategorySpent)}{' '}
              <span className="text-[14px] text-[var(--text-secondary)]">
                ({overallPct}%)
              </span>
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Remaining across limits
            </div>
            <div
              className="mt-1 text-[24px] font-medium font-mono-tabular"
              style={{
                color:
                  totalAllocatedRemaining < 0 ? 'var(--negative)' : 'var(--positive)',
              }}
            >
              {formatINR(totalAllocatedRemaining)}
            </div>
          </div>
        </div>
      </section>

      {/* Category Progress List */}
      {dashboardMetrics.categoryProgress.length === 0 ? (
        <EmptyState
          icon={PiggyBank}
          title="No category budgets yet"
          description="Set monthly spending caps for Food, Rent, Fuel, or other categories to track warnings and utilization."
          action={
            <Button variant="primary" onClick={openCreate}>
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              Set first category budget
            </Button>
          }
        />
      ) : (
        <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] divide-y divide-[var(--border-hairline)]">
          {dashboardMetrics.categoryProgress.map((item) => {
            const matchingBudget = state.budgets.find((b) => b.id === item.budgetId);
            return (
              <div key={item.budgetId} className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: CATEGORY_DOT_COLORS[item.category] }}
                    />
                    <span className="text-[15px] font-medium text-[var(--text-primary)]">
                      {item.category}
                    </span>
                    {item.status === 'exceeded' && (
                      <span
                        className="inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--negative-soft)',
                          color: 'var(--negative)',
                        }}
                      >
                        <AlertTriangle className="w-3 h-3" strokeWidth={1.5} />
                        Exceeded
                      </span>
                    )}
                    {item.status === 'approaching' && (
                      <span
                        className="inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--warning-soft)',
                          color: 'var(--warning)',
                        }}
                      >
                        <AlertTriangle className="w-3 h-3" strokeWidth={1.5} />
                        {item.percentUsed === 100 ? 'At full limit' : 'Approaching limit'}
                      </span>
                    )}
                    {item.status === 'healthy' && (
                      <span
                        className="inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--positive-soft)',
                          color: 'var(--positive)',
                        }}
                      >
                        <CheckCircle2 className="w-3 h-3" strokeWidth={1.5} />
                        On track
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right font-mono-tabular">
                      <span className="text-[14px] font-medium text-[var(--text-primary)]">
                        {formatINR(item.spent)}
                      </span>{' '}
                      <span className="text-[13px] text-[var(--text-muted)]">
                        / {formatINR(item.limit)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {matchingBudget && (
                        <button
                          type="button"
                          aria-label={`Edit ${item.category} budget`}
                          onClick={() => openEdit(matchingBudget)}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Delete ${item.category} budget`}
                        onClick={() =>
                          setDeleteTarget({ id: item.budgetId, category: item.category })
                        }
                        className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--negative)] hover:bg-[var(--negative-soft)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="mt-3 h-2 w-full rounded-full bg-[var(--bg-raised)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${Math.min(100, item.percentUsed)}%`,
                      backgroundColor:
                        item.status === 'exceeded'
                          ? 'var(--negative)'
                          : item.status === 'approaching'
                            ? 'var(--warning)'
                            : 'var(--accent)',
                    }}
                  />
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
                  <span className="font-mono-tabular">
                    {item.percentUsed}% consumed (warning at {item.alertThresholdPct}%)
                  </span>
                  <span className="font-mono-tabular">
                    {item.remaining >= 0
                      ? `${formatINR(item.remaining)} remaining`
                      : `${formatINR(Math.abs(item.remaining))} over limit`}
                  </span>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Budget History (only rendered when historical records exist) */}
      {state.budgetHistory.length > 0 && (
        <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Recent budget history
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Planned monthly ceiling vs. actual closed expenditure over prior months
          </p>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {state.budgetHistory.map((hist) => {
              const pct = Math.round((hist.actualTotal / hist.plannedTotal) * 100);
              const saved = hist.plannedTotal - hist.actualTotal;
              return (
                <div
                  key={hist.month}
                  className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/40 p-4"
                >
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="font-medium text-[var(--text-primary)]">
                      {hist.label}
                    </span>
                    <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                      {pct}%
                    </span>
                  </div>
                  <div className="mt-2 font-mono-tabular text-[18px] font-medium text-[var(--text-primary)]">
                    {formatINR(hist.actualTotal)}
                  </div>
                  <div className="mt-1 text-[12px] text-[var(--text-muted)] font-mono-tabular">
                    of {formatINR(hist.plannedTotal)} planned
                  </div>
                  <div
                    className="mt-2 text-[12px] font-medium font-mono-tabular"
                    style={{ color: saved >= 0 ? 'var(--positive)' : 'var(--negative)' }}
                  >
                    {saved >= 0
                      ? `${formatINR(saved)} under cap`
                      : `${formatINR(Math.abs(saved))} over cap`}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Create / Edit Budget Modal */}
      <Modal
        open={modalOpen}
        onClose={() => { if (!isSubmitting) setModalOpen(false); }}
        title={editingBudget ? `Edit ${editingBudget.category} limit` : 'Set category budget'}
      >
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Category
            </label>
            <select
              {...register('category')}
              disabled={Boolean(editingBudget)}
              className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] text-[var(--text-primary)] disabled:opacity-60"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Monthly limit (₹)
              </label>
              <input
                type="number"
                {...register('limit', { valueAsNumber: true })}
                className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] font-mono-tabular"
              />
              {errors.limit && (
                <p className="mt-1 text-[12px] text-[var(--negative)]">
                  {errors.limit.message}
                </p>
              )}
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Warning threshold (%)
              </label>
              <input
                type="number"
                {...register('alertThresholdPct', { valueAsNumber: true })}
                className="w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] font-mono-tabular"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
            <Button variant="secondary" onClick={() => setModalOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? 'Saving…' : 'Save budget'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await deleteBudget(deleteTarget.id);
            toast.success('Removed ' + deleteTarget.category + ' budget');
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not delete category budget.');
          }
        }}
        title="Delete category budget"
        description={
          deleteTarget
            ? `Remove the monthly limit for ${deleteTarget.category}? Existing transactions will remain in your ledger.`
            : ''
        }
      />
    </div>
  );
}
