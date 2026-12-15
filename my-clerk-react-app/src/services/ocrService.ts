import type { OcrExtractionResult, OcrParseInput } from '../domain/ocrParser';
import { configuredApiBaseUrl } from './apiClient.ts';

export interface OcrProgressUpdate {
  progressPct: number;
  stage: string;
}

export interface RunOcrOptions {
  file: File;
  slipHint?: OcrParseInput['slipHint'];
  todayIso: string;
  getAuthToken?: () => Promise<string | null>;
  signal?: AbortSignal;
  onProgress?: (update: OcrProgressUpdate) => void;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  pollIntervalMs?: number;
}

export interface RunOcrOutcome {
  extraction: OcrExtractionResult;
  jobId: string;
  engine: string;
}

interface UploadResponse {
  jobId: string;
  status: 'processing';
  uploadedAt: string;
}

interface JobResponse {
  jobId: string;
  status: 'processing' | 'awaiting_confirmation' | 'failed';
  progressPct?: number;
  stage?: string;
  engine?: string;
  extracted?: OcrExtractionResult;
  error?: string;
}

const ALLOWED_OCR_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const MAX_OCR_BYTES = 10 * 1024 * 1024;

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('OCR scan cancelled', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('OCR scan cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: string; error?: { message?: string } };
    if (typeof body.detail === 'string' && body.detail.trim()) return body.detail;
    if (typeof body.error?.message === 'string' && body.error.message.trim()) return body.error.message;
  } catch {
    const text = await res.text().catch(() => '');
    if (text.trim()) return text.trim();
  }
  return fallback;
}

export async function runReceiptOcr({
  file,
  slipHint = 'upi',
  todayIso,
  getAuthToken,
  signal,
  onProgress,
  fetchImpl = fetch,
  baseUrl = configuredApiBaseUrl,
  pollIntervalMs = 250,
}: RunOcrOptions): Promise<RunOcrOutcome> {
  if (!ALLOWED_OCR_TYPES.has(file.type)) {
    throw new Error('Choose a JPG, PNG, WebP, or PDF file for Python OCR.');
  }
  if (file.size <= 0 || file.size > MAX_OCR_BYTES) {
    throw new Error('OCR upload must be between 1 byte and 10 MB.');
  }

  const normalizedBase = baseUrl.replace(/\/$/, '');
  const token = getAuthToken ? await getAuthToken() : null;
  const authHeaders: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};

  onProgress?.({ progressPct: 12, stage: 'Uploading slip to Python OCR service…' });

  const formData = new FormData();
  formData.append('file', file);
  formData.append('sourceHint', slipHint);
  formData.append('todayIso', todayIso);

  let uploadRes: Response;
  try {
    uploadRes = await fetchImpl(`${normalizedBase}/api/transactions/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: formData,
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error(
      'Could not reach the Python OCR service. Start ocr-service (uvicorn on port 8000) or enter details manually.'
    );
  }

  if (!uploadRes.ok) {
    const detail = await readApiError(uploadRes, `Python OCR upload failed (HTTP ${uploadRes.status}).`);
    throw new Error(detail);
  }

  const uploaded = (await uploadRes.json()) as UploadResponse;
  onProgress?.({ progressPct: 28, stage: 'Queued in Python RapidOCR worker…' });

  for (let attempt = 0; attempt < 120; attempt += 1) {
    await sleepWithAbort(pollIntervalMs, signal);

    let pollRes: Response;
    try {
      pollRes = await fetchImpl(`${normalizedBase}/api/jobs/${encodeURIComponent(uploaded.jobId)}`, {
        method: 'GET',
        headers: authHeaders,
        signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new Error('Lost connection to the Python OCR service while checking job status.');
    }

    if (!pollRes.ok) {
      const detail = await readApiError(pollRes, `OCR job status failed (HTTP ${pollRes.status}).`);
      throw new Error(detail);
    }

    const job = (await pollRes.json()) as JobResponse;
    onProgress?.({
      progressPct: job.progressPct ?? Math.min(92, 35 + attempt * 5),
      stage: job.stage ?? 'Running Python OCR…',
    });

    if (job.status === 'failed') {
      throw new Error(job.error || 'Python OCR could not extract readable text from this file.');
    }

    if (job.status === 'awaiting_confirmation' && job.extracted) {
      onProgress?.({ progressPct: 100, stage: 'Extraction ready for verification' });
      return {
        extraction: job.extracted,
        jobId: job.jobId,
        engine: job.engine ?? 'python-ocr',
      };
    }
  }

  throw new Error('Python OCR timed out waiting for the extraction job to finish.');
}
