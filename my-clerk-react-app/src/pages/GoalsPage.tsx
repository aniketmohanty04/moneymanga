import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Edit3, Plus, Target, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { EmptyState } from '../components/shared/EmptyState';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { daysUntilDate, formatFullDate, formatINR, formatShortDate } from '../domain/formatters';
import type { SavingsGoal } from '../domain/types';
import { useFinanceStore } from '../store/useFinanceStore';

const goalSchema = z.object({
  name: z.string().trim().min(2, 'Enter goal name'),
  targetAmount: z.number({ message: 'Enter target amount' }).positive('Target must be greater than ₹0'),
  currentAmount: z.number({ message: 'Enter current amount' }).min(0, 'Cannot be negative'),
  targetDate: z.string().min(10, 'Choose target date'),
  categoryTag: z.string().trim().min(2, 'Enter tag (e.g. Hardware, Travel)'),
});

type GoalFormValues = z.infer<typeof goalSchema>;

export function GoalsPage() {
  const {
    state,
    addSavingsGoal,
    updateSavingsGoal,
    deleteSavingsGoal,
    contributeToGoal,
  } = useFinanceStore();

  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavingsGoal | null>(null);
  const [contribGoal, setContribGoal] = useState<SavingsGoal | null>(null);
  const [contribAmount, setContribAmount] = useState('500');
  const [contribNote, setContribNote] = useState('');
  const [saving, setSaving] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<GoalFormValues>({
    resolver: zodResolver(goalSchema),
    defaultValues: {
      name: '',
      targetAmount: 10000,
      currentAmount: 0,
      targetDate: '2027-04-01',
      categoryTag: 'Personal',
    },
  });

  const totalTarget = state.savingsGoals.reduce((s, g) => s + g.targetAmount, 0);
  const totalSaved = state.savingsGoals.reduce((s, g) => s + g.currentAmount, 0);
  const totalRemaining = Math.max(0, totalTarget - totalSaved);

  const openCreate = () => {
    setEditingGoal(null);
    reset({
      name: '',
      targetAmount: 10000,
      currentAmount: 0,
      targetDate: '2027-04-01',
      categoryTag: 'Hardware',
    });
    setGoalModalOpen(true);
  };

  const openEdit = (goal: SavingsGoal) => {
    setEditingGoal(goal);
    reset({
      name: goal.name,
      targetAmount: goal.targetAmount,
      currentAmount: goal.currentAmount,
      targetDate: goal.targetDate,
      categoryTag: goal.categoryTag,
    });
    setGoalModalOpen(true);
  };

  const onSubmitGoal = async (values: GoalFormValues) => {
    setSaving(true);
    try {
      if (editingGoal) {
        await updateSavingsGoal(editingGoal.id, values);
        toast.success(`Updated ${values.name}`);
      } else {
        await addSavingsGoal(values);
        toast.success(`Created savings goal: ${values.name}`);
      }
      setGoalModalOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save savings goal.');
    } finally {
      setSaving(false);
    }
  };

  const handleContributionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contribGoal) return;
    const amt = Number(contribAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a valid positive ₹ amount');
      return;
    }
    setSaving(true);
    try {
      await contributeToGoal(contribGoal.id, Math.round(amt * 100) / 100, contribNote.trim() || undefined);
      toast.success(`Added ${formatINR(amt)} toward ${contribGoal.name}`);
      setContribGoal(null);
      setContribAmount('500');
      setContribNote('');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record contribution.');
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] text-[var(--text-primary)]';

  return (
    <div className="space-y-6">
      {/* Top Savings Ledger Strip */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-8">
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">Total saved</div>
            <div className="mt-1 font-mono-tabular text-[26px] font-medium text-[var(--positive)]">
              {formatINR(totalSaved)}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">Combined target</div>
            <div className="mt-1 font-mono-tabular text-[26px] font-medium text-[var(--text-primary)]">
              {formatINR(totalTarget)}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">Still to save</div>
            <div className="mt-1 font-mono-tabular text-[26px] font-medium text-[var(--text-secondary)]">
              {formatINR(totalRemaining)}
            </div>
          </div>
        </div>
        <Button variant="primary" onClick={openCreate}>
          <Plus className="w-4 h-4" strokeWidth={1.5} />
          New savings goal
        </Button>
      </section>

      {state.savingsGoals.length === 0 ? (
        <EmptyState
          icon={Target}
          title="No savings goals yet"
          description="Set aside money for a laptop, emergency buffer, or semester trip."
          action={
            <Button variant="primary" onClick={openCreate}>
              Create first goal
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {state.savingsGoals.map((goal) => {
            const remaining = Math.max(0, goal.targetAmount - goal.currentAmount);
            const pct =
              goal.targetAmount > 0
                ? Math.min(100, Math.round((goal.currentAmount / goal.targetAmount) * 100))
                : 0;
            const daysLeft = daysUntilDate(goal.targetDate);

            return (
              <article
                key={goal.id}
                className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="rounded-[5px] bg-[var(--bg-raised)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        {goal.categoryTag}
                      </span>
                      <h2 className="mt-2 text-[16px] font-medium text-[var(--text-primary)]">
                        {goal.name}
                      </h2>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Edit ${goal.name}`}
                        onClick={() => openEdit(goal)}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${goal.name}`}
                        onClick={() => setDeleteTarget(goal)}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--negative)] hover:bg-[var(--negative-soft)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 flex items-baseline justify-between font-mono-tabular">
                    <div>
                      <span className="text-[22px] font-medium text-[var(--text-primary)]">
                        {formatINR(goal.currentAmount)}
                      </span>{' '}
                      <span className="text-[13px] text-[var(--text-muted)]">
                        of {formatINR(goal.targetAmount)}
                      </span>
                    </div>
                    <span className="text-[14px] font-medium text-[var(--accent)]">
                      {pct}%
                    </span>
                  </div>

                  <div className="mt-2.5 h-2 w-full rounded-full bg-[var(--bg-raised)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-[width] duration-300"
                      style={{
                        width: `${pct}%`,
                        backgroundColor:
                          pct >= 100 ? 'var(--positive)' : 'var(--accent)',
                      }}
                    />
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)] font-mono-tabular">
                    <span>
                      {remaining === 0
                        ? 'Target reached'
                        : `${formatINR(remaining)} remaining`}
                    </span>
                    <span>
                      Target: {formatFullDate(goal.targetDate)} (
                      {daysLeft > 0 ? `${daysLeft}d left` : 'Due'})
                    </span>
                  </div>

                  {goal.contributions.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-[var(--border-hairline)] space-y-1.5">
                      <div className="text-[12px] text-[var(--text-muted)]">
                        Latest contributions
                      </div>
                      {goal.contributions.slice(0, 2).map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between text-[12px]"
                        >
                          <span className="text-[var(--text-secondary)] truncate pr-2">
                            {c.note || 'Contribution'} ·{' '}
                            <span className="font-mono-tabular">
                              {formatShortDate(c.date)}
                            </span>
                          </span>
                          <span className="font-mono-tabular font-medium text-[var(--positive)] shrink-0">
                            +{formatINR(c.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-2">
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => setContribGoal(goal)}
                  >
                    <Plus className="w-4 h-4" strokeWidth={1.5} />
                    Add savings contribution
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Goal Modal */}
      <Modal
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        title={editingGoal ? 'Edit savings goal' : 'Create savings goal'}
      >
        <form onSubmit={handleSubmit(onSubmitGoal)} className="space-y-4">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Goal name
            </label>
            <input
              {...register('name')}
              placeholder="e.g. New Laptop or Emergency Fund"
              className={inputClass}
            />
            {errors.name && (
              <p className="mt-1 text-[12px] text-[var(--negative)]">
                {errors.name.message}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Target amount (₹)
              </label>
              <input
                type="number"
                {...register('targetAmount', { valueAsNumber: true })}
                className={`${inputClass} font-mono-tabular`}
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Already saved (₹)
              </label>
              <input
                type="number"
                {...register('currentAmount', { valueAsNumber: true })}
                className={`${inputClass} font-mono-tabular`}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Target date
              </label>
              <input
                type="date"
                {...register('targetDate')}
                className={`${inputClass} font-mono-tabular`}
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Category tag
              </label>
              <input {...register('categoryTag')} className={inputClass} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
            <Button variant="secondary" onClick={() => setGoalModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editingGoal ? 'Save goal' : 'Create goal'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Contribution Modal */}
      <Modal
        open={Boolean(contribGoal)}
        onClose={() => { if (!saving) setContribGoal(null); }}
        title={contribGoal ? `Add to ${contribGoal.name}` : 'Add contribution'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleContributionSubmit} className="space-y-4">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Contribution amount (₹)
            </label>
            <input
              type="number"
              step="0.01"
              value={contribAmount}
              onChange={(e) => setContribAmount(e.target.value)}
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Note (optional)
            </label>
            <input
              type="text"
              value={contribNote}
              onChange={(e) => setContribNote(e.target.value)}
              placeholder="e.g. Leftover allowance from week 2"
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
            <Button variant="secondary" onClick={() => setContribGoal(null)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Recording…' : 'Record deposit'}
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
            await deleteSavingsGoal(deleteTarget.id);
            toast.success(`Deleted "${deleteTarget.name}"`);
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not delete savings goal.');
          }
        }}
        title="Delete savings goal"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" from your savings goals?`
            : ''
        }
      />
    </div>
  );
}
