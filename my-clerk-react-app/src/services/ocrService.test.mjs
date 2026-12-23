import assert from 'node:assert/strict';
import test from 'node:test';
import { runReceiptOcr, warmOcrService } from './ocrService.ts';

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

test('fetches fresh Clerk token per request and retries once with skipCache on 401 expiry during polling', async () => {
  const tokenCalls = [];
  const seenAuthHeaders = [];
  let requestTokenCalls = 0;

  const getAuthToken = async (opts) => {
    tokenCalls.push(Boolean(opts?.skipCache));
    if (opts?.skipCache) {
      return 'jwt-refreshed-2';
    }
    requestTokenCalls += 1;
    return requestTokenCalls === 1 ? 'jwt-initial-1' : 'jwt-cached-expired';
  };

  const mockFetch = async (url, init) => {
    seenAuthHeaders.push({ url: String(url), auth: init?.headers?.Authorization });
    if (String(url).endsWith('/api/transactions/upload')) {
      return new Response(
        JSON.stringify({ jobId: 'job_auth_refresh', status: 'processing', uploadedAt: '2026-12-15T10:00:00Z' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (init?.headers?.Authorization !== 'Bearer jwt-refreshed-2') {
      return new Response(
        JSON.stringify({ detail: 'Invalid Clerk session token: Signature has expired' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        jobId: 'job_auth_refresh',
        status: 'awaiting_confirmation',
        progressPct: 100,
        stage: 'Extraction ready for verification',
        engine: 'opencv+rapidocr',
        extracted: {
          merchant: 'Mess Hall',
          amount: 120,
          date: '2026-12-15',
          category: 'Food',
          expenseNature: 'variable',
          paymentMethod: 'UPI - GPay',
          upiRef: '',
          items: [],
          confidence: 94,
          rawText: 'Paid to Mess Hall Rs. 120',
          warnings: [],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const file = new File(['png'], 'mess.png', { type: 'image/png' });
  const result = await runReceiptOcr({
    file,
    todayIso: '2026-12-15',
    getAuthToken,
    fetchImpl: mockFetch,
    baseUrl: 'https://moneymanga-ocr.onrender.com',
    pollIntervalMs: 1,
  });

  assert.equal(result.extraction.merchant, 'Mess Hall');
  assert.deepEqual(tokenCalls, [false, false, true]);
  assert.equal(seenAuthHeaders[0].auth, 'Bearer jwt-initial-1');
  assert.equal(seenAuthHeaders[1].auth, 'Bearer jwt-cached-expired');
  assert.equal(seenAuthHeaders[2].auth, 'Bearer jwt-refreshed-2');
});

test('stops after one forced token refresh on persistent 401 without infinite retry loop', async () => {
  let fetchCount = 0;
  const mockFetch = async () => {
    fetchCount += 1;
    return new Response(
      JSON.stringify({ detail: 'Invalid Clerk session token: Signature has expired' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const file = new File(['png'], 'mess.png', { type: 'image/png' });
  await assert.rejects(
    runReceiptOcr({
      file,
      todayIso: '2026-12-15',
      getAuthToken: async () => 'stale-jwt',
      fetchImpl: mockFetch,
      baseUrl: 'https://moneymanga-ocr.onrender.com',
      pollIntervalMs: 1,
    }),
    /Signature has expired/
  );

  assert.equal(fetchCount, 2);
});

test('aborts signed-in OCR immediately if Clerk session returns null token', async () => {
  let fetched = false;
  const file = new File(['png'], 'mess.png', { type: 'image/png' });
  await assert.rejects(
    runReceiptOcr({
      file,
      todayIso: '2026-12-15',
      getAuthToken: async () => null,
      fetchImpl: async () => {
        fetched = true;
        return new Response('{}', { status: 200 });
      },
      baseUrl: 'https://moneymanga-ocr.onrender.com',
      pollIntervalMs: 1,
    }),
    /Clerk session expired/
  );

  assert.equal(fetched, false);
});

test('proactively refreshes nearly-expired Clerk JWT via skipCache before sending request', async () => {
  const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const nearExpiryJwt = `${b64url({ alg: 'RS256' })}.${b64url({ exp: nowSec + 3 })}.sig`;
  const freshJwt = `${b64url({ alg: 'RS256' })}.${b64url({ exp: nowSec + 60 })}.sig`;

  const seenAuth = [];
  const skipCacheFlags = [];
  const getAuthToken = async (opts) => {
    skipCacheFlags.push(Boolean(opts?.skipCache));
    return opts?.skipCache ? freshJwt : nearExpiryJwt;
  };

  const mockFetch = async (url, init) => {
    seenAuth.push(init?.headers?.Authorization);
    if (String(url).endsWith('/api/transactions/upload')) {
      return new Response(
        JSON.stringify({ jobId: 'job_proactive', status: 'processing', uploadedAt: '2026-12-15T10:00:00Z' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jobId: 'job_proactive',
        status: 'awaiting_confirmation',
        progressPct: 100,
        stage: 'Extraction ready for verification',
        engine: 'opencv+rapidocr',
        extracted: {
          merchant: 'Campus Mart',
          amount: 55,
          date: '2026-12-15',
          category: 'Shopping',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '',
          items: [],
          confidence: 95,
          rawText: 'Paid to Campus Mart Rs. 55',
          warnings: [],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const file = new File(['png'], 'mart.png', { type: 'image/png' });
  const result = await runReceiptOcr({
    file,
    todayIso: '2026-12-15',
    getAuthToken,
    fetchImpl: mockFetch,
    baseUrl: 'https://moneymanga-ocr.onrender.com',
    pollIntervalMs: 1,
  });

  assert.equal(result.extraction.merchant, 'Campus Mart');
  assert.deepEqual(seenAuth, [`Bearer ${freshJwt}`, `Bearer ${freshJwt}`]);
  assert.deepEqual(skipCacheFlags, [false, true, false, true]);
});

test('survives multiple Render cold-start 502 responses and transient mid-poll network blip', async () => {
  let uploadCalls = 0;
  let pollCalls = 0;

  const mockFetch = async (url) => {
    if (String(url).endsWith('/api/transactions/upload')) {
      uploadCalls += 1;
      if (uploadCalls <= 3) {
        return new Response('Deploying', { status: 502 });
      }
      return new Response(
        JSON.stringify({ jobId: 'job_multi_cold', status: 'processing', uploadedAt: '2026-12-19T14:00:00Z' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }

    pollCalls += 1;
    if (pollCalls === 1) {
      throw new TypeError('Failed to fetch');
    }
    if (pollCalls === 2) {
      return new Response('Bad gateway', { status: 502 });
    }
    return new Response(
      JSON.stringify({
        jobId: 'job_multi_cold',
        status: 'awaiting_confirmation',
        progressPct: 100,
        stage: 'Extraction ready for verification',
        engine: 'opencv+rapidocr',
        extracted: {
          merchant: 'Campus Tea',
          amount: 25,
          date: '2026-12-19',
          category: 'Food',
          expenseNature: 'variable',
          paymentMethod: 'UPI - GPay',
          upiRef: '',
          items: [],
          confidence: 98,
          rawText: 'Paid to Campus Tea Rs 25',
          warnings: [],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  // Also covers empty file.type fallback when file extension is valid (.png)
  const file = new File(['png-bytes'], 'slip-from-gallery.png', { type: '' });
  const result = await runReceiptOcr({
    file,
    todayIso: '2026-12-19',
    fetchImpl: mockFetch,
    baseUrl: 'https://moneymanga-ocr.onrender.com',
    pollIntervalMs: 1,
  });

  assert.equal(uploadCalls, 4);
  assert.equal(pollCalls, 3);
  assert.equal(result.extraction.merchant, 'Campus Tea');
});

test('warmOcrService pings /health on remote backend only and ignores failures', async () => {
  const pinged = [];
  await warmOcrService('http://127.0.0.1:8000', async (url) => {
    pinged.push(String(url));
    return new Response('{}', { status: 200 });
  });
  assert.equal(pinged.length, 0);

  await warmOcrService('https://moneymanga-ocr.onrender.com/', async (url) => {
    pinged.push(String(url));
    throw new TypeError('sleeping');
  });
  assert.deepEqual(pinged, ['https://moneymanga-ocr.onrender.com/health']);
});

test('emits image preparation stage and forwards dynamic backend progress stages cleanly', async () => {
  const stages = [];
  let pollStep = 0;
  const mockFetch = async (url) => {
    if (String(url).endsWith('/api/transactions/upload')) {
      return new Response(
        JSON.stringify({ jobId: 'job_stages', status: 'processing', uploadedAt: '2026-12-23T17:50:00Z' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    pollStep += 1;
    if (pollStep === 1) {
      return new Response(
        JSON.stringify({
          jobId: 'job_stages',
          status: 'processing',
          progressPct: 62,
          stage: 'Recognizing text (12/24 regions)…',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        jobId: 'job_stages',
        status: 'awaiting_confirmation',
        progressPct: 100,
        stage: 'Extraction ready for verification',
        engine: 'opencv+rapidocr',
        extracted: {
          merchant: 'Cafeteria',
          amount: 60,
          date: '2026-12-23',
          category: 'Food',
          expenseNature: 'variable',
          paymentMethod: 'UPI - PhonePe',
          upiRef: '',
          items: [],
          confidence: 97,
          rawText: 'Paid to Cafeteria Rs 60',
          warnings: [],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const file = new File(['png-bytes'], 'cafe.png', { type: 'image/png' });
  await runReceiptOcr({
    file,
    todayIso: '2026-12-23',
    fetchImpl: mockFetch,
    baseUrl: 'https://moneymanga-ocr.onrender.com',
    pollIntervalMs: 1,
    onProgress: (update) => stages.push(update),
  });

  assert.ok(stages.some((u) => u.progressPct === 10 && u.stage.includes('Preparing image')));
  assert.ok(stages.some((u) => u.progressPct === 62 && u.stage.includes('Recognizing text')));
  assert.equal(stages[stages.length - 1].progressPct, 100);
});



