import { SignUp } from '@clerk/react';
import {
  clerkComponentAppearance,
  readBrowserClerkConfig,
} from '../auth/clerkConfig';
import { EmbeddedAuthShell } from '../components/auth/EmbeddedAuthShell';

export function SignUpPage() {
  const clerkClientConfig = readBrowserClerkConfig();

  return (
    <EmbeddedAuthShell
      title="Create your MoneyManga account"
      subtitle="Start tracking your allowance, bills, and savings goals in one ledger."
    >
      <SignUp
        routing="path"
        path="/sign-up"
        signInUrl={clerkClientConfig.signInUrl}
        fallbackRedirectUrl={clerkClientConfig.signUpFallbackRedirectUrl}
        signInFallbackRedirectUrl={clerkClientConfig.signInFallbackRedirectUrl}
        appearance={clerkComponentAppearance}
      />
    </EmbeddedAuthShell>
  );
}
