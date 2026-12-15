import { formatINR } from '../../domain/formatters';

interface TooltipPayloadItem {
  name?: string;
  value?: number | string | null;
  color?: string;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string;
}

export function ChartTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  const validItems = payload.filter(
    (entry) => entry.value !== null && entry.value !== undefined
  );
  if (validItems.length === 0) return null;

  return (
    <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 shadow-[var(--shadow-float)]">
      <div className="text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
        {label}
      </div>
      <div className="space-y-1">
        {validItems.map((entry, idx) => (
          <div
            key={`${entry.name ?? idx}`}
            className="flex items-center justify-between gap-4 text-[12px]"
          >
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: entry.color || 'var(--accent)' }}
              />
              {entry.name}
            </span>
            <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
              {typeof entry.value === 'number' ? formatINR(entry.value) : entry.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
