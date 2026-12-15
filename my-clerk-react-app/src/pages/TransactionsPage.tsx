import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  FileText,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAppAuth } from '../auth/useAppAuth';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
import { EmptyState } from '../components/shared/EmptyState';
import { TransactionFormModal } from '../components/shared/TransactionFormModal';
import { Button } from '../components/ui/Button';
import { getBudgetPeriod } from '../domain/financeCalculations';
import {
  CATEGORY_DOT_COLORS,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
} from '../domain/financeEngine';
import { formatFullDate, formatINR, formatShortDate } from '../domain/formatters';
import type { Category, Transaction } from '../domain/types';
import { useSupabase } from '../lib/supabase';
import { createTransactionDocumentUrl } from '../services/receiptService';
import { useFinanceStore } from '../store/useFinanceStore';

type TypeFilter = 'all' | 'income' | 'expense' | 'fixed' | 'variable';
type SortField = 'date' | 'amount' | 'merchant';

export function TransactionsPage() {
  const { state, deleteTransaction } = useFinanceStore();
  const auth = useAppAuth();
  const { supabase } = useSupabase();

  const budgetPeriodMode = state.preferences.budgetPeriodMode ?? (state.profile.cycleStartDay > 1 ? 'custom' : 'calendar');
  const activePeriod = useMemo(
    () => getBudgetPeriod(state.activeMonth, state.profile.cycleStartDay, budgetPeriodMode),
    [state.activeMonth, state.profile.cycleStartDay, budgetPeriodMode]
  );

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<Category | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [dateScope, setDateScope] = useState<'cycle' | 'all' | 'custom'>('cycle');
  const [customFromDate, setCustomFromDate] = useState<string | null>(null);
  const [customToDate, setCustomToDate] = useState<string | null>(null);
  const fromDate = customFromDate ?? activePeriod.startDate;
  const toDate = customToDate ?? activePeriod.endDate;
  const setFromDate = setCustomFromDate;
  const setToDate = setCustomToDate;
  const [sortBy, setSortBy] = useState<SortField>('date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [formOpen, setFormOpen] = useState(false);
  const [editingTxn, setEditingTxn] = useState<Transaction | null>(null);
  const [selectedTxn, setSelectedTxn] = useState<Transaction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.transactions
      .filter((t) => {
        if (dateScope === 'cycle' && (t.date < activePeriod.startDate || t.date > activePeriod.endDate)) {
          return false;
        }
        if (dateScope === 'custom') {
          if (fromDate && t.date < fromDate) return false;
          if (toDate && t.date > toDate) return false;
        }
        if (categoryFilter !== 'all' && t.category !== categoryFilter) {
          return false;
        }
        if (typeFilter === 'income' && t.type !== 'income') return false;
        if (typeFilter === 'expense' && t.type !== 'expense') return false;
        if (typeFilter === 'fixed' && (t.type !== 'expense' || t.expenseNature !== 'fixed')) {
          return false;
        }
        if (
          typeFilter === 'variable' &&
          (t.type !== 'expense' || t.expenseNature !== 'variable')
        ) {
          return false;
        }
        if (q) {
          const hay = `${t.merchant} ${t.notes ?? ''} ${t.paymentMethod} ${t.category} ${t.upiRef ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'date') cmp = a.date.localeCompare(b.date);
        if (sortBy === 'amount') cmp = a.amount - b.amount;
        if (sortBy === 'merchant') cmp = a.merchant.localeCompare(b.merchant);
        return sortOrder === 'asc' ? cmp : -cmp;
      });
  }, [
    state.transactions,
    activePeriod.startDate,
    activePeriod.endDate,
    search,
    categoryFilter,
    typeFilter,
    dateScope,
    fromDate,
    toDate,
    sortBy,
    sortOrder,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const summaryIncome = filtered
    .filter((t) => t.type === 'income')
    .reduce((s, t) => s + t.amount, 0);
  const summaryExpense = filtered
    .filter((t) => t.type === 'expense')
    .reduce((s, t) => s + t.amount, 0);

  const toggleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortOrder(field === 'merchant' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const controlClass =
    'h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]';

  return (
    <div className="space-y-6">
      {/* Toolbar & Filters */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-[var(--shadow-card)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
              strokeWidth={1.5}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search merchant, UPI app, or note"
              aria-label="Search transactions"
              className={`${controlClass} w-full pl-9`}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by type"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as TypeFilter);
                setPage(1);
              }}
              className={controlClass}
            >
              <option value="all">All types</option>
              <option value="expense">Expenses only</option>
              <option value="income">Income only</option>
              <option value="fixed">Fixed expenses</option>
              <option value="variable">Variable expenses</option>
            </select>

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as Category | 'all');
                setPage(1);
              }}
              className={controlClass}
            >
              <option value="all">All categories</option>
              <optgroup label="Expenses">
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={`exp-${cat}`} value={cat}>
                    {cat}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Income">
                {INCOME_CATEGORIES.filter((c) => c !== 'Miscellaneous').map((cat) => (
                  <option key={`inc-${cat}`} value={cat}>
                    {cat}
                  </option>
                ))}
              </optgroup>
            </select>

            <select
              aria-label="Filter by date range"
              value={dateScope}
              onChange={(e) => {
                setDateScope(e.target.value as 'cycle' | 'all' | 'custom');
                setPage(1);
              }}
              className={controlClass}
            >
              <option value="cycle">
                {budgetPeriodMode === 'custom' ? 'Active cycle' : 'This month'}
              </option>
              <option value="all">All dates</option>
              <option value="custom">Custom dates</option>
            </select>

            <Button
              variant="primary"
              size="md"
              onClick={() => {
                setEditingTxn(null);
                setFormOpen(true);
              }}
            >
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              New transaction
            </Button>
          </div>
        </div>

        {dateScope === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label className="text-[12px] text-[var(--text-secondary)]">
              From
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
                className={`${controlClass} ml-2 font-mono-tabular`}
              />
            </label>
            <label className="text-[12px] text-[var(--text-secondary)]">
              To
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
                className={`${controlClass} ml-2 font-mono-tabular`}
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-hairline)] text-[13px] text-[var(--text-secondary)]">
          <span>
            Showing{' '}
            <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
              {filtered.length}
            </span>{' '}
            entries
          </span>
          <div className="flex flex-wrap items-center gap-4 font-mono-tabular">
            <span>
              Inflow:{' '}
              <span className="font-medium text-[var(--positive)]">
                +{formatINR(summaryIncome)}
              </span>
            </span>
            <span>
              Outflow:{' '}
              <span className="font-medium text-[var(--text-primary)]">
                -{formatINR(summaryExpense)}
              </span>
            </span>
          </div>
        </div>
      </section>

      {/* Ledger Table */}
      {paginated.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={
            state.transactions.length === 0
              ? 'No transactions recorded yet'
              : 'No matching transactions'
          }
          description={
            state.transactions.length === 0
              ? 'Add your first income or expense entry to start tracking balances, budgets, and monthly projections.'
              : 'Try clearing your search or switching date filters to see other entries.'
          }
          action={
            state.transactions.length === 0 ? (
              <Button
                variant="primary"
                onClick={() => {
                  setEditingTxn(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="w-4 h-4" strokeWidth={1.5} />
                Add first transaction
              </Button>
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch('');
                  setCategoryFilter('all');
                  setTypeFilter('all');
                  setDateScope('all');
                }}
              >
                Clear filters
              </Button>
            )
          }
        />
      ) : (
        <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 text-[12px] font-medium text-[var(--text-muted)]">
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('date')}
                      className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Date
                      <ArrowDownUp className="w-3 h-3" strokeWidth={1.5} />
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('merchant')}
                      className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Merchant
                      <ArrowDownUp className="w-3 h-3" strokeWidth={1.5} />
                    </button>
                  </th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 hidden md:table-cell">Method</th>
                  <th className="py-3 px-4 hidden sm:table-cell">Kind</th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('amount')}
                      className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Amount
                      <ArrowDownUp className="w-3 h-3" strokeWidth={1.5} />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {paginated.map((txn) => (
                  <tr
                    key={txn.id}
                    onClick={() => setSelectedTxn(txn)}
                    className="hover:bg-[var(--bg-raised)]/50 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono-tabular text-[13px] text-[var(--text-secondary)] whitespace-nowrap">
                      {formatShortDate(txn.date)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-[14px] font-medium text-[var(--text-primary)]">
                        {txn.merchant}
                      </div>
                      {txn.notes && (
                        <div className="text-[12px] text-[var(--text-muted)] truncate max-w-[260px]">
                          {txn.notes}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            backgroundColor:
                              txn.type === 'income'
                                ? 'var(--positive)'
                                : CATEGORY_DOT_COLORS[txn.category],
                          }}
                        />
                        {txn.category}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[13px] text-[var(--text-secondary)] hidden md:table-cell whitespace-nowrap">
                      {txn.paymentMethod}
                    </td>
                    <td className="py-3 px-4 hidden sm:table-cell whitespace-nowrap">
                      <span className="rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        {txn.type === 'income'
                          ? 'Income'
                          : txn.expenseNature === 'fixed'
                            ? 'Fixed'
                            : 'Variable'}
                      </span>
                    </td>
                    <td
                      className="py-3 px-4 text-right font-mono-tabular text-[14px] font-medium whitespace-nowrap"
                      style={{
                        color:
                          txn.type === 'income'
                            ? 'var(--positive)'
                            : 'var(--text-primary)',
                      }}
                    >
                      {txn.type === 'income' ? '+' : '-'}
                      {formatINR(txn.amount)}
                    </td>
                    <td
                      className="py-3 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${txn.merchant}`}
                          onClick={() => {
                            setEditingTxn(txn);
                            setFormOpen(true);
                          }}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${txn.merchant}`}
                          onClick={() => setDeleteTarget(txn)}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--negative)] hover:bg-[var(--negative-soft)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">
            <span className="font-mono-tabular">
              Page {safePage} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
                <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
              </Button>
            </div>
          </div>
        </section>
      )}

      {/* Transaction Detail Slide-over Drawer */}
      {selectedTxn && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/35"
          role="dialog"
          aria-modal="true"
          aria-label="Transaction details"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelectedTxn(null);
          }}
        >
          <div className="w-full max-w-md h-full bg-[var(--bg-surface)] border-l border-[var(--border-hairline)] p-6 overflow-y-auto shadow-[var(--shadow-float)]">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--border-hairline)]">
              <div>
                <div className="text-[12px] text-[var(--text-muted)] font-mono-tabular">
                  {selectedTxn.id}
                </div>
                <h2 className="mt-1 text-[18px] font-medium text-[var(--text-primary)]">
                  {selectedTxn.merchant}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close detail drawer"
                onClick={() => setSelectedTxn(null)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] cursor-pointer"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="py-5 border-b border-[var(--border-hairline)]">
              <div className="text-[12px] text-[var(--text-muted)]">Amount</div>
              <div
                className="mt-1 text-[30px] font-medium font-mono-tabular"
                style={{
                  color:
                    selectedTxn.type === 'income'
                      ? 'var(--positive)'
                      : 'var(--text-primary)',
                }}
              >
                {selectedTxn.type === 'income' ? '+' : '-'}
                {formatINR(selectedTxn.amount)}
              </div>
            </div>

            <dl className="py-5 space-y-3 text-[13px] border-b border-[var(--border-hairline)]">
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Date</dt>
                <dd className="font-mono-tabular text-[var(--text-primary)]">
                  {formatFullDate(selectedTxn.date)}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Category</dt>
                <dd className="text-[var(--text-primary)]">{selectedTxn.category}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Payment method</dt>
                <dd className="text-[var(--text-primary)]">{selectedTxn.paymentMethod}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Classification</dt>
                <dd className="text-[var(--text-primary)]">
                  {selectedTxn.type === 'income'
                    ? 'Income'
                    : selectedTxn.expenseNature === 'fixed'
                      ? 'Fixed expense'
                      : 'Variable expense'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[var(--text-muted)]">Source</dt>
                <dd className="capitalize text-[var(--text-primary)]">{selectedTxn.source}</dd>
              </div>
              {selectedTxn.upiRef && (
                <div className="flex justify-between">
                  <dt className="text-[var(--text-muted)]">Reference ID</dt>
                  <dd className="font-mono-tabular text-[var(--text-primary)]">
                    {selectedTxn.upiRef}
                  </dd>
                </div>
              )}
            </dl>

            {selectedTxn.notes && (
              <div className="py-4 border-b border-[var(--border-hairline)]">
                <div className="text-[12px] text-[var(--text-muted)] mb-1">Notes</div>
                <p className="text-[13px] text-[var(--text-secondary)]">
                  {selectedTxn.notes}
                </p>
              </div>
            )}

            {selectedTxn.supportingDocs && selectedTxn.supportingDocs.length > 0 && (
              <div className="py-4 border-b border-[var(--border-hairline)]">
                <div className="text-[12px] text-[var(--text-muted)] mb-2">
                  Supporting proof ({selectedTxn.supportingDocs.length})
                </div>
                <div className="space-y-2">
                  {selectedTxn.supportingDocs.map((doc) => (
                    <div
                      key={doc.id}
                      className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/50 px-3 py-2 text-[12px] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-medium text-[var(--text-primary)] truncate">
                          {doc.label}
                        </div>
                        {doc.filePath && auth.isSignedIn && auth.userId && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const url = await createTransactionDocumentUrl(supabase, auth.userId!, doc.filePath!);
                                window.open(url, '_blank', 'noopener,noreferrer');
                              } catch (error) {
                                toast.error(error instanceof Error ? error.message : 'Could not open supporting document.');
                              }
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline shrink-0 cursor-pointer"
                          >
                            View file
                            <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                          </button>
                        )}
                      </div>
                      <div className="text-[var(--text-muted)] font-mono-tabular">
                        Attached {formatShortDate(doc.attachedAt)}
                        {doc.referenceId ? ` · ${doc.referenceId}` : ''}
                      </div>
                      {doc.items && doc.items.length > 0 && (
                        <ul className="pt-1 border-t border-[var(--border-hairline)] space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                          {doc.items.map((item, idx) => (
                            <li key={`${doc.id}-item-${idx}`} className="flex justify-between font-mono-tabular">
                              <span>{item.qty}x {item.name}</span>
                              <span>{formatINR(item.price)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-5 flex items-center gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={() => {
                  setEditingTxn(selectedTxn);
                  setSelectedTxn(null);
                  setFormOpen(true);
                }}
              >
                <Edit3 className="w-4 h-4" strokeWidth={1.5} />
                Edit
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setDeleteTarget(selectedTxn);
                  setSelectedTxn(null);
                }}
              >
                <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}

      <TransactionFormModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditingTxn(null);
        }}
        editingTransaction={editingTxn}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await deleteTransaction(deleteTarget.id);
            toast.success('Deleted ' + deleteTarget.merchant);
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not delete transaction.');
          }
        }}
        title="Delete transaction"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.merchant}" (${formatINR(deleteTarget.amount)}) from your ${auth.isSignedIn ? 'Supabase' : 'guest'} ledger? Dashboard totals and budgets will recalculate immediately.`
            : ''
        }
      />
    </div>
  );
}
