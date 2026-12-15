import { useEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useAppAuth } from '../../auth/useAppAuth';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../../domain/financeEngine';
import type { Category, PaymentMethod, Transaction } from '../../domain/types';
import { detectPossibleDuplicate, type DuplicateMatch } from '../../domain/duplicateDetector';
import { getLocalIsoDate } from '../../domain/financeCalculations';
import { isValidIsoDate } from '../../domain/recurringCalculations.ts';
import { useFinanceStore } from '../../store/useFinanceStore';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const PAYMENT_METHODS: PaymentMethod[] = [
  'UPI - PhonePe',
  'UPI - GPay',
  'UPI - Paytm',
  'Debit Card',
  'Bank Transfer',
  'Cash',
];

const ALL_CATEGORY_VALUES = [
  'Food',
  'Fuel',
  'Laundry',
  'Rent',
  'Entertainment',
  'Shopping',
  'Education',
  'Miscellaneous',
  'Allowance',
  'Salary',
  'Friend',
  'Scholarship',
  'Freelance',
  'Refund',
] as const;

const transactionSchema = z.object({
  type: z.enum(['income', 'expense']),
  expenseNature: z.enum(['fixed', 'variable']).optional(),
  merchant: z.string().trim().min(2, 'Enter a merchant or source name'),
  amount: z
    .number({ message: 'Enter a valid amount' })
    .positive('Amount must be greater than ₹0')
    .max(500000, 'Amount exceeds single-entry limit'),
  date: z.string().refine(isValidIsoDate, 'Choose a valid calendar date'),
  category: z.enum(ALL_CATEGORY_VALUES),
  paymentMethod: z.enum([
    'UPI - PhonePe',
    'UPI - GPay',
    'UPI - Paytm',
    'Debit Card',
    'Bank Transfer',
    'Cash',
  ]),
  notes: z.string().max(240, 'Keep notes under 240 characters').optional(),
  upiRef: z.string().max(120, 'Keep the reference under 120 characters').optional(),
});

type FormValues = z.infer<typeof transactionSchema>;

interface TransactionFormModalProps {
  open: boolean;
  onClose: () => void;
  editingTransaction?: Transaction | null;
}

export function TransactionFormModal({
  open,
  onClose,
  editingTransaction,
}: TransactionFormModalProps) {
  const { state, addTransaction, updateTransaction, attachSupportingDoc } = useFinanceStore();
  const auth = useAppAuth();
  const [duplicateMatch, setDuplicateMatch] = useState<DuplicateMatch | null>(null);
  const [duplicateValues, setDuplicateValues] = useState<FormValues | null>(null);
  const [keepBothConfirmation, setKeepBothConfirmation] = useState(false);
  const [supportFile, setSupportFile] = useState<File | null>(null);
  const submissionId = useRef<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(transactionSchema),
    defaultValues: {
      type: 'expense',
      expenseNature: 'variable',
      merchant: '',
      amount: 0,
      date: getLocalIsoDate(),
      category: 'Food',
      paymentMethod: 'UPI - GPay',
      notes: '',
      upiRef: '',
    },
  });

  useEffect(() => {
    if (!open) return;
    submissionId.current = editingTransaction ? null : crypto.randomUUID();
    if (editingTransaction) {
      reset({
        type: editingTransaction.type,
        expenseNature: editingTransaction.expenseNature ?? 'variable',
        merchant: editingTransaction.merchant,
        amount: editingTransaction.amount,
        date: editingTransaction.date,
        category: editingTransaction.category,
        paymentMethod: editingTransaction.paymentMethod,
        notes: editingTransaction.notes ?? '',
        upiRef: editingTransaction.upiRef ?? '',
      });
    } else {
      reset({
        type: 'expense',
        expenseNature: 'variable',
        merchant: '',
        amount: 0,
        date: getLocalIsoDate(),
        category: 'Food',
        paymentMethod: 'UPI - GPay',
        notes: '',
        upiRef: '',
      });
    }
    setDuplicateMatch(null);
    setDuplicateValues(null);
    setKeepBothConfirmation(false);
    setSupportFile(null);
  }, [open, editingTransaction, reset]);

  const selectedType = useWatch({ control, name: 'type' });
  const currentCategory = useWatch({ control, name: 'category' });

  const categoryOptions: Category[] =
    selectedType === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  useEffect(() => {
    if (selectedType === 'income') {
      const valid = (INCOME_CATEGORIES as readonly string[]).includes(currentCategory);
      if (!valid) {
        setValue('category', 'Allowance');
      }
    } else {
      const valid = (EXPENSE_CATEGORIES as readonly string[]).includes(currentCategory);
      if (!valid) {
        setValue('category', 'Food');
      }
    }
  }, [selectedType, currentCategory, setValue]);

  const saveValues = async (values: FormValues) => {
    const payload = {
      type: values.type,
      expenseNature: values.type === 'expense' ? (values.expenseNature ?? 'variable') : undefined,
      merchant: values.merchant,
      amount: Math.round(values.amount * 100) / 100,
      date: values.date,
      category: values.category,
      paymentMethod: values.paymentMethod,
      source: editingTransaction?.source ?? ('manual' as const),
      notes: values.notes?.trim() || undefined,
      upiRef: values.upiRef?.trim() || undefined,
      submissionId: editingTransaction ? undefined : submissionId.current ?? crypto.randomUUID(),
    };

    try {
      if (editingTransaction) {
        await updateTransaction(editingTransaction.id, payload);
        toast.success('Updated ' + payload.merchant);
      } else {
        const saved = await addTransaction(payload);
        if (supportFile) {
          try {
            await attachSupportingDoc(saved.id, {
              label: supportFile.name,
              sourceType: supportFile.type === 'application/pdf' ? 'receipt' : 'upi',
              documentType: supportFile.type === 'application/pdf' ? 'bill_receipt' : 'upi_screenshot',
              attachedAt: getLocalIsoDate(),
              referenceId: values.upiRef?.trim() || undefined,
            }, supportFile);
          } catch (error) {
            toast.error(`Transaction saved, but the supporting document was not attached: ${error instanceof Error ? error.message : 'upload failed'}`);
            onClose();
            return;
          }
        }
        toast.success('Logged ' + payload.merchant + ' (₹' + payload.amount.toLocaleString('en-IN') + ')');
      }
      setDuplicateMatch(null);
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save transaction.');
    }
  };

  const onSubmit = async (values: FormValues) => {
    if (!editingTransaction && values.type === 'expense') {
      const match = detectPossibleDuplicate({
        type: values.type,
        merchant: values.merchant,
        amount: values.amount,
        date: values.date,
        upiRef: values.upiRef?.trim() || undefined,
      }, state.transactions);
      if (match) {
        setDuplicateMatch(match);
        setDuplicateValues(values);
        setKeepBothConfirmation(false);
        return;
      }
    }
    await saveValues(values);
  };

  const attachToExisting = async () => {
    if (!duplicateMatch || !duplicateValues || !supportFile) {
      toast.error('Choose a receipt or screenshot before attaching it to the existing transaction.');
      return;
    }
    try {
      await attachSupportingDoc(duplicateMatch.transaction.id, {
        label: supportFile.name,
        sourceType: supportFile.type === 'application/pdf' ? 'receipt' : 'upi',
        documentType: supportFile.type === 'application/pdf' ? 'bill_receipt' : 'upi_screenshot',
        attachedAt: getLocalIsoDate(),
        referenceId: duplicateValues.upiRef?.trim() || undefined,
      }, supportFile);
      toast.success(`Attached proof to ${duplicateMatch.transaction.merchant}; no second transaction was created.`);
      setDuplicateMatch(null);
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not attach this document.');
    }
  };

  const inputClass =
    'w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]';

  return (
    <Modal
      open={open}
      onClose={() => { if (!isSubmitting) onClose(); }}
      title={editingTransaction ? 'Edit transaction' : 'Add transaction'}
      description={auth.isSignedIn
        ? 'Changes update your synced Supabase ledger, budgets, and runway projections immediately.'
        : 'Changes update your local guest ledger, budgets, and runway projections immediately.'}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {duplicateMatch && duplicateValues && (
          <section className="rounded-[10px] border border-[var(--warning)]/50 bg-[var(--warning-soft)] p-4 space-y-3" role="alert">
            <div>
              <div className="text-[14px] font-medium text-[var(--text-primary)]">Possible duplicate transaction</div>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">{duplicateMatch.reason}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
              <div className="rounded-[7px] bg-[var(--bg-surface)] p-2.5">
                <div className="text-[var(--text-muted)]">Existing transaction</div>
                <div className="mt-1 font-medium text-[var(--text-primary)]">{duplicateMatch.transaction.merchant} · ₹{duplicateMatch.transaction.amount.toLocaleString('en-IN')}</div>
                <div className="text-[var(--text-secondary)]">{duplicateMatch.transaction.date} · {duplicateMatch.transaction.upiRef || 'No UPI reference'}</div>
              </div>
              <div className="rounded-[7px] bg-[var(--bg-surface)] p-2.5">
                <div className="text-[var(--text-muted)]">New transaction</div>
                <div className="mt-1 font-medium text-[var(--text-primary)]">{duplicateValues.merchant} · ₹{duplicateValues.amount.toLocaleString('en-IN')}</div>
                <div className="text-[var(--text-secondary)]">{duplicateValues.date} · {duplicateValues.upiRef?.trim() || 'No UPI reference'}</div>
              </div>
            </div>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              {auth.isSignedIn
                ? 'Supporting document (uploaded privately to your Supabase Storage)'
                : 'Supporting document (metadata stored locally; sign in to store file bytes)'}
              <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => setSupportFile(event.target.files?.[0] ?? null)} className="mt-1 block w-full text-[12px]" />
            </label>
            {keepBothConfirmation ? (
              <div className="rounded-[7px] border border-[var(--warning)]/40 bg-[var(--bg-surface)] p-3">
                <p className="text-[12px] text-[var(--text-secondary)]">Confirm that both entries represent separate real-world payments. This will add a second expense.</p>
                <div className="mt-2 flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setKeepBothConfirmation(false)}>Go back</Button>
                  <Button type="button" variant="primary" disabled={isSubmitting} onClick={() => void saveValues(duplicateValues)}>Confirm and keep both</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => { setDuplicateMatch(null); setDuplicateValues(null); }}>Review and edit</Button>
                <Button type="button" variant="secondary" disabled={!supportFile || isSubmitting} onClick={() => void attachToExisting()}>Attach proof to existing</Button>
                <Button type="button" variant="primary" onClick={() => setKeepBothConfirmation(true)}>Keep both transactions</Button>
              </div>
            )}
          </section>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Type
            </label>
            <select {...register('type')} className={inputClass}>
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
          </div>
          {selectedType === 'expense' ? (
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                Expense nature
              </label>
              <select {...register('expenseNature')} className={inputClass}>
                <option value="variable">Variable spend</option>
                <option value="fixed">Fixed commitment</option>
              </select>
            </div>
          ) : (
            <div className="flex items-end pb-2 text-[12px] text-[var(--text-muted)]">
              Counted toward monthly income &amp; available balance
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              {selectedType === 'income' ? 'Source or sender' : 'Merchant or payee'}
            </label>
            <input
              {...register('merchant')}
              placeholder={
                selectedType === 'income'
                  ? 'e.g. Home, Internship, Rahul'
                  : 'e.g. Annapurna Mess'
              }
              className={inputClass}
            />
            {errors.merchant && (
              <p className="mt-1 text-[12px] text-[var(--negative)]">
                {errors.merchant.message}
              </p>
            )}
          </div>
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Amount (₹)
            </label>
            <input
              type="number"
              step="any"
              {...register('amount', { valueAsNumber: true })}
              className={`${inputClass} font-mono-tabular`}
            />
            {errors.amount && (
              <p className="mt-1 text-[12px] text-[var(--negative)]">
                {errors.amount.message}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Date
            </label>
            <input
              type="date"
              {...register('date')}
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              {selectedType === 'income' ? 'Income category' : 'Category'}
            </label>
            <select {...register('category')} className={inputClass}>
              {categoryOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
              Payment method
            </label>
            <select {...register('paymentMethod')} className={inputClass}>
              {PAYMENT_METHODS.map((pm) => (
                <option key={pm} value={pm}>
                  {pm}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
            UPI / payment reference (optional)
          </label>
          <input {...register('upiRef')} placeholder="e.g. PP/6343829104" className={`${inputClass} font-mono-tabular`} />
          {errors.upiRef && <p className="mt-1 text-[12px] text-[var(--negative)]">{errors.upiRef.message}</p>}
        </div>

        <div>
          <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
            Notes (optional)
          </label>
          <textarea
            {...register('notes')}
            rows={2}
            placeholder={
              selectedType === 'income'
                ? 'Monthly allowance from home, internship stipend, split return, etc.'
                : 'Canteen lunch, hostel deposit, metro recharge, etc.'
            }
            className="w-full rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
          {errors.notes && (
            <p className="mt-1 text-[12px] text-[var(--negative)]">
              {errors.notes.message}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-hairline)]">
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {editingTransaction ? 'Save changes' : 'Add entry'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
