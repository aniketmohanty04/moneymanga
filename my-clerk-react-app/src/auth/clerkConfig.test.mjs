import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readClerkClientConfig,
  resolveClerkNavigationTarget,
} from './clerkConfig.ts';

test('defaults Clerk auth routes to embedded application-domain paths', () => {
  const config = readClerkClientConfig({
    VITE_CLERK_PUBLISHABLE_KEY: 'pk_live_example123456',
    VITE_CLERK_PROXY_URL: 'https://moneymanga.vercel.app/__clerk/',
  });

  assert.equal(config.isConfigured, true);
  assert.equal(config.proxyUrl, 'https://moneymanga.vercel.app/__clerk');
  assert.equal(config.signInUrl, '/sign-in');
  assert.equal(config.signUpUrl, '/sign-up');
  assert.equal(config.signInFallbackRedirectUrl, '/');
  assert.equal(config.signUpFallbackRedirectUrl, '/');
  assert.equal(config.afterSignOutUrl, '/');
});

test('ignores hosted accounts.* URLs in env and falls back to embedded routes', () => {
  const config = readClerkClientConfig({
    VITE_CLERK_PUBLISHABLE_KEY: 'pk_live_example123456',
    VITE_CLERK_SIGN_IN_URL: 'https://accounts.moneymanga.vercel.app/sign-in',
    VITE_CLERK_SIGN_UP_URL: 'https://accounts.moneymanga.vercel.app/sign-up',
  });

  assert.equal(config.signInUrl, '/sign-in');
  assert.equal(config.signUpUrl, '/sign-up');
});

test('routes app-domain sign-in, sign-up, and SSO callbacks via React Router SPA navigation', () => {
  const origin = 'https://moneymanga.vercel.app';

  assert.deepEqual(
    resolveClerkNavigationTarget('/sign-in/sso-callback?code=abc', origin),
    { mode: 'spa', path: '/sign-in/sso-callback?code=abc' }
  );
  assert.deepEqual(
    resolveClerkNavigationTarget('https://moneymanga.vercel.app/sign-up/verify-email-address', origin),
    { mode: 'spa', path: '/sign-up/verify-email-address' }
  );
  assert.deepEqual(
    resolveClerkNavigationTarget('/', origin),
    { mode: 'spa', path: '/' }
  );
});

test('keeps external Google OAuth and /__clerk proxy endpoints as full browser navigations', () => {
  const origin = 'https://moneymanga.vercel.app';

  assert.deepEqual(
    resolveClerkNavigationTarget('https://accounts.google.com/o/oauth2/v2/auth?client_id=123', origin),
    { mode: 'external', href: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=123' }
  );
  assert.deepEqual(
    resolveClerkNavigationTarget('https://moneymanga.vercel.app/__clerk/v1/client/touch?redirect_url=%2F', origin),
    { mode: 'external', href: 'https://moneymanga.vercel.app/__clerk/v1/client/touch?redirect_url=%2F' }
  );
});

test('intercepts accidental accounts.moneymanga.vercel.app navigation back onto app routes', () => {
  const origin = 'https://moneymanga.vercel.app';

  assert.deepEqual(
    resolveClerkNavigationTarget('https://accounts.moneymanga.vercel.app/sign-in#/sso-callback', origin),
    { mode: 'spa', path: '/sign-in#/sso-callback' }
  );
  assert.deepEqual(
    resolveClerkNavigationTarget('https://accounts.moneymanga.vercel.app/sign-up', origin),
    { mode: 'spa', path: '/sign-up' }
  );
  assert.deepEqual(
    resolveClerkNavigationTarget('javascript:alert(1)', origin),
    { mode: 'noop' }
  );
});
