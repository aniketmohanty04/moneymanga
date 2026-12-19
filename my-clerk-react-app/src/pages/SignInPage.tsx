import { SignIn } from '@clerk/react';
import {
  clerkComponentAppearance,
  readBrowserClerkConfig,
} from '../auth/clerkConfig';
import { EmbeddedAuthShell } from '../components/auth/EmbeddedAuthShell';

export function SignInPage() {
  const clerkClientConfig = readBrowserClerkConfig();

  return (
    <EmbeddedAuthShell
      title="Sign in to MoneyManga"
      subtitle="Sync your ledger, budgets, and scanned receipts across devices."
    >
      <SignIn
        routing="path"
        path="/sign-in"
        signUpUrl={clerkClientConfig.signUpUrl}
        fallbackRedirectUrl={clerkClientConfig.signInFallbackRedirectUrl}
        signUpFallbackRedirectUrl={clerkClientConfig.signUpFallbackRedirectUrl}
        appearance={clerkComponentAppearance}
      />
    </EmbeddedAuthShell>
  );
}
