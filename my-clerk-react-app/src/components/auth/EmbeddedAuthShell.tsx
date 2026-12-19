import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ClerkLoading } from '@clerk/react';
import { ArrowLeft, Lock } from 'lucide-react';
import { useAppAuth } from '../../auth/useAppAuth';
import { readBrowserClerkConfig } from '../../auth/clerkConfig';

export function EmbeddedAuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const auth = useAppAuth();
  const clerkClientConfig = readBrowserClerkConfig();

  if (auth.isSignedIn) {
    return <Navigate to={clerkClientConfig.signInFallbackRedirectUrl} replace />;
  }

  return (
    <div className="mx-auto max-w-md py-4 sm:py-8 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-[24px] font-medium tracking-[-0.015em] text-[var(--text-primary)]">
            {title}
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            {subtitle}
          </p>
        </div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
          Guest ledger
        </Link>
      </div>

      {!auth.isClerkConfigured ? (
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] flex items-start gap-3 text-[13px] text-[var(--text-secondary)]">
          <Lock className="w-4 h-4 mt-0.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.5} />
          <div className="space-y-2">
            <p>
              Clerk publishable key is not configured in this environment. You can continue using MoneyManga in Guest mode with local browser storage.
            </p>
            <Link
              to="/"
              className="inline-block font-medium text-[var(--accent)] hover:underline"
            >
              Return to Dashboard
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <ClerkLoading>
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-center text-[13px] text-[var(--text-muted)] shadow-[var(--shadow-card)]">
              Initializing Clerk authentication…
            </div>
          </ClerkLoading>
          <div className="flex justify-center">
            {children}
          </div>
        </div>
      )}
    </div>
  );
}
