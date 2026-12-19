export interface ClerkClientConfig {
  publishableKey: string;
  proxyUrl: string;
  signInUrl: string;
  signUpUrl: string;
  signInFallbackRedirectUrl: string;
  signUpFallbackRedirectUrl: string;
  afterSignOutUrl: string;
  isConfigured: boolean;
}

export interface ClerkClientEnv {
  VITE_CLERK_PUBLISHABLE_KEY?: string;
  VITE_CLERK_PROXY_URL?: string;
  VITE_CLERK_SIGN_IN_URL?: string;
  VITE_CLERK_SIGN_UP_URL?: string;
  VITE_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL?: string;
  VITE_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL?: string;
  [key: string]: unknown;
}

function cleanEnvString(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^['"]|['"]$/g, '');
}

function cleanOptionalUrl(raw: string | undefined): string {
  return cleanEnvString(raw).replace(/\/+$/, '');
}

/**
 * Resolves Clerk configuration strictly using app-domain routes (/sign-in, /sign-up, /)
 * so Production builds on *.vercel.app never redirect to hosted accounts.* domains.
 */
export function readClerkClientConfig(env: ClerkClientEnv): ClerkClientConfig {
  const publishableKey = cleanEnvString(env.VITE_CLERK_PUBLISHABLE_KEY);
  const proxyUrl = cleanOptionalUrl(env.VITE_CLERK_PROXY_URL);

  const normalizeRoute = (raw: string | undefined, fallback: string): string => {
    const cleaned = cleanEnvString(raw);
    if (!cleaned) return fallback;
    // Reject any hosted Clerk Account Portal subdomain accidentally placed in env.
    if (/^https?:\/\/accounts\./i.test(cleaned)) {
      return fallback;
    }
    return cleaned;
  };

  return {
    publishableKey,
    proxyUrl,
    signInUrl: normalizeRoute(env.VITE_CLERK_SIGN_IN_URL, '/sign-in'),
    signUpUrl: normalizeRoute(env.VITE_CLERK_SIGN_UP_URL, '/sign-up'),
    signInFallbackRedirectUrl: normalizeRoute(
      env.VITE_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL,
      '/'
    ),
    signUpFallbackRedirectUrl: normalizeRoute(
      env.VITE_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL,
      '/'
    ),
    afterSignOutUrl: '/',
    isConfigured: publishableKey.startsWith('pk_') && publishableKey.length > 10,
  };
}

export type ClerkNavigationTarget =
  | { mode: 'spa'; path: string }
  | { mode: 'external'; href: string }
  | { mode: 'noop' };

/**
 * Classifies Clerk router navigation targets so React Router handles app pages
 * cleanly without hijacking external OAuth or /__clerk proxy redirects.
 */
export function resolveClerkNavigationTarget(
  to: string,
  currentOrigin: string
): ClerkNavigationTarget {
  const trimmed = to.trim();
  if (!trimmed) {
    return { mode: 'noop' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, currentOrigin);
  } catch {
    return { mode: 'noop' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { mode: 'noop' };
  }

  // Guard against any residual hosted accounts.* redirect attempts when proxy/app routing is active.
  if (
    parsed.hostname.startsWith('accounts.') &&
    !parsed.hostname.endsWith('.google.com')
  ) {
    const fallbackPath =
      parsed.pathname.startsWith('/sign-up') ? '/sign-up' : '/sign-in';
    return { mode: 'spa', path: `${fallbackPath}${parsed.search}${parsed.hash}` };
  }

  if (
    parsed.origin !== currentOrigin ||
    parsed.pathname === '/__clerk' ||
    parsed.pathname.startsWith('/__clerk/')
  ) {
    return { mode: 'external', href: parsed.toString() };
  }

  return {
    mode: 'spa',
    path: `${parsed.pathname}${parsed.search}${parsed.hash}`,
  };
}

export const clerkComponentAppearance = {
  variables: {
    colorPrimary: '#254e8e',
    borderRadius: '10px',
    fontFamily: '"IBM Plex Sans", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  elements: {
    cardBox: {
      boxShadow: 'var(--shadow-card)',
      border: '1px solid var(--border-hairline)',
    },
  },
};

export function readBrowserClerkConfig(): ClerkClientConfig {
  const metaEnv = (import.meta as ImportMeta & { env?: ClerkClientEnv }).env ?? {};
  return readClerkClientConfig(metaEnv);
}

