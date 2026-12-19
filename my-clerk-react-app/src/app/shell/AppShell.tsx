import React, { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight,
  BarChart3,
  CalendarClock,
  Compass,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MoreHorizontal,
  PiggyBank,
  Plus,
  ScanLine,
  Settings,
  Target,
  X,
} from 'lucide-react';
import { Show, UserButton } from '@clerk/react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { useAppAuth } from '../../auth/useAppAuth';
import { BrandMark } from '../../components/shared/BrandMark';
import { TransactionFormModal } from '../../components/shared/TransactionFormModal';
import { Button } from '../../components/ui/Button';
import { cn } from '../../components/ui/cn';
import { formatMonthLabel } from '../../domain/formatters';
import { useFinanceStore } from '../../store/useFinanceStore';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  badge?: string;
}

const PAGE_TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/analytics': 'Analytics',
  '/transactions': 'Transactions',
  '/budgets': 'Budgets',
  '/recurring': 'Recurring expenses',
  '/scanner': 'Smart scanner',
  '/advisor': 'Financial advisor',
  '/goals': 'Savings goals',
  '/settings': 'Settings',
};

function resolvePageTitle(pathname: string): string {
  if (pathname.startsWith('/sign-in')) return 'Sign in';
  if (pathname.startsWith('/sign-up')) return 'Create account';
  if (pathname.startsWith('/sso-callback')) return 'Completing sign-in';
  return PAGE_TITLES[pathname] ?? 'MoneyManga';
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { state, dashboardMetrics } = useFinanceStore();
  const auth = useAppAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const pendingRecurringCount = state.recurringExpenses.filter(
    (r) => r.status === 'confirmation_needed'
  ).length;

  const navGroups: Array<{ label: string; items: NavItem[] }> = [
    {
      label: 'Overview',
      items: [
        { to: '/', label: 'Dashboard', icon: LayoutDashboard },
        { to: '/analytics', label: 'Analytics', icon: BarChart3 },
      ],
    },
    {
      label: 'Money flow',
      items: [
        { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
        { to: '/budgets', label: 'Budgets', icon: PiggyBank },
        {
          to: '/recurring',
          label: 'Recurring',
          icon: CalendarClock,
          badge: pendingRecurringCount > 0 ? String(pendingRecurringCount) : undefined,
        },
      ],
    },
    {
      label: 'Tools',
      items: [
        { to: '/scanner', label: 'Smart scanner', icon: ScanLine },
        { to: '/advisor', label: 'Advisor', icon: Compass },
        { to: '/goals', label: 'Savings goals', icon: Target },
      ],
    },
  ];

  const currentTitle = resolvePageTitle(location.pathname);
  const monthLabel = dashboardMetrics.budgetPeriodMode === 'custom'
    ? dashboardMetrics.budgetPeriodLabel
    : formatMonthLabel(state.activeMonth);

  const renderNavContent = (onNavigate?: () => void, isDrawer = false) => (
    <div className="flex h-full flex-col">
      {/* Flat bespoke wordmark + passbook mark (no gradient/tile) */}
      <div className="flex h-[60px] items-center justify-between px-4 border-b border-[var(--border-hairline)]">
        <NavLink
          to="/"
          onClick={onNavigate}
          className="flex items-center gap-2.5 text-[var(--text-primary)]"
        >
          <BrandMark />
          <span className="font-editorial text-[19px] font-medium tracking-[-0.015em]">
            MoneyManga
          </span>
        </NavLink>
        <div className="flex items-center gap-2">
          <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
            {auth.isSignedIn ? 'Clerk' : 'Guest'}
          </span>
          {isDrawer && (
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={onNavigate}
              className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>

      {/* Grouped navigation */}
      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-3 py-4">
        {navGroups.map((group, groupIdx) => (
          <div key={group.label} className={groupIdx > 0 ? 'mt-6' : ''}>
            <div className="px-2.5 mb-2 text-[12px] font-medium text-[var(--text-muted)]">
              {group.label}
            </div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        cn(
                          'flex h-9 items-center justify-between rounded-[8px] px-2.5 text-[14px] transition-colors duration-150',
                          isActive
                            ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium border border-[var(--border-hairline)] shadow-[var(--shadow-card)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] border border-transparent'
                        )
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        <span className="flex w-4 items-center justify-center">
                          <Icon className="w-4 h-4" strokeWidth={1.5} />
                        </span>
                        <span>{item.label}</span>
                      </span>
                      {item.badge && (
                        <span
                          className="font-mono-tabular text-[11px] font-medium px-1.5 py-0.5 rounded-[5px]"
                          style={{
                            backgroundColor: 'var(--warning-soft)',
                            color: 'var(--warning)',
                          }}
                        >
                          {item.badge}
                        </span>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer utility */}
      <div className="border-t border-[var(--border-hairline)] p-3 space-y-2">
        <NavLink
          to="/settings"
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'flex h-9 items-center gap-2.5 rounded-[8px] px-2.5 text-[14px] transition-colors',
              isActive
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium border border-[var(--border-hairline)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]'
            )
          }
        >
          <span className="flex w-4 items-center justify-center">
            <Settings className="w-4 h-4" strokeWidth={1.5} />
          </span>
          <span>Settings</span>
        </NavLink>

        <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                {auth.isSignedIn ? auth.displayName : state.profile.name}
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                {auth.modeLabel}
              </div>
            </div>
            {auth.isClerkConfigured ? (
              <Show when="signed-in">
                <UserButton userProfileMode="modal" />
              </Show>
            ) : null}
          </div>

          {auth.isClerkConfigured && (
            auth.isClerkLoaded ? (
              <>
                <Show when="signed-in">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await auth.signOut();
                        toast.success('Signed out');
                        onNavigate?.();
                      } catch {
                        toast.error('Could not sign out right now');
                      }
                    }}
                    className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/60 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-raised)] transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Log out
                  </button>
                </Show>
                <Show when="signed-out">
                  <Link
                    to="/sign-in"
                    onClick={onNavigate}
                    className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/60 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-raised)] transition-colors"
                  >
                    <LogIn className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Sign in
                  </Link>
                </Show>
              </>
            ) : (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/60 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" strokeWidth={1.5} />
                Sign in (Reload auth)
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] sticky top-0 h-screen">
        {renderNavContent()}
      </aside>

      {/* Mobile / Tablet Slide-over Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-[272px] max-w-[85vw] h-full bg-[var(--bg-sidebar)] border-r border-[var(--border-hairline)]">
            {renderNavContent(() => setMobileMenuOpen(false), true)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Context Header */}
        <header className="sticky top-0 z-30 h-[60px] border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 backdrop-blur-sm">
          <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] cursor-pointer"
              >
                <Menu className="w-4 h-4" strokeWidth={1.5} />
              </button>
              <div className="flex items-baseline gap-3 min-w-0">
                <h1 className="font-editorial truncate text-[22px] sm:text-[24px] font-medium tracking-[-0.015em] text-[var(--text-primary)]">
                  {currentTitle}
                </h1>
                <span className="hidden sm:inline-block font-mono-tabular text-[12px] text-[var(--text-muted)]">
                  {monthLabel}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {auth.isSignedIn && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    try {
                      await auth.signOut();
                      toast.success('Signed out');
                    } catch {
                      toast.error('Could not sign out right now');
                    }
                  }}
                >
                  <LogOut className="w-4 h-4" strokeWidth={1.5} />
                  <span className="hidden sm:inline">Log out</span>
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate('/scanner')}
                className="hidden sm:inline-flex"
              >
                <ScanLine className="w-4 h-4" strokeWidth={1.5} />
                Scan slip
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setQuickAddOpen(true)}
              >
                <Plus className="w-4 h-4" strokeWidth={1.5} />
                <span>Add entry</span>
              </Button>
            </div>
          </div>
        </header>

        {/* Page Body with restrained motion entrance */}
        <main className="flex-1 mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 pb-24 lg:pb-10">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            {children}
          </motion.div>
        </main>
      </div>

      {/* Mobile Bottom Quick Nav */}
      <nav
        aria-label="Mobile quick navigation"
        className="fixed bottom-0 inset-x-0 z-30 lg:hidden border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]"
      >
        <div className="grid grid-cols-5 h-16">
          {[
            { to: '/', label: 'Home', icon: LayoutDashboard },
            { to: '/transactions', label: 'Ledger', icon: ArrowLeftRight },
            { to: '/scanner', label: 'Scan', icon: ScanLine },
            { to: '/budgets', label: 'Budgets', icon: PiggyBank },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex flex-col items-center justify-center gap-1 text-[11px]',
                    isActive
                      ? 'text-[var(--accent)] font-medium'
                      : 'text-[var(--text-muted)]'
                  )
                }
              >
                <Icon className="w-4 h-4" strokeWidth={1.5} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center gap-1 text-[11px] text-[var(--text-muted)] cursor-pointer"
          >
            <MoreHorizontal className="w-4 h-4" strokeWidth={1.5} />
            <span>More</span>
          </button>
        </div>
      </nav>

      <TransactionFormModal
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
      />
    </div>
  );
}
