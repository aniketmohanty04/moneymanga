import type { OcrExtractionResult, OcrParseInput } from '../domain/ocrParser';
import { configuredApiBaseUrl, normalizeApiBaseUrl, type AuthTokenGetter } from './apiClient.ts';

export interface OcrProgressUpdate {
  progressPct: number;
  stage: string;
}

export interface RunOcrOptions {
  file: File;
  slipHint?: OcrParseInput['slipHint'];
  todayIso: string;
  getAuthToken?: AuthTokenGetter;
  signal?: AbortSignal;
  onProgress?: (update: OcrProgressUpdate) => void;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  pollIntervalMs?: number;
  requestTimeoutMs?: number;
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
const ALLOWED_OCR_EXTENSIONS = /\.(?:jpe?g|png|webp|pdf)$/i;
const MAX_OCR_BYTES = 10 * 1024 * 1024;
const TRANSIENT_GATEWAY_STATUSES = new Set([502, 503, 504]);

function isAllowedOcrFile(file: File): boolean {
  if (file.type && ALLOWED_OCR_TYPES.has(file.type.toLowerCase())) {
    return true;
  }
  return !file.type && ALLOWED_OCR_EXTENSIONS.test(file.name);
}

export async function warmOcrService(
  baseUrl = configuredApiBaseUrl,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const normalizedBase = normalizeApiBaseUrl(baseUrl);
  if (!normalizedBase || isLocalTarget(normalizedBase)) {
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    await fetchImpl(`${normalizedBase}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
  } catch {
    // Opportunistic cold-start warmup should never surface errors on mount.
  } finally {
    clearTimeout(timer);
  }
}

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

function isLocalTarget(baseUrl: string): boolean {
  if (!baseUrl) return true;
  return /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(baseUrl);
}

function formatReachabilityError(targetBase: string, timedOut: boolean): string {
  const remote = !isLocalTarget(targetBase);
  if (timedOut) {
    return remote
      ? `Timed out waiting for the Python OCR service at ${targetBase}. Render Free Tier cold starts can take up to 60 seconds — please try again.`
      : 'Timed out waiting for the local Python OCR service.';
  }
  if (remote) {
    const originHint =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'your frontend domain';
    return `Could not reach the Python OCR service at ${targetBase}. Confirm the service is awake (/health) and CORS_ORIGINS includes ${originHint} (without a trailing slash).`;
  }
  return 'Could not reach the Python OCR service. Start ocr-service (uvicorn on port 8000) or enter details manually.';
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw new DOMException('OCR scan cancelled', 'AbortError');
  }
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (externalSignal?.aborted) {
      throw new DOMException('OCR scan cancelled', 'AbortError');
    }
    if (timedOut || (error instanceof DOMException && error.name === 'AbortError')) {
      throw new Error('__OCR_TIMEOUT__');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function isJwtExpiringSoon(token: string, bufferSeconds = 10): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((-base64.length % 4 + 4) % 4);
    const decoded = atob(padded);
    const payload = JSON.parse(decoded) as { exp?: unknown };
    if (typeof payload.exp !== 'number') return false;
    const nowSec = Math.floor(Date.now() / 1000);
    return payload.exp - nowSec <= bufferSeconds;
  } catch {
    return false;
  }
}

async function resolveAuthHeaders(
  getAuthToken: AuthTokenGetter | undefined,
  forceRefresh: boolean
): Promise<Record<string, string>> {
  if (!getAuthToken) {
    return {};
  }
  let token = await getAuthToken(forceRefresh ? { skipCache: true } : undefined);
  if (!forceRefresh && token && isJwtExpiringSoon(token, 10)) {
    const refreshed = await getAuthToken({ skipCache: true });
    if (refreshed && refreshed.trim()) {
      token = refreshed;
    }
  }
  if (!token || !token.trim()) {
    throw new Error(
      'Your Clerk session expired or could not be refreshed. Please sign in again to scan receipts.'
    );
  }
  return { Authorization: `Bearer ${token.trim()}` };
}

async function fetchWithFreshAuth(
  fetchImpl: typeof fetch,
  url: string,
  buildInit: () => RequestInit,
  getAuthToken: AuthTokenGetter | undefined,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const headers = await resolveAuthHeaders(getAuthToken, false);
  const firstInit = buildInit();
  const res = await fetchWithTimeout(
    fetchImpl,
    url,
    {
      ...firstInit,
      headers: {
        ...(firstInit.headers as Record<string, string> | undefined),
        ...headers,
      },
    },
    timeoutMs,
    externalSignal
  );

  // If the 60s Clerk JWT expired in transit or near boundary, force-refresh once and retry once.
  if (res.status === 401 && getAuthToken) {
    const freshHeaders = await resolveAuthHeaders(getAuthToken, true);
    const retryInit = buildInit();
    return fetchWithTimeout(
      fetchImpl,
      url,
      {
        ...retryInit,
        headers: {
          ...(retryInit.headers as Record<string, string> | undefined),
          ...freshHeaders,
        },
      },
      timeoutMs,
      externalSignal
    );
  }

  return res;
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

async function optimizeOcrUploadFile(file: File): Promise<File> {
  if (
    file.type === 'application/pdf' ||
    file.name.toLowerCase().endsWith('.pdf') ||
    typeof document === 'undefined' ||
    typeof createImageBitmap !== 'function'
  ) {
    return file;
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const maxEdge = 1280;
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= maxEdge || bitmap.width <= 0 || bitmap.height <= 0) {
      return file;
    }

    const scale = maxEdge / longest;
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    const outputType = file.type === 'image/png' && file.size < 900_000 ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outputType, outputType === 'image/jpeg' ? 0.9 : undefined)
    );
    if (!blob || blob.size <= 0 || blob.size >= file.size) {
      return file;
    }

    const ext = outputType === 'image/png' ? 'png' : 'jpg';
    const stem = file.name.replace(/\.[^.]+$/, '') || 'slip';
    return new File([blob], `${stem}.${ext}`, { type: outputType });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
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
  pollIntervalMs,
  requestTimeoutMs = 65_000,
}: RunOcrOptions): Promise<RunOcrOutcome> {
  if (!isAllowedOcrFile(file)) {
    throw new Error('Choose a JPG, PNG, WebP, or PDF file for Python OCR.');
  }
  if (file.size <= 0 || file.size > MAX_OCR_BYTES) {
    throw new Error('OCR upload must be between 1 byte and 10 MB.');
  }

  const normalizedBase = normalizeApiBaseUrl(baseUrl);
  if (!normalizedBase && import.meta.env?.PROD) {
    throw new Error(
      'Python OCR backend URL (VITE_API_BASE_URL) is not configured in this production build.'
    );
  }

  onProgress?.({ progressPct: 10, stage: 'Preparing image for Python OCR…' });
  const uploadFile = await optimizeOcrUploadFile(file);
  if (signal?.aborted) {
    throw new DOMException('OCR scan cancelled', 'AbortError');
  }

  onProgress?.({ progressPct: 14, stage: 'Uploading slip to Python OCR service…' });

  const buildFormData = () => {
    const fd = new FormData();
    fd.append('file', uploadFile);
    fd.append('sourceHint', slipHint);
    fd.append('todayIso', todayIso);
    return fd;
  };

  const uploadUrl = `${normalizedBase}/api/transactions/upload`;
  const remoteBackend = !isLocalTarget(normalizedBase);
  const fastTestMode = pollIntervalMs !== undefined && pollIntervalMs < 50;
  const effectivePollIntervalMs = pollIntervalMs ?? (remoteBackend ? 1000 : 400);
  const coldStartDelaysMs = fastTestMode
    ? [2, 2, 2, 2, 2]
    : [2500, 4000, 6000, 8000, 10000];
  const maxUploadAttempts = remoteBackend ? coldStartDelaysMs.length + 1 : 1;
  let uploadRes: Response | null = null;

  for (let attempt = 0; attempt < maxUploadAttempts; attempt += 1) {
    try {
      uploadRes = await fetchWithFreshAuth(
        fetchImpl,
        uploadUrl,
        () => ({
          method: 'POST',
          body: buildFormData(),
        }),
        getAuthToken,
        requestTimeoutMs,
        signal
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      if (error instanceof Error && error.message.includes('Clerk session expired')) {
        throw error;
      }
      const timedOut = error instanceof Error && error.message === '__OCR_TIMEOUT__';
      throw new Error(formatReachabilityError(normalizedBase, timedOut));
    }

    const transientColdGateway =
      remoteBackend &&
      attempt < maxUploadAttempts - 1 &&
      TRANSIENT_GATEWAY_STATUSES.has(uploadRes.status);
    if (!transientColdGateway) {
      break;
    }
    onProgress?.({
      progressPct: Math.min(24, 15 + attempt * 2),
      stage: `Waking up Python OCR service (cold start, retry ${attempt + 1}/${maxUploadAttempts - 1})…`,
    });
    await sleepWithAbort(coldStartDelaysMs[attempt] ?? 2500, signal);
  }

  if (!uploadRes) {
    throw new Error(formatReachabilityError(normalizedBase, false));
  }

  if (!uploadRes.ok) {
    if (uploadRes.status === 401 || uploadRes.status === 403) {
      const detail = await readApiError(uploadRes, 'Authentication was rejected by the OCR service.');
      if (/Unable to find a signing key|Invalid issuer|verifier is not configured/i.test(detail)) {
        throw new Error(
          `${detail} Confirm the OCR service Clerk configuration matches this deployment's Clerk Production instance.`
        );
      }
      throw new Error(`${detail} Please sign in again and retry.`);
    }
    const detail = await readApiError(uploadRes, `Python OCR upload failed (HTTP ${uploadRes.status}).`);
    throw new Error(detail);
  }

  const uploaded = (await uploadRes.json()) as UploadResponse;
  onProgress?.({ progressPct: 24, stage: 'Queued in Python RapidOCR worker…' });

  const scanStartedAt = Date.now();
  const maxPollAttempts = pollIntervalMs === undefined && remoteBackend ? 150 : 225;
  let consecutivePollBlips = 0;
  for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
    await sleepWithAbort(effectivePollIntervalMs, signal);

    let pollRes: Response;
    try {
      pollRes = await fetchWithFreshAuth(
        fetchImpl,
        `${normalizedBase}/api/jobs/${encodeURIComponent(uploaded.jobId)}`,
        () => ({
          method: 'GET',
        }),
        getAuthToken,
        requestTimeoutMs,
        signal
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      if (error instanceof Error && error.message.includes('Clerk session expired')) {
        throw error;
      }
      const timedOut = error instanceof Error && error.message === '__OCR_TIMEOUT__';
      if (!timedOut && remoteBackend && consecutivePollBlips < 3 && attempt < maxPollAttempts - 1) {
        consecutivePollBlips += 1;
        continue;
      }
      throw new Error(
        timedOut
          ? formatReachabilityError(normalizedBase, true)
          : `Lost connection to the Python OCR service${normalizedBase ? ` at ${normalizedBase}` : ''} while checking job status.`
      );
    }

    if (!pollRes.ok) {
      if (pollRes.status === 401 || pollRes.status === 403) {
        const detail = await readApiError(pollRes, 'Authentication was rejected while polling OCR job.');
        throw new Error(`${detail} Please sign in again and retry.`);
      }
      if (
        remoteBackend &&
        TRANSIENT_GATEWAY_STATUSES.has(pollRes.status) &&
        consecutivePollBlips < 3 &&
        attempt < maxPollAttempts - 1
      ) {
        consecutivePollBlips += 1;
        continue;
      }
      const detail = await readApiError(pollRes, `OCR job status failed (HTTP ${pollRes.status}).`);
      throw new Error(detail);
    }

    consecutivePollBlips = 0;

    const job = (await pollRes.json()) as JobResponse;
    const elapsedSec = Math.floor((Date.now() - scanStartedAt) / 1000);
    const baseStage = job.stage ?? 'Running Python OCR…';
    onProgress?.({
      progressPct: job.progressPct ?? Math.min(92, 35 + Math.round((attempt / 30) * 45)),
      stage:
        job.status === 'processing' && elapsedSec >= 3
          ? `${baseStage} (${elapsedSec}s)`
          : baseStage,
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

  throw new Error(
    remoteBackend
      ? `Python OCR service at ${normalizedBase} timed out waiting for the extraction job to finish.`
      : 'Python OCR timed out waiting for the extraction job to finish.'
  );
}
