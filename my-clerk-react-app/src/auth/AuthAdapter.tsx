import React, { useCallback } from 'react';
import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/react';
import { AuthBridgeContext, type AppAuthState, type AuthTokenOptions } from './useAppAuth';

const clerkPublishableKey =
  (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)
    ?.trim()
    .replace(/^['"]|['"]$/g, '') || '';

const clerkProxyUrl =
  (import.meta.env.VITE_CLERK_PROXY_URL as string | undefined)
    ?.trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/\/+$/, '') || '';

const isClerkKeyPresent =
  clerkPublishableKey.startsWith('pk_') && clerkPublishableKey.length > 10;

function ClerkAuthBridge({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn, user } = useUser();
  const { getToken } = useAuth();
  const clerk = useClerk();

  const handleSignOut = useCallback(async () => {
    await clerk.signOut({ redirectUrl: '/' });
  }, [clerk]);

  const handleGetToken = useCallback(
    async (options?: AuthTokenOptions) => {
      if (!isSignedIn) return null;
      try {
        return await getToken(options?.skipCache ? { skipCache: true } : undefined);
      } catch {
        return null;
      }
    },
    [getToken, isSignedIn]
  );

  const value: AppAuthState =
    isSignedIn && user
      ? {
          isClerkConfigured: true,
          isClerkLoaded: isLoaded,
          isSignedIn: true,
          isGuestMode: false,
          userId: user.id,
          displayName: user.fullName || user.firstName || 'Student Account',
          email: user.primaryEmailAddress?.emailAddress || '',
          modeLabel: 'Clerk account',
          getToken: handleGetToken,
          signOut: handleSignOut,
        }
      : {
          isClerkConfigured: true,
          isClerkLoaded: isLoaded,
          isSignedIn: false,
          isGuestMode: true,
          userId: null,
          displayName: 'Guest',
          email: '',
          modeLabel: 'Guest mode (Local storage)',
          getToken: handleGetToken,
          signOut: handleSignOut,
        };

  return (
    <AuthBridgeContext.Provider value={value}>
      {children}
    </AuthBridgeContext.Provider>
  );
}

export function AppAuthProvider({ children }: { children: React.ReactNode }) {
  if (!isClerkKeyPresent) {
    return <>{children}</>;
  }

  return (
    <ClerkProvider
      publishableKey={clerkPublishableKey}
      proxyUrl={clerkProxyUrl || undefined}
      afterSignOutUrl="/"
    >
      <ClerkAuthBridge>{children}</ClerkAuthBridge>
    </ClerkProvider>
  );
}
