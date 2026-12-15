import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Compass,
  FileText,
  PiggyBank,
  RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import { useState } from 'react';
import { RunwayChart } from '../components/charts/RunwayChart';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { CATEGORY_DOT_COLORS } from '../domain/financeEngine';
import { formatINR, formatShortDate } from '../domain/formatters';
import { useStorageMode } from '../services/financeService';
import { useFinanceStore } from '../store/useFinanceStore';

export function DashboardPage() {
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const {
    state,
    dashboardMetrics,
    advisorReport,
    hasGuestDataToImport,
    isGuestImporting,
    importGuestData,
    resetDemoData,
  } = useFinanceStore();
  const storageMode = useStorageMode();

  const calendarPct = Math.round(
    (dashboardMetrics.daysElapsed / dashboardMetrics.daysInMonth) * 100
  );

  const monthTxns = dashboardMetrics.periodTransactions;

  const recentTransactions = [...monthTxns]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);

  const pendingRecurring = state.recurringExpenses.filter(
    (r) => r.status === 'confirmation_needed'
  );

  const upcomingRecurring = state.recurringExpenses
    .filter((r) => r.status === 'active' || r.status === 'confirmation_needed')
    .sort((a, b) => a.nextPaymentDate.localeCompare(b.nextPaymentDate))
    .slice(0, 4);

  return (
    <div className="space-y-7">
      {/* Editorial context line directly on paper canvas */}
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <p className="text-[14px] text-[var(--text-secondary)]">
          {monthTxns.length === 0 ? (
            'Your ledger is empty. Add your monthly income, opening balance, or first expense using "Add entry" above.'
          ) : dashboardMetrics.budgetCondition === 'insufficient_income_to_cover_fixed' ? (
            <>
              Period income is short of fixed expenses by{' '}
              <span className="font-mono-tabular font-medium text-[var(--negative)]">
                {formatINR(dashboardMetrics.fixedExpenditure - dashboardMetrics.monthlyIncome)}
              </span>
              . Variable expenses are tracked separately.
            </>
          ) : dashboardMetrics.budgetCondition === 'savings_reserve_exceeds_post_fixed_income' ? (
            <>Your planned savings reserve is higher than the income left after fixed expenses.</>
          ) : dashboardMetrics.budgetCondition === 'variable_expenses_exceed_remaining_spendable' ? (
            <>
              Variable expenses exceed the remaining spendable budget by{' '}
              <span className="font-mono-tabular font-medium text-[var(--negative)]">
                {formatINR(dashboardMetrics.variableExpenditure - Math.max(0, dashboardMetrics.monthlyBudgetCap))}
              </span>.
            </>
          ) : dashboardMetrics.budgetCondition === 'projected_spending_exceeds_budget' ? (
            <>
              At the current variable spending pace, projected spending exceeds the budget by{' '}
              <span className="font-mono-tabular font-medium text-[var(--negative)]">
                {formatINR(dashboardMetrics.projectedVariableExpenses - dashboardMetrics.monthlyBudgetCap)}
              </span>.
            </>
          ) : dashboardMetrics.remainingBudget >= 0 ? (
            <>
              You have{' '}
              <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                {formatINR(dashboardMetrics.remainingBudget)}
              </span>{' '}
              left in this budget cycle after fixed expenses and your planned savings across{' '}
              <span className="font-mono-tabular text-[var(--text-primary)]">
                {dashboardMetrics.daysRemaining}
              </span>{' '}
              remaining days.
            </>
          ) : <>Your selected budget period has no spendable budget remaining.</>}
        </p>
        <div className="flex items-center gap-3 text-[12px] text-[var(--text-muted)]">
          <span>{storageMode.label}</span>
          {hasGuestDataToImport && (
            <button
              type="button"
              disabled={isGuestImporting}
              onClick={async () => {
                try {
                  const result = await importGuestData();
                  if (result === 'imported') toast.success('Imported guest ledger entries into your Clerk account');
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : 'Guest import failed.');
                }
              }}
              className="text-[var(--accent)] hover:underline cursor-pointer"
            >
              {isGuestImporting ? 'Importing…' : 'Import guest data'}
            </button>
          )}
          {state.transactions.length > 0 ||
          state.budgets.length > 0 ||
          state.recurringExpenses.length > 0 ||
          state.savingsGoals.length > 0 ? (
            <button
              type="button"
              onClick={() => setResetConfirmOpen(true)}
              className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
              Clear all
            </button>
          ) : null}
        </div>
      </div>
      <p className="-mt-5 text-[12px] text-[var(--text-muted)]">
        Budget period: {dashboardMetrics.budgetPeriodLabel}
      </p>

      <ConfirmDialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        onConfirm={async () => {
          try {
            await resetDemoData();
            toast.success('Cleared all ledger data');
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not clear finance data.');
          }
        }}
        title="Clear all ledger data"
        description="This permanently deletes your transactions, budgets, category budgets, recurring rules and payment history, goals and contributions, receipts, receipt items, and uploaded financial documents. Your Clerk account, authentication, identity, and non-ledger preferences stay. Financial opening balance and budget targets are cleared."
        confirmLabel="Clear ledger"
      />

      {/* Ruled Passbook Ledger Strip directly on the paper canvas */}
      <section
        aria-label="Monthly financial summary"
        className="border-y border-[var(--border-strong)]"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)]">
          <div className="py-5 sm:pr-5">
            <div className="text-[13px] text-[var(--text-secondary)]">
              Available balance
            </div>
            <div className="mt-2 text-[28px] leading-none font-medium tracking-[-0.02em] font-mono-tabular text-[var(--text-primary)]">
              {formatINR(dashboardMetrics.availableBalance)}
            </div>
            <div className="mt-2.5 text-[12px] text-[var(--text-muted)]">
              Opening {formatINR(state.profile.openingBalance)} + cycle net
            </div>
          </div>

          <div className="py-5 sm:px-5">
            <div className="text-[13px] text-[var(--text-secondary)]">
              Budget-cycle expenditure
            </div>
            <div className="mt-2 text-[28px] leading-none font-medium tracking-[-0.02em] font-mono-tabular text-[var(--text-primary)]">
              {formatINR(dashboardMetrics.monthlyExpenditure)}
            </div>
            <div className="mt-2.5 text-[12px] text-[var(--text-muted)]">
              Income {formatINR(dashboardMetrics.monthlyIncome)} · Spendable budget{' '}
              <span className="font-mono-tabular">{formatINR(dashboardMetrics.monthlyBudgetCap)}</span>
            </div>
          </div>

          <div className="py-5 sm:px-5">
            <div className="text-[13px] text-[var(--text-secondary)]">
              Remaining budget
            </div>
            <div
              className="mt-2 text-[28px] leading-none font-medium tracking-[-0.02em] font-mono-tabular"
              style={{
                color:
                  dashboardMetrics.remainingBudget < 0
                    ? 'var(--negative)'
                    : 'var(--text-primary)',
              }}
            >
              {formatINR(dashboardMetrics.remainingBudget)}
            </div>
            <div className="mt-2.5 text-[12px] text-[var(--text-muted)]">
              Fixed {formatINR(dashboardMetrics.fixedExpenditure)} · Variable{' '}
              {formatINR(dashboardMetrics.variableExpenditure)} · Savings reserve{' '}
              {formatINR(dashboardMetrics.savingsReserve)}
              {dashboardMetrics.budgetCondition === 'savings_reserve_exceeds_post_fixed_income' && (
                <>
                  {' '}·{' '}
                  <Link to="/settings" className="text-[var(--accent)] hover:underline">
                    Adjust reserve
                  </Link>
                </>
              )}
            </div>
          </div>

          <div className="py-5 sm:pl-5">
            <div className="flex items-center justify-between text-[13px] text-[var(--text-secondary)]">
              <span>Daily safe-to-spend</span>
              <span className="font-mono-tabular text-[12px] text-[var(--accent)] font-medium">
                {dashboardMetrics.daysRemaining}d left
              </span>
            </div>
            <div className="mt-2 text-[28px] leading-none font-medium tracking-[-0.02em] font-mono-tabular text-[var(--accent)]">
              {formatINR(dashboardMetrics.dailySafeToSpend)}
            </div>
            <div className="mt-2.5 text-[12px] text-[var(--text-muted)]">
              Per-day allowance · cycle ends {dashboardMetrics.budgetPeriodEndLabel}
            </div>
          </div>
        </div>

        {/* Signature Passbook Pace Bar */}
        <div className="border-t border-[var(--border-hairline)] py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-[12px] text-[var(--text-secondary)]">
            <span>
              Budget cycle elapsed:{' '}
              <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                {calendarPct}%
              </span>{' '}
              (Day {dashboardMetrics.daysElapsed} of {dashboardMetrics.daysInMonth})
            </span>
            <span className="text-[var(--border-strong)]">·</span>
            <span>
              Variable budget used:{' '}
              <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                {dashboardMetrics.budgetUtilizationPct === null
                  ? '—'
                  : `${dashboardMetrics.budgetConsumedPct}%`}
              </span>
            </span>
          </div>
          <div className="text-[12px] text-[var(--text-secondary)]">
            Projected variable spend {formatINR(dashboardMetrics.projectedVariableExpenses)} ·{' '}
            {dashboardMetrics.projectedUtilizationPct === null
              ? 'No positive spendable budget'
              : `${dashboardMetrics.projectedUtilizationPct.toFixed(1)}% — ${dashboardMetrics.projectedBudgetStatus}`}
          </div>
          <div className="relative h-1.5 w-full sm:w-64 rounded-full bg-[var(--bg-raised)] overflow-hidden">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${Math.min(100, dashboardMetrics.budgetConsumedPct)}%`,
                backgroundColor:
                  dashboardMetrics.budgetConsumedPct > 90
                    ? 'var(--negative)'
                    : 'var(--accent)',
              }}
            />
            <div
              title={`Today (Day ${dashboardMetrics.daysElapsed})`}
              className="absolute top-0 bottom-0 w-[2px] bg-[var(--text-primary)]"
              style={{ left: `${calendarPct}%` }}
            />
          </div>
        </div>
      </section>

      {/* Primary Visual Band: Elevated Runway Chart Sheet (2/3) + Ruled Margin Notes (1/3) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        <div className="lg:col-span-8">
          <RunwayChart
            data={dashboardMetrics.runwaySeries}
            budgetCeiling={dashboardMetrics.expenseBudgetCap}
            monthlyIncome={dashboardMetrics.monthlyIncome}
            savingsReserve={dashboardMetrics.savingsReserve}
            daysElapsed={dashboardMetrics.daysElapsed}
            hasData={dashboardMetrics.monthlyExpenditure > 0}
            hasVariableData={dashboardMetrics.hasVariableSpendingHistory}
          />
        </div>

        <aside className="lg:col-span-4 space-y-6">
          {(dashboardMetrics.warnings.length > 0 || pendingRecurring.length > 0) && (
            <div>
              <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border-strong)]">
                <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
                  Needs attention
                </h2>
                <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                  {dashboardMetrics.warnings.length + pendingRecurring.length} items
                </span>
              </div>

              <div className="divide-y divide-[var(--border-hairline)]">
                {pendingRecurring.map((rec) => (
                  <Link
                    key={rec.id}
                    to="/recurring"
                    className="block py-3 hover:bg-[var(--bg-raised)]/40 transition-colors"
                  >
                    <div className="flex items-start gap-2.5">
                      <CalendarClock
                        className="w-4 h-4 mt-0.5 shrink-0"
                        style={{ color: 'var(--warning)' }}
                        strokeWidth={1.5}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {rec.merchant} charged{' '}
                          {formatINR(rec.pendingAmountChange?.detectedAmount ?? 0)}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                          Expected {formatINR(rec.expectedAmount)}. Confirm new baseline →
                        </div>
                      </div>
                    </div>
                  </Link>
                ))}

                {dashboardMetrics.warnings.slice(0, 3).map((warn) => (
                  <Link
                    key={warn.budgetId}
                    to="/budgets"
                    className="flex items-center justify-between gap-3 py-3 hover:bg-[var(--bg-raised)]/40 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AlertCircle
                        className="w-4 h-4 shrink-0"
                        style={{
                          color:
                            warn.status === 'exceeded'
                              ? 'var(--negative)'
                              : 'var(--warning)',
                        }}
                        strokeWidth={1.5}
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                          {warn.category}{' '}
                          {warn.status === 'exceeded'
                            ? 'over budget'
                            : warn.percentUsed === 100
                              ? 'at full limit'
                              : 'approaching limit'}
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)] font-mono-tabular">
                          {formatINR(warn.spent)} / {formatINR(warn.limit)}
                        </div>
                      </div>
                    </div>
                    <span
                      className="font-mono-tabular text-[12px] font-medium"
                      style={{
                        color:
                          warn.status === 'exceeded'
                            ? 'var(--negative)'
                            : 'var(--warning)',
                      }}
                    >
                      {warn.percentUsed}%
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Category breakdown on ruled paper */}
          <div>
            <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border-strong)]">
              <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
                Category pace
              </h2>
              <Link
                to="/budgets"
                className="inline-flex items-center gap-1 text-[12px] text-[var(--accent)] hover:underline"
              >
                Manage budgets
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
              </Link>
            </div>
            {dashboardMetrics.categoryProgress.length === 0 ? (
              <div className="py-6 text-[13px] text-[var(--text-muted)] flex items-center gap-2.5">
                <PiggyBank className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span>
                  No category budgets configured yet.{' '}
                  <Link to="/budgets" className="text-[var(--accent)] hover:underline">
                    Set a limit
                  </Link>
                </span>
              </div>
            ) : (
              <div className="pt-3.5 space-y-3.5">
                {dashboardMetrics.categoryProgress.slice(0, 6).map((item) => (
                  <div key={item.budgetId}>
                    <div className="flex items-center justify-between text-[13px] mb-1.5">
                      <span className="flex items-center gap-2 text-[var(--text-primary)]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            backgroundColor: CATEGORY_DOT_COLORS[item.category],
                          }}
                        />
                        {item.category}
                      </span>
                      <span className="font-mono-tabular text-[12px] text-[var(--text-secondary)]">
                        <span className="text-[var(--text-primary)] font-medium">
                          {formatINR(item.spent)}
                        </span>{' '}
                        / {formatINR(item.limit)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[var(--bg-raised)] overflow-hidden">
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
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Lower Band: Recent Transactions Ledger Sheet + Forecast & Recurring */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        <section className="lg:col-span-7 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-hairline)]">
            <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
              Recent transactions
            </h2>
            <Link
              to="/transactions"
              className="inline-flex items-center gap-1 text-[13px] text-[var(--accent)] hover:underline"
            >
              View ledger
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
            </Link>
          </div>
          {recentTransactions.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <FileText
                className="w-5 h-5 mx-auto text-[var(--text-muted)]"
                strokeWidth={1.5}
              />
              <p className="mt-2.5 text-[13px] text-[var(--text-secondary)]">
                No transactions logged this month yet. Use{' '}
                <span className="font-medium text-[var(--text-primary)]">Add entry</span>{' '}
                or{' '}
                <Link to="/scanner" className="text-[var(--accent)] hover:underline">
                  Smart scanner
                </Link>{' '}
                to log your first entry.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {recentTransactions.map((txn) => (
                <div
                  key={txn.id}
                  className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-[var(--bg-raised)]/40 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{
                        backgroundColor:
                          txn.type === 'income'
                            ? 'var(--positive)'
                            : CATEGORY_DOT_COLORS[txn.category],
                      }}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[14px] font-medium text-[var(--text-primary)]">
                        {txn.merchant}
                      </div>
                      <div className="truncate text-[12px] text-[var(--text-muted)]">
                        {txn.category} · {txn.paymentMethod} ·{' '}
                        <span className="font-mono-tabular">
                          {formatShortDate(txn.date)}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div
                    className="font-mono-tabular text-[14px] font-medium shrink-0"
                    style={{
                      color:
                        txn.type === 'income'
                          ? 'var(--positive)'
                          : 'var(--text-primary)',
                    }}
                  >
                    {txn.type === 'income' ? '+' : '-'}
                    {formatINR(txn.amount)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="lg:col-span-5 space-y-6">
          {/* Spending Prediction Summary */}
          <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Spending projection
                </h2>
              </div>
              <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                Rule-based
              </span>
            </div>

            {advisorReport.hasData ? (
              <>
                <div className="mt-4 grid grid-cols-2 gap-3 border-y border-[var(--border-hairline)] py-3.5">
                  <div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      Overrun risk
                    </div>
                    <div className="mt-1 font-mono-tabular text-[20px] font-medium text-[var(--text-primary)]">
                      {advisorReport.overrunProbabilityPct === null
                        ? 'Insufficient history'
                        : <>{advisorReport.overrunProbabilityPct}%{' '}
                          <span className="text-[12px] font-normal text-[var(--text-secondary)]">
                            ({advisorReport.riskLevel})
                          </span></>}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      Safe daily target
                    </div>
                    <div className="mt-1 font-mono-tabular text-[20px] font-medium text-[var(--positive)]">
                      {formatINR(advisorReport.dailyRecommendation)}
                    </div>
                  </div>
                </div>
                <p className="mt-3 text-[13px] text-[var(--text-secondary)] leading-relaxed">
                  {advisorReport.contributingFactors[1]}
                </p>
              </>
            ) : (
              <p className="mt-3 text-[13px] text-[var(--text-secondary)] leading-relaxed">
                No transactions logged yet. Predictions are computed deterministically from your daily spend rate once entries are added.
              </p>
            )}

            <div className="mt-3 flex items-center justify-between">
              <span className="text-[12px] text-[var(--text-muted)]">
                {advisorReport.confidenceLabel}
              </span>
              <Link
                to="/advisor"
                className="inline-flex items-center gap-1 text-[13px] text-[var(--accent)] hover:underline"
              >
                Open advisor
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
              </Link>
            </div>
          </section>

          {/* Upcoming Recurring Payments */}
          <section className="pt-1">
            <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border-strong)]">
              <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
                Upcoming recurring
              </h2>
              <Link
                to="/recurring"
                className="inline-flex items-center gap-1 text-[12px] text-[var(--accent)] hover:underline"
              >
                Manage
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
              </Link>
            </div>
            {upcomingRecurring.length === 0 ? (
              <div className="py-5 text-[13px] text-[var(--text-muted)]">
                No recurring bills scheduled.{' '}
                <Link to="/recurring" className="text-[var(--accent)] hover:underline">
                  Add recurring bill
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {upcomingRecurring.map((rec) => (
                  <div
                    key={rec.id}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                          {rec.merchant}
                        </span>
                        {rec.status === 'confirmation_needed' ? (
                          <span
                            className="rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: 'var(--warning-soft)',
                              color: 'var(--warning)',
                            }}
                          >
                            Verify
                          </span>
                        ) : (
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-[var(--positive)] shrink-0"
                            strokeWidth={1.5}
                          />
                        )}
                      </div>
                      <div className="text-[12px] text-[var(--text-muted)] font-mono-tabular">
                        Next: {formatShortDate(rec.nextPaymentDate)} · {rec.frequency}
                      </div>
                    </div>
                    <div className="font-mono-tabular text-[13px] font-medium text-[var(--text-primary)] shrink-0">
                      {formatINR(rec.expectedAmount)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
