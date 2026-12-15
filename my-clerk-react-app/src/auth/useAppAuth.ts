import { createContext, useContext } from 'react';

export interface AuthTokenOptions {
  skipCache?: boolean;
}

export interface AppAuthState {
  isClerkConfigured: boolean;
  isClerkLoaded: boolean;
  isSignedIn: boolean;
  isGuestMode: boolean;
  userId: string | null;
  displayName: string;
  email: string;
  modeLabel: string;
  getToken: (options?: AuthTokenOptions) => Promise<string | null>;
  signOut: () => Promise<void>;
}

export const DEFAULT_GUEST_AUTH: AppAuthState = {
  isClerkConfigured: false,
  isClerkLoaded: true,
  isSignedIn: false,
  isGuestMode: true,
  userId: null,
  displayName: 'Guest',
  email: '',
  modeLabel: 'Guest mode (Local storage)',
  getToken: async () => null,
  signOut: async () => {},
};

export const AuthBridgeContext = createContext<AppAuthState>(DEFAULT_GUEST_AUTH);

export function useAppAuth(): AppAuthState {
  return useContext(AuthBridgeContext);
}
