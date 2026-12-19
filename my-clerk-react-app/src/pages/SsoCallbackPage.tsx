import { AuthenticateWithRedirectCallback } from '@clerk/react';
import { Navigate } from 'react-router-dom';
import { readBrowserClerkConfig } from '../auth/clerkConfig';
import { useAppAuth } from '../auth/useAppAuth';

export function SsoCallbackPage() {
  const auth = useAppAuth();
  const clerkClientConfig = readBrowserClerkConfig();

  if (!auth.isClerkConfigured) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="mx-auto max-w-md py-12 text-center space-y-2">
      <p className="text-[13px] text-[var(--text-secondary)]">
        Completing sign-in…
      </p>
      <AuthenticateWithRedirectCallback
        signInUrl={clerkClientConfig.signInUrl}
        signUpUrl={clerkClientConfig.signUpUrl}
        signInFallbackRedirectUrl={clerkClientConfig.signInFallbackRedirectUrl}
        signUpFallbackRedirectUrl={clerkClientConfig.signUpFallbackRedirectUrl}
      />
    </div>
  );
}
