import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Download, Lock, LogOut, Moon, RotateCcw, Shield, Sun } from 'lucide-react';
import { Show, UserButton } from '@clerk/react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useAppAuth } from '../auth/useAppAuth';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { Button } from '../components/ui/Button';
import { useStorageMode } from '../services/financeService';
import { useFinanceStore } from '../store/useFinanceStore';

const profileSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name'),
  email: z.string().trim().refine((v) => v === '' || /\S+@\S+\.\S+/.test(v), 'Enter a valid email'),
  university: z.string().trim(),
  semester: z.string().trim(),
  monthlyAllowanceTarget: z.number({ message: 'Enter target' }).min(0),
  openingBalance: z.number({ message: 'Enter balance' }).min(0),
  cycleStartDay: z.number({ message: 'Enter a cycle day' }).int().min(1).max(31),
});

type ProfileFormValues = z.infer<typeof profileSchema>;

export function SettingsPage() {
  const {
    state,
    financeSyncStatus,
    financeSyncError,
    retryFinanceSync,
    updateProfile,
    updateSavingsReserve,
    updatePreferences,
    hasGuestDataToImport,
    isGuestImporting,
    importGuestData,
    resetDemoData,
  } = useFinanceStore();
  const auth = useAppAuth();
  const storageMode = useStorageMode();
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [savingsReserveDraft, setSavingsReserveDraft] = useState<string | null>(null);
  const [warningThresholdDraft, setWarningThresholdDraft] = useState<string | null>(null);
  const [overspendThresholdDraft, setOverspendThresholdDraft] = useState<string | null>(null);

  const savingsReserveInput = savingsReserveDraft ?? String(state.savingsReserve ?? 0);
  const warningThresholdInput = warningThresholdDraft ?? String(state.preferences.projectedBudgetWarningPct ?? 80);
  const overspendThresholdInput = overspendThresholdDraft ?? String(state.preferences.projectedBudgetOverspendPct ?? 100);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    mode: 'onBlur',
    reValidateMode: 'onBlur',
    values: {
      name: state.profile.name,
      email: state.profile.email,
      university: state.profile.university,
      semester: state.profile.semester,
      monthlyAllowanceTarget: state.profile.monthlyAllowanceTarget,
      openingBalance: state.profile.openingBalance,
      cycleStartDay: state.profile.cycleStartDay,
    },
  });

  const onSaveProfile = async (values: ProfileFormValues) => {
    try {
      await updateProfile(values);
      toast.success('Profile and allowance settings saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save profile settings.');
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `moneymanager-ledger-${state.activeMonth}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success('Exported ledger JSON');
  };

  const inputClass =
    'w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] text-[var(--text-primary)]';
  const budgetPeriodMode = state.preferences.budgetPeriodMode ?? (state.profile.cycleStartDay > 1 ? 'custom' : 'calendar');

  return (
    <div className="max-w-3xl space-y-6">
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
        <h2 className="text-[16px] font-medium text-[var(--text-primary)]">Budget period</h2>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          Choose whether your budget follows calendar months or a custom monthly cycle.
        </p>
        <label className="mt-4 block max-w-sm text-[13px] font-medium text-[var(--text-secondary)]">
          Budget period mode
          <select
            value={budgetPeriodMode}
            onChange={(event) => {
              void updatePreferences({ budgetPeriodMode: event.target.value as 'calendar' | 'custom' }).catch((error: unknown) => {
                toast.error(error instanceof Error ? error.message : 'Could not update budget period mode.');
              });
            }}
            className={`${inputClass} mt-1.5`}
          >
            <option value="calendar">Calendar month</option>
            <option value="custom">Custom monthly cycle</option>
          </select>
        </label>
        <p className="mt-2 text-[12px] text-[var(--text-muted)]">
          Transactions keep their original dates when this setting changes.
        </p>
      </section>

      {/* Profile & Academic Context */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
        <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
          Student profile
        </h2>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          Personalize your student ledger profile and opening balance
        </p>

        <form onSubmit={handleSubmit(onSaveProfile)} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-name" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Full name
              </label>
              <input id="profile-name" {...register('name')} className={inputClass} />
              {errors.name && (
                <p className="mt-1 text-[12px] text-[var(--negative)]">
                  {errors.name.message}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="profile-email" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Student email
              </label>
              <input
                id="profile-email"
                type="email"
                aria-invalid={Boolean(errors.email)}
                aria-describedby={errors.email ? 'profile-email-error' : undefined}
                {...register('email')}
                className={inputClass}
              />
              {errors.email && (
                <p id="profile-email-error" role="alert" className="mt-1 text-[12px] text-[var(--negative)]">
                  {errors.email.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-university" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                University / College
              </label>
              <input id="profile-university" {...register('university')} className={inputClass} />
            </div>
            <div>
              <label htmlFor="profile-semester" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Program & semester
              </label>
              <input id="profile-semester" {...register('semester')} className={inputClass} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-opening-balance" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Opening carry-forward balance (₹)
              </label>
              <input
                id="profile-opening-balance"
                type="number"
                {...register('openingBalance', { valueAsNumber: true })}
                className={`${inputClass} font-mono-tabular`}
              />
            </div>
            <div>
              <label htmlFor="profile-currency" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Currency preference
              </label>
              <input
                id="profile-currency"
                value="INR (₹) — Indian Rupee"
                disabled
                className={`${inputClass} opacity-70`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {budgetPeriodMode === 'custom' && <div>
              <label htmlFor="profile-cycle-start-day" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Budget cycle starts on day
              </label>
              <input
                id="profile-cycle-start-day"
                type="number"
                min={1}
                max={31}
                {...register('cycleStartDay', { valueAsNumber: true })}
                className={`${inputClass} font-mono-tabular`}
              />
              <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                Short months use their last day when this day does not exist.
              </p>
              {errors.cycleStartDay && (
                <p className="mt-1 text-[12px] text-[var(--negative)]">
                  {errors.cycleStartDay.message}
                </p>
              )}
            </div>}
            <div>
              <label htmlFor="profile-savings-reserve" className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Planned savings reserve (₹ per cycle)
              </label>
              <input
                id="profile-savings-reserve"
                type="number"
                min={0}
                step="0.01"
                value={savingsReserveInput}
                onChange={(event) => setSavingsReserveDraft(event.target.value)}
                onBlur={() => {
                  const amount = Number(savingsReserveInput);
                  setSavingsReserveDraft(null);
                  if (Number.isFinite(amount) && amount >= 0) {
                    void updateSavingsReserve(amount).catch((error: unknown) => {
                      toast.error(error instanceof Error ? error.message : 'Could not save planned savings reserve.');
                    });
                  }
                }}
                className={`${inputClass} font-mono-tabular`}
              />
              <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                {auth.isSignedIn
                  ? 'Subtracted once from spendable income and synced to your Supabase account.'
                  : 'Subtracted once from spendable income and stored locally in Guest mode.'}
              </p>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? 'Saving…' : 'Save profile'}
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-4">
        <div>
          <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
            Projected budget thresholds
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            {auth.isSignedIn
              ? 'Compare projected variable spending with your spendable budget. Synced to your Supabase profile.'
              : 'Compare projected variable spending with your spendable budget. Stored locally in Guest mode.'}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="text-[13px] font-medium text-[var(--text-secondary)]">
            Warning starts at (%)
            <input
              type="number"
              min={0}
              max={state.preferences.projectedBudgetOverspendPct ?? 100}
              value={warningThresholdInput}
              onChange={(event) => setWarningThresholdDraft(event.target.value)}
              onBlur={() => {
                const warningPct = Number(warningThresholdInput);
                setWarningThresholdDraft(null);
                if (Number.isFinite(warningPct) && warningPct >= 0 && warningPct <= (state.preferences.projectedBudgetOverspendPct ?? 100)) {
                  void updatePreferences({ projectedBudgetWarningPct: warningPct }).catch((error: unknown) => {
                    toast.error(error instanceof Error ? error.message : 'Could not update warning threshold.');
                  });
                }
              }}
              className={`${inputClass} mt-1.5 font-mono-tabular`}
            />
          </label>
          <label className="text-[13px] font-medium text-[var(--text-secondary)]">
            Overspending starts above (%)
            <input
              type="number"
              min={(state.preferences.projectedBudgetWarningPct ?? 80) + 0.01}
              value={overspendThresholdInput}
              onChange={(event) => setOverspendThresholdDraft(event.target.value)}
              onBlur={() => {
                const overspendPct = Number(overspendThresholdInput);
                setOverspendThresholdDraft(null);
                if (Number.isFinite(overspendPct) && overspendPct > (state.preferences.projectedBudgetWarningPct ?? 80)) {
                  void updatePreferences({ projectedBudgetOverspendPct: overspendPct }).catch((error: unknown) => {
                    toast.error(error instanceof Error ? error.message : 'Could not update overspend threshold.');
                  });
                }
              }}
              className={`${inputClass} mt-1.5 font-mono-tabular`}
            />
          </label>
        </div>
      </section>

      {/* Appearance & Notification Preferences */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-5">
        <div>
          <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
            Appearance & notifications
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Switch between Warm Paper (light) and Warm Ink (dark), and configure alert rules
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 py-3 border-y border-[var(--border-hairline)]">
          <div>
            <div className="text-[14px] font-medium text-[var(--text-primary)]">
              Interface theme
            </div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Designed on the Unslop warm archival paper & ink ramp
            </div>
          </div>
          <div className="inline-flex rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-1">
            <button
              type="button"
              onClick={() => updatePreferences({ theme: 'light' })}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[13px] cursor-pointer transition-colors ${
                state.preferences.theme === 'light'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium shadow-[var(--shadow-card)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Sun className="w-3.5 h-3.5" strokeWidth={1.5} />
              Warm paper
            </button>
            <button
              type="button"
              onClick={() => updatePreferences({ theme: 'dark' })}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[13px] cursor-pointer transition-colors ${
                state.preferences.theme === 'dark'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium shadow-[var(--shadow-card)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Moon className="w-3.5 h-3.5" strokeWidth={1.5} />
              Warm ink
            </button>
          </div>
        </div>

        <div className="space-y-3">
          {[
            {
              key: 'budgetThresholdAlerts' as const,
              title: 'Budget warning alerts',
              desc: 'Highlight categories when spending crosses 80% of monthly limit',
            },
            {
              key: 'recurringReminders' as const,
              title: 'Recurring variance prompts',
              desc: 'Ask for confirmation whenever a recurring bill changes amount',
            },
            {
              key: 'weeklyDigest' as const,
              title: 'Weekly pace summary',
              desc: 'Include weekly burn-rate comparisons in Advisor insights',
            },
          ].map((pref) => (
            <label
              key={pref.key}
              className="flex items-center justify-between gap-4 cursor-pointer py-1"
            >
              <div>
                <div className="text-[14px] font-medium text-[var(--text-primary)]">
                  {pref.title}
                </div>
                <div className="text-[12px] text-[var(--text-muted)]">
                  {pref.desc}
                </div>
              </div>
              <input
                type="checkbox"
                checked={state.preferences[pref.key]}
                onChange={(e) =>
                  updatePreferences({ [pref.key]: e.target.checked })
                }
                className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
              />
            </label>
          ))}
        </div>
      </section>

      {/* Account & Security (Clerk Integration Ready) */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Shield className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />
            <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
              Account & authentication (Clerk ready)
            </h2>
          </div>
          <span className="rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
            {auth.modeLabel}
          </span>
        </div>

        <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
          Guest mode stores ledger data locally in your browser (<code className="font-mono-tabular text-[12px]">moneymanager_guest_v2</code>). Signing in with Clerk authenticates your Supabase requests with a verified Clerk session token so all transactions, budgets, recurring rules, goals, profile settings, and receipts persist in PostgreSQL under row-level security.
        </p>

        {auth.isClerkConfigured ? (
          auth.isClerkLoaded ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 p-4">
              <Show when="signed-out">
                <div className="text-[13px] text-[var(--text-secondary)]">
                  Currently in <strong>Guest mode</strong> (stored locally). Sign in with Clerk to link your profile and separate account storage.
                </div>
                <div className="flex items-center gap-2">
                  <Link to="/sign-in">
                    <Button variant="secondary" size="sm">
                      Sign in
                    </Button>
                  </Link>
                  <Link to="/sign-up">
                    <Button variant="primary" size="sm">
                      Create Clerk account
                    </Button>
                  </Link>
                </div>
              </Show>
              <Show when="signed-in">
                <div className="flex items-center gap-3">
                  <UserButton userProfileMode="modal" />
                  <div>
                    <div className="text-[14px] font-medium text-[var(--text-primary)]">
                      {auth.displayName}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {auth.email || 'Clerk authenticated'} · {storageMode.label}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {hasGuestDataToImport && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isGuestImporting}
                      onClick={async () => {
                        try {
                          const result = await importGuestData();
                          if (result === 'imported') toast.success('Imported guest entries into your account');
                        } catch (error) {
                          toast.error(error instanceof Error ? error.message : 'Guest import failed.');
                        }
                      }}
                    >
                      {isGuestImporting ? 'Importing…' : 'Import guest entries'}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      try {
                        await auth.signOut();
                        toast.success('Signed out to Guest mode');
                      } catch {
                        toast.error('Could not sign out right now');
                      }
                    }}
                  >
                    <LogOut className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Log out
                  </Button>
                </div>
              </Show>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 p-4">
              <div className="text-[13px] text-[var(--text-secondary)]">
                Clerk authentication session is still initializing or unreachable. Your local Guest ledger stays available while offline.
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => window.location.reload()}
              >
                Retry sign-in
              </Button>
            </div>
          )
        ) : (
          <div className="flex items-start gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 p-4 text-[13px] text-[var(--text-secondary)]">
            <Lock className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
            <span>
              Clerk publishable key not detected. Running in Guest mode (local browser storage). Add <code className="font-mono-tabular text-[12px]">VITE_CLERK_PUBLISHABLE_KEY</code> to <code className="font-mono-tabular text-[12px]">.env.local</code> to enable Clerk auth.
            </span>
          </div>
        )}
      </section>

      {/* Storage & Data Controls */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            {auth.isSignedIn && financeSyncStatus === 'loading'
              ? 'Loading finance data from Supabase…'
              : auth.isSignedIn && financeSyncStatus === 'error'
                ? 'Supabase finance sync failed'
                : storageMode.label}
          </h2>
          {financeSyncStatus === 'error' && financeSyncError && (
            <div className="mt-1 flex items-center gap-3">
              <p role="alert" className="text-[12px] text-[var(--negative)]">{financeSyncError}</p>
              <Button variant="secondary" size="sm" onClick={retryFinanceSync}>Retry sync</Button>
            </div>
          )}
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Export your recorded ledger as JSON or clear entries for the active {auth.isSignedIn ? 'Clerk account' : 'Guest session'}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={handleExportJson}>
            <Download className="w-4 h-4" strokeWidth={1.5} />
            Export JSON
          </Button>
          <Button variant="danger" onClick={() => setResetConfirmOpen(true)}>
            <RotateCcw className="w-4 h-4" strokeWidth={1.5} />
            Clear all data
          </Button>
        </div>
      </section>

      <ConfirmDialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        onConfirm={async () => {
          try {
            await resetDemoData();
            toast.success('Cleared ledger transactions, budgets, recurring records, goals, receipts, and uploaded documents');
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not clear finance data.');
          }
        }}
        title="Clear all ledger data"
        description={auth.isSignedIn
          ? 'This permanently deletes your transactions, budgets, category budgets, recurring rules and payment history, goals and contributions, receipts, receipt items, and uploaded financial documents. Your Clerk account, authentication, identity, and non-ledger preferences stay. Financial opening balance and budget targets are cleared.'
          : 'This clears the transactions, budgets, recurring rules and payment history, goals and contributions, and other ledger records in this guest browser. Account identity and authentication are not affected.'}
        confirmLabel="Clear ledger"
      />
    </div>
  );
}
