import assert from 'node:assert/strict';
import test from 'node:test';
import { runReceiptOcr } from './ocrService.ts';

test('uploads image to Python OCR backend, sends Bearer token, polls job, and returns extracted receipt', async () => {
  const requests = [];
  let pollCount = 0;

  const mockFetch = async (url, init) => {
    requests.push({ url, method: init?.method, headers: init?.headers });
    if (String(url).endsWith('/api/transactions/upload')) {
      return new Response(
        JSON.stringify({
          jobId: 'job_ocr_123',
          status: 'processing',
          uploadedAt: '2026-12-15T10:00:00Z',
        }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }

    pollCount += 1;
    if (pollCount === 1) {
      return new Response(
        JSON.stringify({
          jobId: 'job_ocr_123',
          status: 'processing',
          progressPct: 45,
          stage: 'Running Python RapidOCR…',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        jobId: 'job_ocr_123',
        status: 'awaiting_confirmation',
        progressPct: 100,
        stage: 'Extraction ready for verification',
        engine: 'opencv+rapidocr',
        extracted: {
          merchant: 'Annapurna Mess',
          amount: 450,
          date: '2026-12-15',
          category: 'Food',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '634382910412',
          items: [{ name: 'Veg Thali', qty: 1, price: 450 }],
          confidence: 92,
          rawText: 'Paid to Annapurna Mess Rs. 450',
          warnings: [],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const progress = [];
  const file = new File(['png-bytes'], 'mess.png', { type: 'image/png' });
  const result = await runReceiptOcr({
    file,
    slipHint: 'phonepe',
    todayIso: '2026-12-15',
    getAuthToken: async () => 'clerk-jwt-token',
    onProgress: (update) => progress.push(update.progressPct),
    fetchImpl: mockFetch,
    baseUrl: 'http://127.0.0.1:8000',
    pollIntervalMs: 1,
  });

  assert.equal(result.jobId, 'job_ocr_123');
  assert.equal(result.engine, 'opencv+rapidocr');
  assert.equal(result.extraction.merchant, 'Annapurna Mess');
  assert.equal(result.extraction.amount, 450);
  assert.equal(requests[0].headers.Authorization, 'Bearer clerk-jwt-token');
  assert.equal(requests[1].url, 'http://127.0.0.1:8000/api/jobs/job_ocr_123');
  assert.ok(progress.includes(100));
});

test('surfaces Python OCR job failures cleanly without fake fallback data', async () => {
  const mockFetch = async (url) => {
    if (String(url).endsWith('/api/transactions/upload')) {
      return new Response(
        JSON.stringify({ jobId: 'job_fail', status: 'processing', uploadedAt: '2026-12-15T10:00:00Z' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jobId: 'job_fail',
        status: 'failed',
        error: 'Python OCR could not detect readable text.',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const file = new File(['blank'], 'blank.png', { type: 'image/png' });
  await assert.rejects(
    runReceiptOcr({
      file,
      todayIso: '2026-12-15',
      fetchImpl: mockFetch,
      baseUrl: 'http://127.0.0.1:8000',
      pollIntervalMs: 1,
    }),
    /Python OCR could not detect readable text/
  );
});

test('reports unreachable Python OCR service clearly', async () => {
  const file = new File(['png'], 'slip.png', { type: 'image/png' });
  assert.rejects(
    runReceiptOcr({
      file,
      todayIso: '2026-12-15',
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
      baseUrl: 'http://127.0.0.1:8000',
      pollIntervalMs: 1,
    }),
    /Could not reach the Python OCR service/
  );
});

test('preserves multi-transaction history rows returned by Python OCR backend', async () => {
  const mockFetch = async (url) => {
    if (String(url).endsWith('/api/transactions/upload')) {
      return new Response(
        JSON.stringify({ jobId: 'job_hist', status: 'processing', uploadedAt: '2026-12-15T10:00:00Z' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jobId: 'job_hist',
        status: 'awaiting_confirmation',
        progressPct: 100,
        stage: 'Extraction ready for verification',
        engine: 'opencv+rapidocr',
        extracted: {
          merchant: 'R Jayapriya',
          amount: 10,
          date: '2026-12-01',
          category: 'Miscellaneous',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '',
          items: [],
          transactions: [
            {
              type: 'expense',
              merchant: 'R Jayapriya',
              amount: 10,
              date: '2026-12-01',
              category: 'Miscellaneous',
              expenseNature: 'variable',
              paymentMethod: 'UPI - PhonePe',
              upiRef: '',
              notes: 'Extracted from history screenshot',
            },
            {
              type: 'expense',
              merchant: 'PURPLEFOODS',
              amount: 30,
              date: '2026-12-01',
              category: 'Food',
              expenseNature: 'variable',
              paymentMethod: 'UPI - PhonePe',
              upiRef: '',
              notes: 'Extracted from history screenshot',
            },
          ],
          confidence: 97,
          rawText: 'History\nR Jayapriya 10\nPURPLEFOODS 30',
          warnings: ['Detected 2 separate transactions in this history screenshot. Review each row before saving.'],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const file = new File(['jpg-bytes'], 'history.jpg', { type: 'image/jpeg' });
  const result = await runReceiptOcr({
    file,
    slipHint: 'phonepe',
    todayIso: '2026-12-15',
    fetchImpl: mockFetch,
    baseUrl: 'http://127.0.0.1:8000',
    pollIntervalMs: 1,
  });

  assert.equal(result.extraction.transactions?.length, 2);
  assert.equal(result.extraction.transactions?.[1].merchant, 'PURPLEFOODS');
  assert.equal(result.extraction.transactions?.[1].category, 'Food');
});

test('reports remote Render reachability and CORS guidance without localhost instructions', async () => {
  const file = new File(['png'], 'slip.png', { type: 'image/png' });
  await assert.rejects(
    runReceiptOcr({
      file,
      todayIso: '2026-12-15',
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
      baseUrl: 'https://moneymanga-ocr.onrender.com/',
      pollIntervalMs: 1,
    }),
    /https:\/\/moneymanga-ocr\.onrender\.com.*CORS_ORIGINS/
  );
});

test('retries once when remote Render backend returns transient 503 during cold start', async () => {
  let uploadCalls = 0;
  const mockFetch = async (url) => {
    if (String(url) === 'https://moneymanga-ocr.onrender.com/api/transactions/upload') {
      uploadCalls += 1;
      if (uploadCalls === 1) {
        return new Response('Service starting', { status: 503 });
      }
      return new Response(
        JSON.stringify({ jobId: 'job_cold_ok', status: 'processing', uploadedAt: '2026-12-15T10:00:00Z' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jobId: 'job_cold_ok',
        status: 'awaiting_confirmation',
        progressPct: 100,
        stage: 'Extraction ready for verification',
        engine: 'opencv+rapidocr',
        extracted: {
          merchant: 'Campus Cafe',
          amount: 80,
          date: '2026-12-15',
          category: 'Food',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '',
          items: [],
          confidence: 95,
          rawText: 'Paid to Campus Cafe Rs. 80',
          warnings: [],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const file = new File(['png'], 'slip.png', { type: 'image/png' });
  const result = await runReceiptOcr({
    file,
    todayIso: '2026-12-15',
    fetchImpl: mockFetch,
    baseUrl: 'https://moneymanga-ocr.onrender.com/',
    pollIntervalMs: 1,
  });

  assert.equal(uploadCalls, 2);
  assert.equal(result.extraction.merchant, 'Campus Cafe');
});

