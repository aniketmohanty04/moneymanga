export const DEFAULT_CLERK_PROXY_URL = 'https://moneymanga.vercel.app/__clerk';
export const DEFAULT_CLERK_FAPI_URL = 'https://frontend-api.clerk.dev';

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-length',
]);

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'content-encoding',
  'content-length',
]);

export interface ClerkProxyEnv {
  CLERK_SECRET_KEY?: string;
  CLERK_PROXY_URL?: string;
  VITE_CLERK_PROXY_URL?: string;
  CLERK_FRONTEND_API_URL?: string;
}

export interface ClerkProxyDeps {
  env?: ClerkProxyEnv;
  fetchImpl?: typeof fetch;
}

function normalizeUrlValue(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
}

/**
 * Extracts the trusted client IP from Vercel edge headers without blindly
 * trusting client-supplied X-Forwarded-For values when Vercel edge metadata exists.
 */
export function resolveTrustedClientIp(headers: Headers): string {
  const vercelForwarded = headers.get('x-vercel-forwarded-for');
  if (vercelForwarded) {
    const firstIp = vercelForwarded.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }

  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  const fallbackForwarded = headers.get('x-forwarded-for');
  if (fallbackForwarded) {
    const firstIp = fallbackForwarded.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }

  return '';
}

/**
 * Resolves the upstream Clerk Frontend API URL from either Vercel's rewritten
 * query parameter (?__clerk_path=...) or a direct /__clerk/* path while preserving
 * all client query parameters.
 */
export function buildClerkTargetUrl(
  requestUrlString: string,
  fapiBaseUrl = DEFAULT_CLERK_FAPI_URL
): URL {
  const incoming = new URL(requestUrlString);
  const cleanBase = normalizeUrlValue(fapiBaseUrl) || DEFAULT_CLERK_FAPI_URL;
  const searchParams = new URLSearchParams(incoming.searchParams);

  let forwardPath = '';
  if (searchParams.has('__clerk_path')) {
    const rawSubpath = searchParams.get('__clerk_path') ?? '';
    searchParams.delete('__clerk_path');
    const cleanSubpath = rawSubpath.replace(/^\/+/, '');
    forwardPath = cleanSubpath ? `/${cleanSubpath}` : '/';
  } else {
    const stripped = incoming.pathname.replace(/^\/__clerk(?=\/|$)/, '');
    forwardPath = stripped.startsWith('/') ? stripped : `/${stripped}`;
  }

  const target = new URL(`${cleanBase}${forwardPath || '/'}`);
  const remainingQuery = searchParams.toString();
  if (remainingQuery) {
    target.search = remainingQuery;
  }
  return target;
}

/**
 * Builds sanitized upstream headers and injects Clerk's required proxy headers
 * alongside the trusted client IP.
 */
export function buildUpstreamHeaders(
  incomingHeaders: Headers,
  options: { proxyUrl: string; secretKey: string }
): Headers {
  const upstreamHeaders = new Headers();

  incomingHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      HOP_BY_HOP_REQUEST_HEADERS.has(lower) ||
      lower === 'clerk-secret-key' ||
      lower === 'clerk-proxy-url' ||
      lower === 'x-forwarded-for' ||
      lower.startsWith('x-vercel-')
    ) {
      return;
    }
    upstreamHeaders.append(key, value);
  });

  upstreamHeaders.set('Clerk-Proxy-Url', options.proxyUrl);
  upstreamHeaders.set('Clerk-Secret-Key', options.secretKey);

  const clientIp = resolveTrustedClientIp(incomingHeaders);
  if (clientIp) {
    upstreamHeaders.set('X-Forwarded-For', clientIp);
  }

  return upstreamHeaders;
}

/**
 * Filters hop-by-hop/encoding headers while preserving every Set-Cookie header
 * and Location redirect header verbatim.
 */
export function buildProxyResponseHeaders(upstreamHeaders: Headers): Headers {
  const responseHeaders = new Headers();

  upstreamHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_RESPONSE_HEADERS.has(lower) || lower === 'set-cookie') {
      return;
    }
    responseHeaders.append(key, value);
  });

  const headersWithGetSetCookie = upstreamHeaders as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookies =
    typeof headersWithGetSetCookie.getSetCookie === 'function'
      ? headersWithGetSetCookie.getSetCookie()
      : upstreamHeaders.get('set-cookie')
        ? [upstreamHeaders.get('set-cookie') as string]
        : [];

  for (const cookie of setCookies) {
    if (cookie) {
      responseHeaders.append('set-cookie', cookie);
    }
  }

  return responseHeaders;
}

export async function handleClerkProxyRequest(
  request: Request,
  deps: ClerkProxyDeps = {}
): Promise<Response> {
  const env = deps.env ?? (process.env as ClerkProxyEnv);
  const fetchImpl = deps.fetchImpl ?? fetch;

  const secretKey = env.CLERK_SECRET_KEY?.trim().replace(/^['"]|['"]$/g, '') || '';
  if (!secretKey) {
    return new Response(
      JSON.stringify({ error: 'Clerk Frontend API proxy is misconfigured: CLERK_SECRET_KEY is missing.' }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const proxyUrl =
    normalizeUrlValue(env.CLERK_PROXY_URL) ||
    normalizeUrlValue(env.VITE_CLERK_PROXY_URL) ||
    DEFAULT_CLERK_PROXY_URL;
  const fapiUrl = normalizeUrlValue(env.CLERK_FRONTEND_API_URL) || DEFAULT_CLERK_FAPI_URL;

  const targetUrl = buildClerkTargetUrl(request.url, fapiUrl);
  const upstreamHeaders = buildUpstreamHeaders(request.headers, {
    proxyUrl,
    secretKey,
  });

  const method = request.method.toUpperCase();
  let body: ArrayBuffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const rawBody = await request.arrayBuffer();
    if (rawBody.byteLength > 0) {
      body = rawBody;
    }
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetchImpl(targetUrl.toString(), {
      method,
      headers: upstreamHeaders,
      body,
      redirect: 'manual',
    });
  } catch {
    return new Response(
      JSON.stringify({ error: 'Upstream Clerk Frontend API request failed.' }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const responseHeaders = buildProxyResponseHeaders(upstreamRes.headers);
  const hasEmptyBody =
    method === 'HEAD' || upstreamRes.status === 204 || upstreamRes.status === 304;
  const responseBody = hasEmptyBody ? null : await upstreamRes.arrayBuffer();

  return new Response(responseBody, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: responseHeaders,
  });
}

export default {
  fetch(request: Request): Promise<Response> {
    return handleClerkProxyRequest(request);
  },
};
