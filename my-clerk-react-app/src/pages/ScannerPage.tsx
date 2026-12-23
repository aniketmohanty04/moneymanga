import React, { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertCircle,
  CheckCircle2,
  CopyCheck,
  FileImage,
  FileText,
  Link2,
  Loader2,
  RotateCcw,
  ScanLine,
  Trash2,
  Upload,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useAppAuth } from '../auth/useAppAuth';
import { DemoBanner } from '../components/shared/DemoBanner';
import { Button } from '../components/ui/Button';
import { detectPossibleDuplicate, type DuplicateMatch } from '../domain/duplicateDetector';
import { CATEGORIES, EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../domain/financeEngine';
import { getLocalIsoDate } from '../domain/financeCalculations';
import type { OcrExtractionResult, ReceiptLineItem } from '../domain/ocrParser';
import {
  annotateCrossFileBatchOverlaps,
  buildBatchRowsFromExtraction,
  type BatchReviewRow,
} from '../domain/scannerBatch';
import { isValidIsoDate } from '../domain/recurringCalculations.ts';
import { formatINR, formatShortDate } from '../domain/formatters';
import type { ScanState } from '../domain/types';
import { runReceiptOcr, warmOcrService } from '../services/ocrService';
import { useFinanceStore } from '../store/useFinanceStore';

const scanFormSchema = z.object({
  merchant: z.string().trim().min(2, 'Enter merchant name'),
  amount: z.number({ message: 'Enter a valid amount' }).positive('Amount must be greater than ₹0'),
  date: z.string().refine(isValidIsoDate, 'Choose a valid calendar date'),
  category: z.enum([
    'Food',
    'Fuel',
    'Laundry',
    'Rent',
    'Entertainment',
    'Shopping',
    'Education',
    'Miscellaneous',
  ]),
  paymentMethod: z.enum([
    'UPI - PhonePe',
    'UPI - GPay',
    'UPI - Paytm',
    'Debit Card',
    'Bank Transfer',
    'Cash',
  ]),
  expenseNature: z.enum(['fixed', 'variable']),
  upiRef: z.string().optional(),
  notes: z.string().optional(),
});

type ScanFormValues = z.infer<typeof scanFormSchema>;

interface UploadedSlipFile {
  id: string;
  file: File;
  name: string;
  previewUrl: string | null;
  status: 'queued' | 'processing' | 'done' | 'failed';
  stage?: string;
  error?: string;
  confidence?: number | null;
  engine?: string;
  txCount?: number;
  rawText?: string;
}

const STATE_LABELS: Record<ScanState, string> = {
  idle: 'Ready for upload',
  uploaded: 'Uploaded',
  processing: 'Running OCR',
  possible_duplicate: 'Possible duplicate',
  awaiting_confirmation: 'Awaiting verification',
  completed: 'Completed',
  failed: 'Failed',
};

export function ScannerPage() {
  const { state, addTransaction, attachSupportingDoc } = useFinanceStore();
  const auth = useAppAuth();

  const [scanState, setScanState] = useState<ScanState>('idle');
  const [slipKind, setSlipKind] = useState<'phonepe' | 'gpay' | 'upi' | 'receipt'>('upi');
  const [uploadedSlips, setUploadedSlips] = useState<UploadedSlipFile[]>([]);
  const [selectedPreviewId, setSelectedPreviewId] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [duplicateMatch, setDuplicateMatch] = useState<DuplicateMatch | null>(null);
  const [pendingValues, setPendingValues] = useState<ScanFormValues | null>(null);
  const [completionSummary, setCompletionSummary] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const [keepBothConfirmation, setKeepBothConfirmation] = useState(false);
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStage, setOcrStage] = useState('');
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null);
  const [ocrEngine, setOcrEngine] = useState<string | null>(null);
  const [ocrWarnings, setOcrWarnings] = useState<string[]>([]);
  const [rawOcrText, setRawOcrText] = useState('');
  const [showRawOcr, setShowRawOcr] = useState(false);
  const [ocrErrorDetail, setOcrErrorDetail] = useState<string | null>(null);
  const [extractedItems, setExtractedItems] = useState<ReceiptLineItem[]>([]);
  const [batchRows, setBatchRows] = useState<BatchReviewRow[]>([]);
  const [attachBatchProof, setAttachBatchProof] = useState(false);
  const saveInFlight = useRef(false);
  const scanAbortRef = useRef<AbortController | null>(null);
  const addMoreInputRef = useRef<HTMLInputElement | null>(null);
  const uploadedSlipsRef = useRef<UploadedSlipFile[]>([]);
  const latestAuthRef = useRef(auth);

  useEffect(() => {
    uploadedSlipsRef.current = uploadedSlips;
  }, [uploadedSlips]);

  useEffect(() => {
    latestAuthRef.current = auth;
  }, [auth]);

  const activePreviewSlip =
    uploadedSlips.find((item) => item.id === selectedPreviewId) ?? uploadedSlips[0] ?? null;
  const uploadedFile = activePreviewSlip?.file ?? null;
  const uploadedFileName =
    uploadedSlips.length > 1
      ? `${uploadedSlips.length} files selected`
      : activePreviewSlip?.name ?? null;
  const uploadedPreviewUrl = activePreviewSlip?.previewUrl ?? null;

  const todayIso = getLocalIsoDate();

  const {
    register,
    handleSubmit,
    getValues,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ScanFormValues>({
    resolver: zodResolver(scanFormSchema),
    defaultValues: {
      merchant: '',
      amount: 0,
      date: todayIso,
      category: 'Food',
      paymentMethod: 'UPI - GPay',
      expenseNature: 'variable',
      upiRef: '',
      notes: '',
    },
  });

  useEffect(() => {
    void warmOcrService();
    return () => {
      scanAbortRef.current?.abort();
      for (const slip of uploadedSlipsRef.current) {
        if (slip.previewUrl) URL.revokeObjectURL(slip.previewUrl);
      }
    };
  }, []);

  const revokeSlipUrls = (slips: UploadedSlipFile[]) => {
    for (const slip of slips) {
      if (slip.previewUrl) URL.revokeObjectURL(slip.previewUrl);
    }
  };

  const createSlipEntry = (file: File): UploadedSlipFile => ({
    id: crypto.randomUUID(),
    file,
    name: file.name,
    previewUrl:
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
        ? null
        : URL.createObjectURL(file),
    status: 'queued',
  });

  const processSelectedFiles = async (selectedFiles: File[], appendToExisting = false) => {
    if (isSaving || selectedFiles.length === 0) return;

    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    const incomingSlips = selectedFiles.map(createSlipEntry);

    let baselineSlips: UploadedSlipFile[] = [];
    let baselineRows: BatchReviewRow[] = [];
    let baselineWarnings: string[] = [];

    if (appendToExisting) {
      baselineSlips = uploadedSlips;
      baselineWarnings = [...ocrWarnings];
      if (batchRows.length > 0) {
        baselineRows = batchRows;
      } else if (scanState === 'awaiting_confirmation') {
        const single = getValues();
        const originSlip = uploadedSlips[0];
        if (single.merchant.trim() || single.amount > 0) {
          baselineRows = [
            {
              type: 'expense',
              merchant: single.merchant,
              amount: Number.isFinite(single.amount) ? single.amount : 0,
              date: single.date,
              category: single.category,
              expenseNature: single.expenseNature,
              paymentMethod: single.paymentMethod,
              upiRef: single.upiRef?.trim() ?? '',
              notes: single.notes?.trim() ?? '',
              rowId: `single-${crypto.randomUUID()}`,
              included: true,
              keepDuplicate: false,
              sourceFileId: originSlip?.id ?? 'manual',
              sourceFileName: originSlip?.name ?? 'Current slip',
              items: extractedItems.length > 0 ? extractedItems : undefined,
            },
          ];
        }
      }
    } else {
      revokeSlipUrls(uploadedSlips);
      setDuplicateMatch(null);
      setPendingValues(null);
      setKeepBothConfirmation(false);
      setCompletionSummary('');
      setOcrErrorDetail(null);
      setOcrConfidence(null);
      setOcrEngine(null);
      setOcrWarnings([]);
      setRawOcrText('');
      setShowRawOcr(false);
      setExtractedItems([]);
      setBatchRows([]);
      setAttachBatchProof(false);
    }

    const allSlips = [...baselineSlips, ...incomingSlips];
    setUploadedSlips(allSlips);
    setSelectedPreviewId((prev) =>
      appendToExisting && prev ? prev : incomingSlips[0]?.id ?? null
    );
    setSubmissionId(crypto.randomUUID());
    setOcrProgress(5);
    setOcrStage(
      allSlips.length > 1
        ? `Preparing ${allSlips.length} slips for Python OCR…`
        : 'Preparing file…'
    );
    setScanState('uploaded');

    const collectedNewRows: BatchReviewRow[] = [];
    const collectedWarnings = [...baselineWarnings];
    const confidences: number[] = [];
    const engines = new Set<string>();
    const rawSections: Array<{ id: string; name: string; rawText: string }> = baselineSlips
      .filter((s) => s.rawText)
      .map((s) => ({ id: s.id, name: s.name, rawText: s.rawText ?? '' }));
    for (const s of baselineSlips) {
      if (typeof s.confidence === 'number') confidences.push(s.confidence);
      if (s.engine) engines.add(s.engine);
    }

    let lastSingleOutcome: { fileName: string; extraction: OcrExtractionResult; engine: string } | null = null;
    let firstError: string | null = null;

    setScanState('processing');

    for (let idx = 0; idx < incomingSlips.length; idx += 1) {
      if (controller.signal.aborted) return;
      const slip = incomingSlips[idx];
      const displayPos = baselineSlips.length + idx + 1;
      const prefix = allSlips.length > 1 ? `Slip ${displayPos}/${allSlips.length} (${slip.name}): ` : '';

      setUploadedSlips((prev) =>
        prev.map((item) => (item.id === slip.id ? { ...item, status: 'processing' } : item))
      );

      try {
        const outcome = await runReceiptOcr({
          file: slip.file,
          slipHint: slipKind,
          todayIso,
          getAuthToken: auth.isSignedIn
            ? (options) => latestAuthRef.current.getToken(options)
            : undefined,
          signal: controller.signal,
          onProgress: ({ progressPct, stage }) => {
            const overallPct =
              allSlips.length > 1
                ? Math.min(
                    98,
                    Math.max(
                      5,
                      Math.round((((baselineSlips.length + idx) + progressPct / 100) / allSlips.length) * 100)
                    )
                  )
                : progressPct;
            setOcrProgress(overallPct);
            setOcrStage(`${prefix}${stage}`);
            setUploadedSlips((prev) =>
              prev.map((item) =>
                item.id === slip.id ? { ...item, status: 'processing', stage } : item
              )
            );
          },
        });
        if (controller.signal.aborted) return;

        const parsed = outcome.extraction;
        if (!parsed.rawText) {
          const emptyMsg = 'Python OCR could not read text from this file.';
          firstError ??= `${slip.name}: ${emptyMsg}`;
          if (allSlips.length > 1) {
            collectedWarnings.push(`${slip.name}: ${emptyMsg}`);
          }
          setUploadedSlips((prev) =>
            prev.map((item) =>
              item.id === slip.id ? { ...item, status: 'failed', error: emptyMsg } : item
            )
          );
          continue;
        }

        const slipRows = buildBatchRowsFromExtraction(parsed, {
          fileId: slip.id,
          fileName: slip.name,
        });
        collectedNewRows.push(...slipRows);
        rawSections.push({ id: slip.id, name: slip.name, rawText: parsed.rawText });
        engines.add(outcome.engine);
        if (typeof parsed.confidence === 'number') {
          confidences.push(parsed.confidence);
        }
        for (const warn of parsed.warnings) {
          collectedWarnings.push(allSlips.length > 1 ? `[${slip.name}] ${warn}` : warn);
        }

        lastSingleOutcome = { fileName: slip.name, extraction: parsed, engine: outcome.engine };
        setUploadedSlips((prev) =>
          prev.map((item) =>
            item.id === slip.id
              ? {
                  ...item,
                  status: 'done',
                  confidence: parsed.confidence,
                  engine: outcome.engine,
                  txCount: slipRows.length,
                  rawText: parsed.rawText,
                }
              : item
          )
        );
      } catch (error) {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
          return;
        }
        const message = error instanceof Error ? error.message : 'OCR could not process this file.';
        firstError ??= allSlips.length > 1 ? `${slip.name}: ${message}` : message;
        if (allSlips.length > 1) {
          collectedWarnings.push(`${slip.name}: ${message}`);
        }
        setUploadedSlips((prev) =>
          prev.map((item) =>
            item.id === slip.id ? { ...item, status: 'failed', error: message } : item
          )
        );
      }
    }

    if (controller.signal.aborted) return;

    const combinedRows = annotateCrossFileBatchOverlaps([...baselineRows, ...collectedNewRows]);
    if (combinedRows.length === 0) {
      setOcrErrorDetail(
        firstError ?? 'Python OCR could not read text from the uploaded file(s). Try sharper images or enter details manually.'
      );
      setScanState('failed');
      return;
    }

    const avgConfidence =
      confidences.length > 0
        ? Math.round(confidences.reduce((sum, val) => sum + val, 0) / confidences.length)
        : null;
    const engineSummary = engines.size > 0 ? Array.from(engines).join(', ') : null;
    const combinedRawText =
      allSlips.length === 1
        ? rawSections[0]?.rawText ?? ''
        : rawSections.map((sec) => `=== ${sec.name} ===\n${sec.rawText}`).join('\n\n');

    setOcrConfidence(avgConfidence);
    setOcrEngine(engineSummary);
    setOcrWarnings(collectedWarnings);
    setRawOcrText(combinedRawText);

    if (allSlips.length === 1 && combinedRows.length === 1 && lastSingleOutcome) {
      const parsed = lastSingleOutcome.extraction;
      setExtractedItems(parsed.items);
      setBatchRows([]);
      reset({
        merchant: parsed.merchant,
        amount: parsed.amount ?? 0,
        date: parsed.date,
        category: parsed.category,
        paymentMethod: parsed.paymentMethod,
        expenseNature: parsed.expenseNature,
        upiRef: parsed.upiRef,
        notes:
          parsed.items.length > 0
            ? `${parsed.items.length} line item${parsed.items.length === 1 ? '' : 's'} from ${lastSingleOutcome.fileName}`
            : `Proof: ${lastSingleOutcome.fileName}`,
      });
    } else {
      setExtractedItems([]);
      setBatchRows(combinedRows);
    }

    setScanState('awaiting_confirmation');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selected.length === 0) return;
    await processSelectedFiles(selected, false);
  };

  const handleAddMoreChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selected.length === 0) return;
    await processSelectedFiles(selected, true);
  };

  const handleDropFiles = async (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const dropped = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (dropped.length === 0) return;
    await processSelectedFiles(dropped, false);
  };

  const handleSupportingFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    revokeSlipUrls(uploadedSlips);
    const entry = createSlipEntry(file);
    setUploadedSlips([entry]);
    setSelectedPreviewId(entry.id);
  };

  const simulateErrorState = () => {
    scanAbortRef.current?.abort();
    setDuplicateMatch(null);
    setOcrErrorDetail('Simulated demonstration failure: blurry or low-contrast slip could not be parsed automatically.');
    setScanState('uploaded');
    setTimeout(() => setScanState('processing'), 220);
    setTimeout(() => setScanState('failed'), 850);
  };

  const saveTransaction = async (values: ScanFormValues) => {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    setIsSaving(true);
    try {
      const savedTransaction = await addTransaction({
      type: 'expense',
      expenseNature: values.expenseNature,
      merchant: values.merchant,
      amount: Math.round(values.amount * 100) / 100,
      date: values.date,
      category: values.category,
      paymentMethod: values.paymentMethod,
      source: 'scanner',
      notes: values.notes?.trim() || undefined,
      upiRef: values.upiRef?.trim() || undefined,
      submissionId,
      });
      let documentMessage = '';
      if (uploadedFile) {
        try {
          await attachSupportingDoc(savedTransaction.id, {
            label: uploadedFile.name,
            sourceType: slipKind === 'phonepe' ? 'phonepe' : slipKind === 'gpay' ? 'gpay' : slipKind,
            documentType: slipKind === 'receipt' ? 'bill_receipt' : 'upi_screenshot',
            attachedAt: todayIso,
            referenceId: values.upiRef?.trim() || undefined,
            items: extractedItems.length > 0 ? extractedItems : undefined,
          }, uploadedFile);
          documentMessage = ` Receipt ${uploadedFile.name} was uploaded and linked.`;
        } catch (error) {
          documentMessage = ` The transaction was saved, but its document did not upload: ${error instanceof Error ? error.message : 'upload failed'}.`;
          toast.error(documentMessage.trim());
        }
      }
      setCompletionSummary(`Saved ${values.merchant} (${formatINR(values.amount)}) to your ledger.${documentMessage}`);
      setScanState('completed');
      toast.success(`Added ${values.merchant}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save scanned transaction.');
    } finally {
      saveInFlight.current = false;
      setIsSaving(false);
    }
  };

  const onConfirmSubmit = async (values: ScanFormValues) => {
    const dup = detectPossibleDuplicate(
      {
        type: 'expense',
        merchant: values.merchant,
        amount: values.amount,
        date: values.date,
        upiRef: values.upiRef,
      },
      state.transactions
    );

    if (dup) {
      setDuplicateMatch(dup);
      setPendingValues(values);
      setKeepBothConfirmation(false);
      setScanState('possible_duplicate');
      return;
    }

    await saveTransaction(values);
  };

  const handleAttachToExisting = async () => {
    if (!duplicateMatch || !uploadedFile) {
      toast.error('Choose the receipt or screenshot file before attaching proof.');
      return;
    }
    setIsSaving(true);
    try {
      await attachSupportingDoc(duplicateMatch.transaction.id, {
      label: uploadedFile.name,
      sourceType: slipKind,
      documentType: slipKind === 'receipt' ? 'bill_receipt' : 'upi_screenshot',
      attachedAt: todayIso,
      referenceId: pendingValues?.upiRef?.trim() || undefined,
      items: extractedItems.length > 0 ? extractedItems : undefined,
      }, uploadedFile);
    setCompletionSummary(
      `Attached as supporting proof to "${duplicateMatch.transaction.merchant}" (${formatINR(duplicateMatch.transaction.amount)}). No duplicate expense was logged.`
    );
    setScanState('completed');
    toast.success('Attached slip as supporting document (no duplicate created)');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not attach the supporting document.');
    } finally {
      setIsSaving(false);
    }
  };

  const resetScanner = () => {
    if (isSaving) return;
    scanAbortRef.current?.abort();
    revokeSlipUrls(uploadedSlips);
    setUploadedSlips([]);
    setSelectedPreviewId(null);
    setSubmissionId(crypto.randomUUID());
    setDuplicateMatch(null);
    setPendingValues(null);
    setKeepBothConfirmation(false);
    setOcrProgress(0);
    setOcrStage('');
    setOcrConfidence(null);
    setOcrEngine(null);
    setOcrWarnings([]);
    setRawOcrText('');
    setShowRawOcr(false);
    setOcrErrorDetail(null);
    setExtractedItems([]);
    setBatchRows([]);
    setAttachBatchProof(false);
    setScanState('idle');
  };

  const updateBatchRow = (rowId: string, patch: Partial<BatchReviewRow>) => {
    setBatchRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        const next = { ...row, ...patch };
        if (patch.type && patch.type !== row.type) {
          next.category = patch.type === 'income' ? 'Miscellaneous' : 'Miscellaneous';
          next.expenseNature = 'variable';
        }
        return next;
      })
    );
  };

  const saveBatchTransactions = async () => {
    if (saveInFlight.current) return;
    const selectedRows = batchRows.filter((row) => row.included);
    if (selectedRows.length === 0) {
      toast.error('Select at least one extracted transaction to save.');
      return;
    }

    for (const row of selectedRows) {
      if (row.merchant.trim().length < 2) {
        toast.error('Every selected transaction needs a valid merchant name.');
        return;
      }
      if (!Number.isFinite(row.amount) || row.amount <= 0) {
        toast.error(`Enter a positive ₹ amount for ${row.merchant || 'selected transaction'}.`);
        return;
      }
      if (!isValidIsoDate(row.date)) {
        toast.error(`Choose a valid calendar date for ${row.merchant}.`);
        return;
      }
      const dup = detectPossibleDuplicate(
        {
          type: row.type,
          merchant: row.merchant,
          amount: row.amount,
          date: row.date,
          upiRef: row.upiRef,
        },
        state.transactions
      );
      if (dup && !row.keepDuplicate) {
        toast.error(
          `"${row.merchant}" (${formatINR(row.amount)}) looks similar to an existing ledger entry. Check "Keep anyway" on that row or uncheck it.`
        );
        return;
      }
    }

    saveInFlight.current = true;
    setIsSaving(true);
    let savedCount = 0;
    let savedTotal = 0;
    let failedAttachmentCount = 0;

    try {
      for (const row of selectedRows) {
        const cleanAmount = Math.round(row.amount * 100) / 100;
        const savedTx = await addTransaction({
          type: row.type,
          expenseNature: row.type === 'income' ? 'variable' : row.expenseNature,
          merchant: row.merchant.trim(),
          amount: cleanAmount,
          date: row.date,
          category: row.category,
          paymentMethod: row.paymentMethod,
          source: 'scanner',
          notes: row.notes.trim() || `Extracted from ${uploadedFileName ?? 'history screenshot'}`,
          upiRef: row.upiRef.trim() || undefined,
          submissionId: crypto.randomUUID(),
        });
        savedCount += 1;
        savedTotal += cleanAmount;

        const sourceFile =
          uploadedSlips.find((item) => item.id === row.sourceFileId)?.file ?? uploadedFile;
        if (attachBatchProof && sourceFile) {
          try {
            await attachSupportingDoc(
              savedTx.id,
              {
                label: sourceFile.name,
                sourceType: slipKind === 'phonepe' ? 'phonepe' : slipKind === 'gpay' ? 'gpay' : slipKind,
                documentType: slipKind === 'receipt' ? 'bill_receipt' : 'upi_screenshot',
                attachedAt: todayIso,
                referenceId: row.upiRef.trim() || undefined,
                items: row.items && row.items.length > 0 ? row.items : undefined,
              },
              sourceFile
            );
          } catch {
            failedAttachmentCount += 1;
          }
        }
      }

      const attachNote = attachBatchProof
        ? failedAttachmentCount > 0
          ? ` (${failedAttachmentCount} proof upload${failedAttachmentCount === 1 ? '' : 's'} failed)`
          : ' with screenshot attached as proof'
        : '';
      setCompletionSummary(
        `Saved ${savedCount} transaction${savedCount === 1 ? '' : 's'} totalling ${formatINR(savedTotal)}${attachNote} to your ledger.`
      );
      setScanState('completed');
      toast.success(`Added ${savedCount} transactions to ledger`);
    } catch (error) {
      toast.error(
        savedCount > 0
          ? `Saved ${savedCount} of ${selectedRows.length} transactions before an error: ${error instanceof Error ? error.message : 'save failed'}`
          : error instanceof Error
            ? error.message
            : 'Could not save extracted transactions.'
      );
    } finally {
      saveInFlight.current = false;
      setIsSaving(false);
    }
  };

  const inputClass =
    'w-full h-9 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[14px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]';

  return (
    <div className="space-y-6">
      <DemoBanner
        label="Python OCR service (FastAPI + RapidOCR + OpenCV + PyMuPDF)"
        detail={auth.isSignedIn
          ? 'Uploaded images and PDFs are extracted by the Python OCR backend (no tesseract.js) to pre-fill merchant, ₹ amount, date, UPI reference, and line items before private Supabase Storage upload.'
          : 'Uploaded images and PDFs are extracted by the Python OCR backend (no tesseract.js) before saving locally in Guest mode.'}
      />

      {/* Pipeline Status Bar */}
      <section className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5 shadow-[var(--shadow-card)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-[13px]">
          <ScanLine className="w-4 h-4 text-[var(--accent)]" strokeWidth={1.5} />
          <span className="text-[var(--text-secondary)]">Workflow status:</span>
          <span
            className="rounded-[5px] px-2 py-0.5 text-[12px] font-medium"
            style={{
              backgroundColor:
                scanState === 'failed'
                  ? 'var(--negative-soft)'
                  : scanState === 'possible_duplicate'
                    ? 'var(--warning-soft)'
                    : scanState === 'completed'
                      ? 'var(--positive-soft)'
                      : 'var(--accent-soft)',
              color:
                scanState === 'failed'
                  ? 'var(--negative)'
                  : scanState === 'possible_duplicate'
                    ? 'var(--warning)'
                    : scanState === 'completed'
                      ? 'var(--positive)'
                      : 'var(--accent)',
            }}
          >
            {STATE_LABELS[scanState]}
          </span>
        </div>

        <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)] font-mono-tabular">
          <span>Upload</span>
          <span>→</span>
          <span>OCR parse</span>
          <span>→</span>
          <span>Duplicate check</span>
          <span>→</span>
          <span>Save</span>
        </div>
      </section>

      {/* Main Split Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Upload & Image Preview */}
        <section className="lg:col-span-5 space-y-5">
          <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] space-y-4">
            <div>
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Upload screenshot or receipt
              </h2>
              <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                Supports PhonePe, Google Pay, UPI slips, grocery bills, and hostel receipts
              </p>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-[var(--text-muted)] mb-1.5">
                Document source type
              </label>
              <select
                value={slipKind}
                onChange={(e) =>
                  setSlipKind(e.target.value as 'phonepe' | 'gpay' | 'upi' | 'receipt')
                }
                className={inputClass}
              >
                <option value="phonepe">PhonePe screenshot</option>
                <option value="gpay">Google Pay screenshot</option>
                <option value="upi">Other UPI screenshot</option>
                <option value="receipt">Bill / Grocery / Hostel receipt</option>
              </select>
            </div>

            <label
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => void handleDropFiles(e)}
              className="flex flex-col items-center justify-center rounded-[12px] border border-dashed px-4 py-8 text-center cursor-pointer transition-colors"
              style={{
                borderColor: isDragOver ? 'var(--accent)' : 'var(--border-strong)',
                backgroundColor: isDragOver ? 'var(--accent-soft)' : 'color-mix(in srgb, var(--bg-raised) 40%, transparent)',
              }}
            >
              <Upload className="w-5 h-5 text-[var(--text-muted)]" strokeWidth={1.5} />
              <span className="mt-2.5 text-[14px] font-medium text-[var(--text-primary)]">
                Choose screenshot(s) or receipt PDFs
              </span>
              <span className="mt-1 text-[12px] text-[var(--text-muted)]">
                Select or drop 1 or more PhonePe, GPay, UPI slips, or bills; signed-in accounts upload proofs privately when saved
              </span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={handleFileChange}
                disabled={isSaving}
                className="sr-only"
              />
            </label>

            <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  reset({
                    merchant: '',
                    amount: 0,
                    date: todayIso,
                    category: 'Food',
                    paymentMethod: 'UPI - GPay',
                    expenseNature: 'variable',
                    upiRef: '',
                    notes: '',
                  });
                  setSubmissionId(crypto.randomUUID());
                  setOcrConfidence(null);
                  setOcrEngine(null);
                  setOcrWarnings([]);
                  setRawOcrText('');
                  setExtractedItems([]);
                  setBatchRows([]);
                  setScanState('awaiting_confirmation');
                }}
                className="text-[var(--accent)] hover:underline cursor-pointer"
              >
                Enter without image
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={simulateErrorState}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Test unreadable slip state
              </button>
            </div>
          </div>

          {uploadedSlips.length > 0 && (
            <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)] min-w-0">
                  {activePreviewSlip && !activePreviewSlip.previewUrl ? (
                    <FileText className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                  ) : (
                    <FileImage className="w-4 h-4 text-[var(--text-muted)] shrink-0" strokeWidth={1.5} />
                  )}
                  <span className="truncate">{activePreviewSlip?.name ?? uploadedFileName}</span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                  {uploadedSlips.length > 1
                    ? `${uploadedSlips.filter((s) => s.status === 'done').length}/${uploadedSlips.length} scanned`
                    : activePreviewSlip && !activePreviewSlip.previewUrl
                      ? 'PDF document'
                      : 'Local preview'}
                </span>
              </div>

              {uploadedSlips.length > 1 && (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {uploadedSlips.map((slip, slipIdx) => {
                    const isSelected = slip.id === activePreviewSlip?.id;
                    return (
                      <button
                        key={slip.id}
                        type="button"
                        onClick={() => setSelectedPreviewId(slip.id)}
                        className="w-full flex items-center justify-between gap-2 rounded-[8px] border px-2.5 py-2 text-left text-[12px] transition-colors cursor-pointer"
                        style={{
                          borderColor: isSelected ? 'var(--accent)' : 'var(--border-hairline)',
                          backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                        }}
                      >
                        <span className="truncate text-[var(--text-primary)]">
                          {slipIdx + 1}. {slip.name}
                        </span>
                        <span
                          className="font-mono-tabular text-[11px] shrink-0"
                          style={{
                            color:
                              slip.status === 'failed'
                                ? 'var(--negative)'
                                : slip.status === 'done'
                                  ? 'var(--positive)'
                                  : slip.status === 'processing'
                                    ? 'var(--accent)'
                                    : 'var(--text-muted)',
                          }}
                        >
                          {slip.status === 'queued'
                            ? 'Queued'
                            : slip.status === 'processing'
                              ? 'Scanning…'
                              : slip.status === 'failed'
                                ? 'Failed'
                                : `${slip.txCount ?? 0} entry`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {activePreviewSlip && !activePreviewSlip.previewUrl ? (
                <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-8 text-center text-[13px] text-[var(--text-secondary)]">
                  PDF attached for proof upload. Verify details on the right before saving.
                </div>
              ) : uploadedPreviewUrl ? (
                <img
                  src={uploadedPreviewUrl}
                  alt="Uploaded receipt preview"
                  className="w-full max-h-[360px] object-contain rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                />
              ) : null}
            </div>
          )}
        </section>

        {/* Right: Pipeline & Verification Form */}
        <section className="lg:col-span-7 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-[var(--shadow-card)]">
          <input
            ref={addMoreInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={handleAddMoreChange}
            disabled={isSaving}
            className="sr-only"
          />
          {scanState === 'idle' && (
            <div className="py-12 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-[10px] bg-[var(--bg-raised)] text-[var(--text-muted)]">
                <ScanLine className="w-5 h-5" strokeWidth={1.5} />
              </div>
              <h2 className="mt-4 text-[16px] font-medium text-[var(--text-primary)]">
                Upload a slip to begin
              </h2>
              <p className="mt-1.5 max-w-md mx-auto text-[13px] text-[var(--text-secondary)]">
                Your image stays in your browser while you verify the merchant, rupee amount, and check for duplicate entries in your ledger.
              </p>
            </div>
          )}

          {(scanState === 'uploaded' || scanState === 'processing') && (
            <div className="py-12 flex flex-col items-center text-center space-y-4">
              <Loader2
                className="w-6 h-6 text-[var(--accent)] animate-spin"
                strokeWidth={1.5}
              />
              <div>
                <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                  {scanState === 'uploaded'
                    ? 'Preparing receipt image'
                    : ocrStage || 'Running OCR text recognition'}
                </h2>
                <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                  Processing via Python FastAPI + RapidOCR + PyMuPDF — {ocrProgress}% complete
                </p>
              </div>
              <div className="w-full max-w-xs h-1.5 rounded-full bg-[var(--bg-raised)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
                  style={{ width: `${Math.max(5, ocrProgress)}%` }}
                />
              </div>
              <Button variant="ghost" size="sm" onClick={resetScanner}>
                Cancel scan
              </Button>
            </div>
          )}

          {scanState === 'failed' && (
            <div className="py-10 text-center space-y-4">
              <div
                className="mx-auto flex h-11 w-11 items-center justify-center rounded-[10px]"
                style={{
                  backgroundColor: 'var(--negative-soft)',
                  color: 'var(--negative)',
                }}
              >
                <AlertCircle className="w-5 h-5" strokeWidth={1.5} />
              </div>
              <div>
                <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                  Could not read slip text
                </h2>
                <p className="mt-1.5 max-w-md mx-auto text-[13px] text-[var(--text-secondary)]">
                  {ocrErrorDetail ?? 'This receipt or screenshot could not be parsed cleanly. Try uploading a sharper image or enter the details manually.'}
                </p>
              </div>
              <div className="flex justify-center gap-2">
                <Button variant="secondary" onClick={resetScanner}>
                  <RotateCcw className="w-4 h-4" strokeWidth={1.5} />
                  Reset
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    setSubmissionId(crypto.randomUUID());
                    setScanState('awaiting_confirmation');
                  }}
                >
                  Enter details manually
                </Button>
              </div>
            </div>
          )}

          {scanState === 'possible_duplicate' && duplicateMatch && pendingValues && (
            <div className="space-y-5">
              <div
                className="rounded-[12px] border border-[var(--warning)]/40 p-4"
                style={{ backgroundColor: 'var(--warning-soft)' }}
              >
                <div className="flex items-start gap-3">
                  <CopyCheck
                    className="w-5 h-5 mt-0.5 shrink-0"
                    style={{ color: 'var(--warning)' }}
                    strokeWidth={1.5}
                  />
                  <div>
                    <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                      Possible duplicate payment detected
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                      {duplicateMatch.reason}
                    </p>
                  </div>
                </div>
              </div>

              <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 p-4 text-[13px]">
                <div className="text-[12px] text-[var(--text-muted)] mb-1">
                  Existing ledger transaction
                </div>
                <div className="flex items-center justify-between font-medium text-[var(--text-primary)]">
                  <span>{duplicateMatch.transaction.merchant}</span>
                  <span className="font-mono-tabular">
                    {formatINR(duplicateMatch.transaction.amount)}
                  </span>
                </div>
                <div className="mt-1 text-[12px] text-[var(--text-muted)] font-mono-tabular">
                  {formatShortDate(duplicateMatch.transaction.date)} ·{' '}
                  {duplicateMatch.transaction.paymentMethod} ·{' '}
                  {duplicateMatch.transaction.upiRef ?? 'No UPI ref'}
                </div>
              </div>

              <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 p-4 text-[13px]">
                <div className="text-[12px] text-[var(--text-muted)] mb-1">New payment details</div>
                <div className="flex items-center justify-between font-medium text-[var(--text-primary)]">
                  <span>{pendingValues.merchant}</span>
                  <span className="font-mono-tabular">{formatINR(pendingValues.amount)}</span>
                </div>
                <div className="mt-1 text-[12px] text-[var(--text-muted)] font-mono-tabular">
                  {formatShortDate(pendingValues.date)} · {pendingValues.paymentMethod} · {pendingValues.upiRef?.trim() || 'No UPI ref'}
                </div>
              </div>

              {!uploadedFile && (
                <label className="block rounded-[10px] border border-dashed border-[var(--border-strong)] p-3 text-[12px] text-[var(--text-secondary)]">
                  Choose the file to attach to the existing payment
                  <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={handleSupportingFileChange} className="mt-1 block w-full" />
                </label>
              )}

              {keepBothConfirmation ? (
                <div className="rounded-[10px] border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-3">
                  <p className="text-[12px] text-[var(--text-secondary)]">Confirm that these are two separate real-world payments. This will create another expense in your ledger.</p>
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                    <Button variant="secondary" onClick={() => setKeepBothConfirmation(false)} disabled={isSaving}>Go back</Button>
                    <Button variant="primary" onClick={() => void saveTransaction(pendingValues)} disabled={isSaving}>Confirm and keep both</Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <Button variant="secondary" onClick={() => {
                    setDuplicateMatch(null);
                    setPendingValues(null);
                    setScanState('awaiting_confirmation');
                  }} disabled={isSaving}>
                    Review and edit
                  </Button>
                  <Button variant="secondary" onClick={() => setKeepBothConfirmation(true)} disabled={isSaving}>
                    Keep both transactions
                  </Button>
                  <Button variant="primary" onClick={() => void handleAttachToExisting()} disabled={isSaving || !uploadedFile}>
                    <Link2 className="w-4 h-4" strokeWidth={1.5} />
                    Attach proof to existing
                  </Button>
                </div>
              )}
            </div>
          )}

          {scanState === 'awaiting_confirmation' && batchRows.length > 0 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                      Verify {batchRows.length} extracted transaction{batchRows.length === 1 ? '' : 's'}
                      {uploadedSlips.length > 1 ? ` across ${uploadedSlips.length} slips` : ''}
                    </h2>
                    {ocrConfidence !== null ? (
                      <span
                        className="rounded-[5px] px-2 py-0.5 font-mono-tabular text-[11px] font-medium"
                        style={{
                          backgroundColor: ocrConfidence >= 65 ? 'var(--positive-soft)' : 'var(--warning-soft)',
                          color: ocrConfidence >= 65 ? 'var(--positive)' : 'var(--warning)',
                        }}
                      >
                        RapidOCR {ocrConfidence}% ({ocrEngine ?? 'opencv+rapidocr'})
                      </span>
                    ) : ocrEngine === 'pymupdf-text' ? (
                      <span
                        className="rounded-[5px] px-2 py-0.5 font-mono-tabular text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--positive-soft)',
                          color: 'var(--positive)',
                        }}
                      >
                        Digital PDF text (pymupdf-text)
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Every detected payment row is shown below. Uncheck, edit, or confirm before saving.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => addMoreInputRef.current?.click()}
                    disabled={isSaving}
                  >
                    + Add slips
                  </Button>
                  <Button variant="ghost" size="sm" onClick={resetScanner} disabled={isSaving}>
                    Reset
                  </Button>
                </div>
              </div>

              {ocrWarnings.length > 0 && (
                <div className="rounded-[10px] border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3.5 py-2.5 text-[12px] text-[var(--text-secondary)] space-y-0.5">
                  {ocrWarnings.map((warn, idx) => (
                    <div key={idx}>{warn}</div>
                  ))}
                </div>
              )}

              {rawOcrText && (
                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setShowRawOcr((prev) => !prev)}
                    className="text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {showRawOcr ? 'Hide extracted OCR text' : 'View extracted OCR text'}
                  </button>
                  {showRawOcr && (
                    <pre className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      {rawOcrText}
                    </pre>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
                <span>
                  Selected:{' '}
                  <strong className="font-mono-tabular text-[var(--text-primary)]">
                    {batchRows.filter((row) => row.included).length} / {batchRows.length}
                  </strong>
                  {' · '}
                  Total:{' '}
                  <strong className="font-mono-tabular text-[var(--text-primary)]">
                    {formatINR(
                      batchRows
                        .filter((row) => row.included)
                        .reduce((sum, row) => sum + (Number.isFinite(row.amount) ? row.amount : 0), 0)
                    )}
                  </strong>
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setBatchRows((prev) => prev.map((row) => ({ ...row, included: true })))}
                    className="text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchRows((prev) => prev.map((row) => ({ ...row, included: false })))}
                    className="text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Deselect all
                  </button>
                </div>
              </div>

              <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                {batchRows.map((row, index) => {
                  const rowDuplicate = detectPossibleDuplicate(
                    {
                      type: row.type,
                      merchant: row.merchant,
                      amount: row.amount,
                      date: row.date,
                      upiRef: row.upiRef,
                    },
                    state.transactions
                  );
                  const categoryOptions = row.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

                  return (
                    <div
                      key={row.rowId}
                      className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35 p-3.5 space-y-3"
                      style={{ opacity: row.included ? 1 : 0.6 }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-[var(--text-primary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={row.included}
                            onChange={(e) => updateBatchRow(row.rowId, { included: e.target.checked })}
                            className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                          />
                          <span>Transaction #{index + 1}</span>
                          {uploadedSlips.length > 1 && (
                            <span className="rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-tabular text-[11px] font-normal text-[var(--text-muted)]">
                              {row.sourceFileName}
                            </span>
                          )}
                          {row.items && row.items.length > 0 && (
                            <span className="rounded-[5px] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono-tabular text-[11px] font-normal text-[var(--accent)]">
                              {row.items.length} item{row.items.length === 1 ? '' : 's'}
                            </span>
                          )}
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          {row.crossFileOverlapReason && (
                            <span
                              className="rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                              style={{
                                backgroundColor: 'var(--warning-soft)',
                                color: 'var(--warning)',
                              }}
                            >
                              Overlap across slips
                            </span>
                          )}
                          {rowDuplicate && (
                            <span
                              className="rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                              style={{
                                backgroundColor: 'var(--warning-soft)',
                                color: 'var(--warning)',
                              }}
                            >
                              Similar entry in ledger
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={`Remove transaction ${index + 1}`}
                            onClick={() => setBatchRows((prev) => prev.filter((item) => item.rowId !== row.rowId))}
                            className="text-[var(--text-muted)] hover:text-[var(--negative)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Merchant
                          </label>
                          <input
                            value={row.merchant}
                            onChange={(e) => updateBatchRow(row.rowId, { merchant: e.target.value })}
                            className={inputClass}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Amount (₹)
                          </label>
                          <input
                            type="number"
                            step="any"
                            value={Number.isFinite(row.amount) ? row.amount : ''}
                            onChange={(e) =>
                              updateBatchRow(row.rowId, {
                                amount: e.target.value === '' ? 0 : Number(e.target.value),
                              })
                            }
                            className={`${inputClass} font-mono-tabular`}
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Date
                          </label>
                          <input
                            type="date"
                            value={row.date}
                            onChange={(e) => updateBatchRow(row.rowId, { date: e.target.value })}
                            className={`${inputClass} font-mono-tabular`}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Type
                          </label>
                          <select
                            value={row.type}
                            onChange={(e) =>
                              updateBatchRow(row.rowId, { type: e.target.value as 'expense' | 'income' })
                            }
                            className={inputClass}
                          >
                            <option value="expense">Expense</option>
                            <option value="income">Income</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Category
                          </label>
                          <select
                            value={row.category}
                            onChange={(e) =>
                              updateBatchRow(row.rowId, { category: e.target.value as BatchReviewRow['category'] })
                            }
                            className={inputClass}
                          >
                            {categoryOptions.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Payment method
                          </label>
                          <select
                            value={row.paymentMethod}
                            onChange={(e) =>
                              updateBatchRow(row.rowId, {
                                paymentMethod: e.target.value as BatchReviewRow['paymentMethod'],
                              })
                            }
                            className={inputClass}
                          >
                            <option value="UPI - PhonePe">UPI - PhonePe</option>
                            <option value="UPI - GPay">UPI - GPay</option>
                            <option value="UPI - Paytm">UPI - Paytm</option>
                            <option value="Debit Card">Debit Card</option>
                            <option value="Bank Transfer">Bank Transfer</option>
                            <option value="Cash">Cash</option>
                          </select>
                        </div>
                      </div>

                      {row.crossFileOverlapReason && (
                        <div className="rounded-[8px] border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
                          {row.crossFileOverlapReason} Unchecked automatically to prevent double-counting — check the transaction above to include it anyway.
                        </div>
                      )}

                      {rowDuplicate && (
                        <div className="rounded-[8px] border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <span className="text-[var(--text-secondary)]">
                            Matches existing {formatShortDate(rowDuplicate.transaction.date)} entry ({rowDuplicate.transaction.merchant} ·{' '}
                            {formatINR(rowDuplicate.transaction.amount)}).
                          </span>
                          <label className="flex items-center gap-1.5 font-medium text-[var(--text-primary)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={row.keepDuplicate}
                              onChange={(e) => updateBatchRow(row.rowId, { keepDuplicate: e.target.checked })}
                              className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
                            />
                            Keep anyway
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={attachBatchProof}
                  onChange={(e) => setAttachBatchProof(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                />
                <span>Attach each uploaded screenshot as proof to its saved transaction(s)</span>
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-hairline)]">
                <Button variant="secondary" onClick={resetScanner} disabled={isSaving}>
                  Discard
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => void saveBatchTransactions()}
                  disabled={isSaving || batchRows.filter((row) => row.included).length === 0}
                >
                  {isSaving
                    ? 'Saving…'
                    : `Save ${batchRows.filter((row) => row.included).length} selected`}
                </Button>
              </div>
            </div>
          )}

          {scanState === 'awaiting_confirmation' && batchRows.length === 0 && (
            <form onSubmit={handleSubmit(onConfirmSubmit)} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                      Verify OCR details
                    </h2>
                    {ocrConfidence !== null ? (
                      <span
                        className="rounded-[5px] px-2 py-0.5 font-mono-tabular text-[11px] font-medium"
                        style={{
                          backgroundColor: ocrConfidence >= 65 ? 'var(--positive-soft)' : 'var(--warning-soft)',
                          color: ocrConfidence >= 65 ? 'var(--positive)' : 'var(--warning)',
                        }}
                      >
                        RapidOCR {ocrConfidence}% ({ocrEngine ?? 'opencv+rapidocr'})
                      </span>
                    ) : ocrEngine === 'pymupdf-text' ? (
                      <span
                        className="rounded-[5px] px-2 py-0.5 font-mono-tabular text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--positive-soft)',
                          color: 'var(--positive)',
                        }}
                      >
                        Digital PDF text (pymupdf-text)
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Review extracted fields before saving. Duplicate detection runs automatically on submit.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => addMoreInputRef.current?.click()}
                    disabled={isSaving}
                  >
                    + Add slips
                  </Button>
                  <Button variant="ghost" size="sm" onClick={resetScanner} disabled={isSaving}>
                    Reset
                  </Button>
                </div>
              </div>

              {ocrWarnings.length > 0 && (
                <div className="rounded-[10px] border border-[var(--warning)]/40 bg-[var(--warning-soft)] px-3.5 py-2.5 text-[12px] text-[var(--text-secondary)] space-y-0.5">
                  {ocrWarnings.map((warn, idx) => (
                    <div key={idx}>{warn}</div>
                  ))}
                </div>
              )}

              {rawOcrText && (
                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/45 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setShowRawOcr((prev) => !prev)}
                    className="text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {showRawOcr ? 'Hide extracted OCR text' : 'View extracted OCR text'}
                  </button>
                  {showRawOcr && (
                    <pre className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      {rawOcrText}
                    </pre>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                    Merchant
                  </label>
                  <input
                    {...register('merchant')}
                    placeholder="e.g. Campus Canteen"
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
                    Category
                  </label>
                  <select {...register('category')} className={inputClass}>
                    {CATEGORIES.map((cat) => (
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
                    <option value="UPI - PhonePe">UPI - PhonePe</option>
                    <option value="UPI - GPay">UPI - GPay</option>
                    <option value="UPI - Paytm">UPI - Paytm</option>
                    <option value="Debit Card">Debit Card</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cash">Cash</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                    UPI / Receipt reference (optional)
                  </label>
                  <input
                    {...register('upiRef')}
                    placeholder="e.g. PP/6343829104"
                    className={`${inputClass} font-mono-tabular`}
                  />
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                    Expense nature
                  </label>
                  <select {...register('expenseNature')} className={inputClass}>
                    <option value="variable">Variable spend</option>
                    <option value="fixed">Fixed commitment</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5">
                  Notes
                </label>
                <input {...register('notes')} className={inputClass} />
              </div>

              {extractedItems.length > 0 && (
                <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-[var(--text-primary)]">
                      Extracted receipt items ({extractedItems.length})
                    </span>
                    <span className="text-[var(--text-muted)]">
                      Saved alongside receipt metadata
                    </span>
                  </div>
                  <div className="divide-y divide-[var(--border-hairline)]">
                    {extractedItems.map((item, idx) => (
                      <div key={`ocr-item-${idx}`} className="py-1.5 flex items-center justify-between gap-2 text-[12px]">
                        <span className="text-[var(--text-primary)] truncate">
                          {item.qty}x {item.name}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono-tabular text-[var(--text-secondary)]">
                            {formatINR(item.price)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${item.name}`}
                            onClick={() => setExtractedItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-[var(--text-muted)] hover:text-[var(--negative)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-hairline)]">
                <Button variant="secondary" onClick={resetScanner}>
                  Discard
                </Button>
                <Button type="submit" variant="primary" disabled={isSubmitting || isSaving}>
                  Save to ledger
                </Button>
              </div>
            </form>
          )}

          {scanState === 'completed' && (
            <div className="py-10 text-center space-y-4">
              <div
                className="mx-auto flex h-11 w-11 items-center justify-center rounded-[10px]"
                style={{
                  backgroundColor: 'var(--positive-soft)',
                  color: 'var(--positive)',
                }}
              >
                <CheckCircle2 className="w-5 h-5" strokeWidth={1.5} />
              </div>
              <div>
                <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
                  Ledger updated
                </h2>
                <p className="mt-1.5 max-w-md mx-auto text-[13px] text-[var(--text-secondary)]">
                  {completionSummary}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="secondary" onClick={resetScanner}>
                  Scan another slip
                </Button>
                <Link to="/transactions">
                  <Button variant="primary">View in Transactions</Button>
                </Link>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
