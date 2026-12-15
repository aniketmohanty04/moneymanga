import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildClerkTargetUrl,
  handleClerkProxyRequest,
  resolveTrustedClientIp,
} from './clerk-proxy.ts';

test('forwards rewritten /__clerk/* path and preserves client query string', () => {
  const target = buildClerkTargetUrl(
    'https://moneymanga.vercel.app/api/clerk-proxy?__clerk_path=v1%2Fclient%2Fsessions&__clerk_api_version=2025-11-10&_clerk_js_version=5.0.0'
  );
  assert.equal(
    target.toString(),
    'https://frontend-api.clerk.dev/v1/client/sessions?__clerk_api_version=2025-11-10&_clerk_js_version=5.0.0'
  );
});

test('forwards direct /__clerk root and nested paths cleanly', () => {
  assert.equal(
    buildClerkTargetUrl('https://moneymanga.vercel.app/__clerk').toString(),
    'https://frontend-api.clerk.dev/'
  );
  assert.equal(
    buildClerkTargetUrl('https://moneymanga.vercel.app/api/clerk-proxy?__clerk_path=').toString(),
    'https://frontend-api.clerk.dev/'
  );
  assert.equal(
    buildClerkTargetUrl('https://moneymanga.vercel.app/__clerk/.well-known/jwks.json').toString(),
    'https://frontend-api.clerk.dev/.well-known/jwks.json'
  );
});

test('filters hop-by-hop headers, strips spoofed client secrets, and injects trusted Vercel IP', async () => {
  let capturedUrl = '';
  let capturedInit = null;

  const mockFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
        'content-length': '999',
        'transfer-encoding': 'chunked',
        connection: 'keep-alive',
      },
    });
  };

  const req = new Request(
    'https://moneymanga.vercel.app/api/clerk-proxy?__clerk_path=v1/client&foo=bar',
    {
      method: 'GET',
      headers: {
        host: 'moneymanga.vercel.app',
        connection: 'keep-alive',
        'clerk-secret-key': 'sk_spoofed',
        'clerk-proxy-url': 'https://evil.example/__clerk',
        'x-forwarded-for': '198.51.100.99',
        'x-vercel-forwarded-for': '203.0.113.42, 10.0.0.1',
        'x-vercel-id': 'bom1::abc',
        'user-agent': 'MoneyManga-Test/1.0',
      },
    }
  );

  const res = await handleClerkProxyRequest(req, {
    env: {
      CLERK_SECRET_KEY: 'sk_live_real_secret',
      CLERK_PROXY_URL: 'https://moneymanga.vercel.app/__clerk',
    },
    fetchImpl: mockFetch,
  });

  assert.equal(capturedUrl, 'https://frontend-api.clerk.dev/v1/client?foo=bar');
  assert.equal(capturedInit.method, 'GET');
  assert.equal(capturedInit.body, undefined);
  assert.equal(capturedInit.redirect, 'manual');

  const sentHeaders = capturedInit.headers;
  assert.equal(sentHeaders.get('clerk-proxy-url'), 'https://moneymanga.vercel.app/__clerk');
  assert.equal(sentHeaders.get('clerk-secret-key'), 'sk_live_real_secret');
  assert.equal(sentHeaders.get('x-forwarded-for'), '203.0.113.42');
  assert.equal(sentHeaders.get('user-agent'), 'MoneyManga-Test/1.0');
  assert.equal(sentHeaders.get('host'), null);
  assert.equal(sentHeaders.get('connection'), null);
  assert.equal(sentHeaders.get('x-vercel-forwarded-for'), null);
  assert.equal(sentHeaders.get('x-vercel-id'), null);

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-encoding'), null);
  assert.equal(res.headers.get('content-length'), null);
  assert.equal(res.headers.get('transfer-encoding'), null);
  assert.equal(res.headers.get('connection'), null);
  assert.equal(res.headers.get('content-type'), 'application/json');
});

test('forwards POST request bodies cleanly without mutating payload', async () => {
  let receivedBodyText = '';
  let receivedContentType = '';

  const mockFetch = async (_url, init) => {
    receivedBodyText = new TextDecoder().decode(init.body);
    receivedContentType = init.headers.get('content-type') || '';
    return new Response(JSON.stringify({ response: { id: 'sia_123' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const payload = 'identifier=student%40college.edu&strategy=email_code';
  const req = new Request(
    'https://moneymanga.vercel.app/api/clerk-proxy?__clerk_path=v1/client/sign_ins',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-real-ip': '192.0.2.55',
      },
      body: payload,
    }
  );

  const res = await handleClerkProxyRequest(req, {
    env: { CLERK_SECRET_KEY: 'sk_live_test' },
    fetchImpl: mockFetch,
  });

  assert.equal(res.status, 200);
  assert.equal(receivedContentType, 'application/x-www-form-urlencoded');
  assert.equal(receivedBodyText, payload);
  assert.deepEqual(await res.json(), { response: { id: 'sia_123' } });
});

test('preserves redirect status, Location header, and multiple Set-Cookie headers', async () => {
  const upstreamHeaders = new Headers({
    location: 'https://accounts.google.com/o/oauth2/v2/auth?state=xyz',
  });
  upstreamHeaders.append('set-cookie', '__client=abc; Path=/; HttpOnly; Secure; SameSite=Lax');
  upstreamHeaders.append('set-cookie', '__session=xyz; Path=/; Secure; SameSite=Lax');

  const mockFetch = async () =>
    new Response(null, {
      status: 302,
      headers: upstreamHeaders,
    });

  const req = new Request(
    'https://moneymanga.vercel.app/api/clerk-proxy?__clerk_path=v1/oauth_callback',
    {
      method: 'GET',
      headers: { 'x-vercel-forwarded-for': '203.0.113.9' },
    }
  );

  const res = await handleClerkProxyRequest(req, {
    env: { CLERK_SECRET_KEY: 'sk_live_test' },
    fetchImpl: mockFetch,
  });

  assert.equal(res.status, 302);
  assert.equal(
    res.headers.get('location'),
    'https://accounts.google.com/o/oauth2/v2/auth?state=xyz'
  );
  assert.deepEqual(res.headers.getSetCookie(), [
    '__client=abc; Path=/; HttpOnly; Secure; SameSite=Lax',
    '__session=xyz; Path=/; Secure; SameSite=Lax',
  ]);
});

test('fails closed with 500 when CLERK_SECRET_KEY is missing', async () => {
  let upstreamCalled = false;
  const req = new Request(
    'https://moneymanga.vercel.app/api/clerk-proxy?__clerk_path=v1/client',
    { method: 'GET' }
  );

  const res = await handleClerkProxyRequest(req, {
    env: {},
    fetchImpl: async () => {
      upstreamCalled = true;
      return new Response('ok', { status: 200 });
    },
  });

  assert.equal(upstreamCalled, false);
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.match(body.error, /CLERK_SECRET_KEY/);
});

test('resolveTrustedClientIp prefers x-vercel-forwarded-for over spoofed headers', () => {
  const headers = new Headers({
    'x-forwarded-for': '198.51.100.77',
    'x-real-ip': '192.0.2.10',
    'x-vercel-forwarded-for': '203.0.113.88, 10.1.0.2',
  });
  assert.equal(resolveTrustedClientIp(headers), '203.0.113.88');
});
