import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import type { RunwayPoint } from '../../domain/financeEngine';
import { formatCompactINR, formatINR } from '../../domain/formatters';
import { ChartTooltip } from './ChartTooltip';

interface RunwayChartProps {
  data: RunwayPoint[];
  budgetCeiling: number;
  monthlyIncome?: number;
  savingsReserve?: number;
  daysElapsed: number;
  hasData?: boolean;
  hasVariableData?: boolean;
}

export function RunwayChart({
  data,
  budgetCeiling,
  monthlyIncome = 0,
  savingsReserve = 0,
  daysElapsed,
  hasData = true,
  hasVariableData = true,
}: RunwayChartProps) {
  const projectedFinal = data[data.length - 1]?.projectedCumulative ?? 0;
  const isOverrun = budgetCeiling > 0 && projectedFinal > budgetCeiling;

  return (
    <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
            Budget-cycle expense trajectory
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Confirmed fixed and variable expenses through cycle day {daysElapsed}; projections extend the variable-spending pace
          </p>
        </div>
        {hasData && (
          <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
              Actual expenses
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[2px] w-3 border-t-2 border-dashed" style={{ borderColor: 'var(--warning)' }} />
              Fixed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[2px] w-3 border-t-2" style={{ borderColor: 'var(--accent)' }} />
              Variable
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[2px] w-3 border-t-2 border-dashed border-[var(--text-muted)]" />
              Projected
            </span>
            {budgetCeiling > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-[1px] w-3 bg-[var(--warning)]" />
                Income available for expenses ({formatINR(budgetCeiling)})
              </span>
            )}
          </div>
        )}
      </div>

      {!hasData ? (
        <div className="mt-5 h-[290px] flex flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--border-hairline)] bg-[var(--bg-canvas)]/40 px-4 text-center">
          <BarChart3 className="w-5 h-5 text-[var(--text-muted)]" strokeWidth={1.5} />
          <p className="mt-2.5 text-[14px] font-medium text-[var(--text-primary)]">
            No spending trajectory yet
          </p>
          <p className="mt-1 max-w-sm text-[13px] text-[var(--text-secondary)]">
            No confirmed expenses are recorded in this budget period yet. The chart will include fixed and variable expenses once they are logged.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-5 h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data} margin={{ top: 10, right: 24, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="runwayActualFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.14} />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="var(--border-hairline)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={{ stroke: 'var(--border-hairline)' }}
                  interval={4}
                  padding={{ left: 6, right: 10 }}
                />
                <YAxis
                  tickFormatter={(val: number) => formatCompactINR(val)}
                  tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={58}
                />
                <Tooltip content={<ChartTooltip />} />
                {budgetCeiling > 0 && (
                  <ReferenceLine
                    y={budgetCeiling}
                    stroke="var(--warning)"
                    strokeDasharray="4 4"
                    strokeWidth={1.25}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="actualCumulative"
                  name="Actual spent"
                  stroke="var(--accent)"
                  strokeWidth={2.25}
                  fill="url(#runwayActualFill)"
                  connectNulls={false}
                  dot={false}
                  activeDot={{ r: 4, fill: 'var(--accent)' }}
                />
                <Line
                  type="monotone"
                  dataKey="fixedCumulative"
                  name="Fixed expenses"
                  stroke="var(--warning)"
                  strokeWidth={1.75}
                  dot={false}
                  connectNulls={false}
                />
                <Line
                  type="monotone"
                  dataKey="variableCumulative"
                  name="Variable expenses"
                  stroke="var(--accent)"
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls={false}
                />
                <Line
                  type="monotone"
                  dataKey="projectedCumulative"
                  name="Projected total expenses"
                  stroke="var(--text-muted)"
                  strokeWidth={1.75}
                  strokeDasharray="5 4"
                  dot={false}
                  connectNulls
                  activeDot={{ r: 4, fill: 'var(--text-secondary)' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {!hasVariableData && (
            <p className="mt-3 text-[12px] text-[var(--text-muted)]">
              No variable spending history yet. Fixed expenses remain visible; no variable-spending pace is projected.
            </p>
          )}

          <div className="mt-4 pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <span className="text-[var(--text-secondary)]">
              Cycle-end projection:{' '}
              <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                {formatINR(projectedFinal)}
              </span>
            </span>
            {budgetCeiling > 0 ? (
              <span
                className="font-medium"
                style={{ color: isOverrun ? 'var(--negative)' : 'var(--positive)' }}
              >
                {isOverrun
                  ? `Projected to exceed post-reserve income by ${formatINR(projectedFinal - budgetCeiling)}`
                  : `On track to finish ${formatINR(budgetCeiling - projectedFinal)} under post-reserve income`}
              </span>
            ) : monthlyIncome > 0 ? (
              <span className="text-[var(--text-muted)]">
                All period income ({formatINR(monthlyIncome)}) is allocated to planned savings reserve ({formatINR(savingsReserve)})
              </span>
            ) : (
              <span className="text-[var(--text-muted)]">
                No period income logged yet
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
