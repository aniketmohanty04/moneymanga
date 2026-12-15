import { Info } from 'lucide-react';

interface DemoBannerProps {
  label?: string;
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function DemoBanner({
  label = 'Demo ledger',
  detail,
  actionLabel,
  onAction,
}: DemoBannerProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-4 py-2.5 text-[13px]">
      <div className="flex items-center gap-2.5 text-[var(--text-secondary)]">
        <Info className="w-4 h-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
        <span>
          <span className="font-medium text-[var(--text-primary)]">{label}:</span>{' '}
          {detail}
        </span>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="text-[13px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
