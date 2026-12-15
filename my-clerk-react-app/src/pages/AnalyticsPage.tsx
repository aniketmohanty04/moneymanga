import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { ChartTooltip } from '../components/charts/ChartTooltip';
import { EmptyState } from '../components/shared/EmptyState';
import { formatCompactINR, formatINR } from '../domain/formatters';
import { useFinanceStore } from '../store/useFinanceStore';

export function AnalyticsPage() {
  const { state, analytics, dashboardMetrics } = useFinanceStore();

  if (state.transactions.length === 0) {
    return (
      <EmptyState
        icon={BarChart3}
        title="No analytics data yet"
        description="Log income and expense entries to view monthly trends, fixed vs. variable ratios, weekly cadence, and category shares."
      />
    );
  }

  const fixedItem = analytics.fixedVsVariable[0];
  const variableItem = analytics.fixedVsVariable[1];

  return (
    <div className="space-y-7">
      {/* Ruled Analytical Summary Strip on paper canvas */}
      <section className="border-y border-[var(--border-strong)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)]">
        <div className="py-5 sm:pr-5">
          <div className="text-[12px] text-[var(--text-muted)]">
            Active cycle spend
          </div>
          <div className="mt-1.5 font-mono-tabular text-[24px] font-medium text-[var(--text-primary)]">
            {formatINR(analytics.currentVsPrevious.currentSpend)}
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-secondary)]">
            {analytics.currentVsPrevious.previousSpend > 0
              ? `vs ${formatINR(analytics.currentVsPrevious.previousSpend)} prior month`
              : dashboardMetrics.budgetPeriodLabel}
          </div>
        </div>

        <div className="py-5 sm:px-5">
          <div className="text-[12px] text-[var(--text-muted)]">
            Fixed vs variable split
          </div>
          <div className="mt-1.5 font-mono-tabular text-[24px] font-medium text-[var(--text-primary)]">
            {fixedItem.sharePct}% / {variableItem.sharePct}%
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-secondary)] font-mono-tabular">
            {formatINR(fixedItem.amount)} fixed · {formatINR(variableItem.amount)} variable
          </div>
        </div>

        <div className="py-5 sm:px-5">
          <div className="text-[12px] text-[var(--text-muted)]">
            Budget utilization
          </div>
          <div className="mt-1.5 font-mono-tabular text-[24px] font-medium text-[var(--text-primary)]">
            {dashboardMetrics.budgetUtilizationPct === null
              ? '—'
              : `${dashboardMetrics.budgetConsumedPct}%`}
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-secondary)]">
            of {formatINR(dashboardMetrics.monthlyBudgetCap)} spendable budget
          </div>
        </div>

        <div className="py-5 sm:pl-5">
          <div className="text-[12px] text-[var(--text-muted)]">
            Net savings rate (cycle)
          </div>
          <div
            className="mt-1.5 font-mono-tabular text-[24px] font-medium"
            style={{
              color:
                analytics.currentVsPrevious.currentSavingsRate >= 0
                  ? 'var(--positive)'
                  : 'var(--negative)',
            }}
          >
            {analytics.currentVsPrevious.currentSavingsRate}%
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-secondary)] font-mono-tabular">
            {formatINR(dashboardMetrics.remainingBudget)} retained so far
          </div>
        </div>
      </section>

      {/* Dominant Chart: Income vs Expenditure across months */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
              Income versus expenditure
            </h2>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              Monthly inflow and outflow across your recorded ledger
            </p>
          </div>
          <div className="flex items-center gap-4 text-[12px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--bg-subtle)] border border-[var(--border-strong)]" />
              Income
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--accent)]" />
              Expenditure
            </span>
          </div>
        </div>

        <div className="mt-5 h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={analytics.monthlySeries}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                stroke="var(--border-hairline)"
                strokeDasharray="3 3"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                tickLine={false}
                axisLine={{ stroke: 'var(--border-hairline)' }}
              />
              <YAxis
                tickFormatter={(v: number) => formatCompactINR(v)}
                tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={56}
              />
              <Tooltip content={<ChartTooltip />} />
              <Bar
                dataKey="income"
                name="Income"
                fill="var(--bg-subtle)"
                stroke="var(--border-strong)"
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
              />
              <Bar
                dataKey="expenditure"
                name="Expenditure"
                fill="var(--accent)"
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Secondary Row: Weekly Cadence + Category Share List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        <section className="lg:col-span-7 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Weekly spending pattern
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Cumulative spend by day of week across your recorded transactions
          </p>
          <div className="mt-4 h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.weeklyPattern}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid
                  stroke="var(--border-hairline)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="day"
                  tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                  tickLine={false}
                  axisLine={{ stroke: 'var(--border-hairline)' }}
                />
                <YAxis
                  tickFormatter={(v: number) => formatCompactINR(v)}
                  tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={52}
                />
                <Tooltip content={<ChartTooltip />} />
                <Bar
                  dataKey="amount"
                  name="Total spend"
                  fill="var(--accent)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={32}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-5 pt-1">
          <div className="pb-2.5 border-b border-[var(--border-strong)]">
            <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
              Category-wise share
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
              Ranked by rupee outflow in {dashboardMetrics.budgetPeriodLabel}
            </p>
          </div>
          {analytics.categoryTotals.length === 0 ? (
            <p className="py-6 text-[13px] text-[var(--text-muted)]">
              No expense entries logged in this budget cycle yet.
            </p>
          ) : (
            <div className="mt-4 space-y-3.5">
              {analytics.categoryTotals.map((cat, idx) => (
                <div key={cat.category}>
                  <div className="flex items-center justify-between text-[13px] mb-1">
                    <span className="text-[var(--text-primary)]">{cat.category}</span>
                    <span className="font-mono-tabular text-[12px] text-[var(--text-secondary)]">
                      <span className="font-medium text-[var(--text-primary)]">
                        {formatINR(cat.amount)}
                      </span>{' '}
                      ({cat.sharePct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--bg-raised)] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${cat.sharePct}%`,
                        backgroundColor:
                          idx === 0 ? 'var(--accent)' : 'var(--text-secondary)',
                        opacity: idx === 0 ? 1 : 0.65,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Savings Trend Line */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
        <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
          Monthly net savings trend
        </h2>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
          Surplus retained each month (Income minus Expenditure)
        </p>
        <div className="mt-4 h-[210px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={analytics.monthlySeries}
              margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                stroke="var(--border-hairline)"
                strokeDasharray="3 3"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fill: 'var(--text-muted)', fontSize: 12 }}
                tickLine={false}
                axisLine={{ stroke: 'var(--border-hairline)' }}
              />
              <YAxis
                tickFormatter={(v: number) => formatCompactINR(v)}
                tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                width={56}
              />
              <Tooltip content={<ChartTooltip />} />
              <Line
                type="monotone"
                dataKey="savings"
                name="Net savings"
                stroke="var(--positive)"
                strokeWidth={2.25}
                dot={{ r: 4, fill: 'var(--positive)' }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
