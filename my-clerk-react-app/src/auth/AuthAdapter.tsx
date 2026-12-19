import React, { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/react';
import { AuthBridgeContext, type AppAuthState, type AuthTokenOptions } from './useAppAuth';
import {
  readBrowserClerkConfig,
  resolveClerkNavigationTarget,
} from './clerkConfig';

const clerkConfig = readBrowserClerkConfig();

function ClerkAuthBridge({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn, user } = useUser();
  const { getToken } = useAuth();
  const clerk = useClerk();

  const handleSignOut = useCallback(async () => {
    await clerk.signOut({ redirectUrl: clerkConfig.afterSignOutUrl });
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
  const navigate = useNavigate();

  const routerPush = useCallback(
    (to: string) => {
      const target = resolveClerkNavigationTarget(to, window.location.origin);
      if (target.mode === 'spa') {
        navigate(target.path);
      } else if (target.mode === 'external') {
        window.location.assign(target.href);
      }
    },
    [navigate]
  );

  const routerReplace = useCallback(
    (to: string) => {
      const target = resolveClerkNavigationTarget(to, window.location.origin);
      if (target.mode === 'spa') {
        navigate(target.path, { replace: true });
      } else if (target.mode === 'external') {
        window.location.replace(target.href);
      }
    },
    [navigate]
  );

  if (!clerkConfig.isConfigured) {
    return <>{children}</>;
  }

  return (
    <ClerkProvider
      publishableKey={clerkConfig.publishableKey}
      proxyUrl={clerkConfig.proxyUrl || undefined}
      signInUrl={clerkConfig.signInUrl}
      signUpUrl={clerkConfig.signUpUrl}
      signInFallbackRedirectUrl={clerkConfig.signInFallbackRedirectUrl}
      signUpFallbackRedirectUrl={clerkConfig.signUpFallbackRedirectUrl}
      afterSignOutUrl={clerkConfig.afterSignOutUrl}
      routerPush={routerPush}
      routerReplace={routerReplace}
    >
      <ClerkAuthBridge>{children}</ClerkAuthBridge>
    </ClerkProvider>
  );
}
