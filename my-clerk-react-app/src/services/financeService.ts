import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppAuth } from '../auth/useAppAuth';
import { useFinanceStore } from '../store/useFinanceStore';
import { ApiClient, configuredApiBaseUrl, isBackendConfigured } from './apiClient';
import { API_ENDPOINTS } from './endpoints';

/**
 * Dual-mode storage & API facade:
 * - Guest mode (signed out): always stores locally in browser localStorage.
 * - Clerk signed-in mode: finance records persist in Supabase under the
 *   authenticated Clerk user and are protected by row-level security.
 */
export function useStorageMode(): {
  mode: 'guest-local' | 'clerk-supabase';
  label: string;
  isDbConnected: boolean;
} {
  const auth = useAppAuth();
  const { financeSyncStatus } = useFinanceStore();
  if (!auth.isSignedIn) {
    return {
      mode: 'guest-local',
      label: 'Guest mode · Stored locally in browser',
      isDbConnected: false,
    };
  }
  return {
    mode: 'clerk-supabase',
    label: financeSyncStatus === 'ready'
      ? 'Clerk authenticated · Finance data in Supabase'
      : financeSyncStatus === 'error'
        ? 'Clerk authenticated · Supabase sync failed'
        : 'Clerk authenticated · Connecting to Supabase',
    isDbConnected: financeSyncStatus === 'ready',
  };
}

export function useAuthenticatedApiClient() {
  const auth = useAppAuth();
  return useMemo(() => {
    if (!isBackendConfigured || !auth.isSignedIn) return null;
    return new ApiClient({
      baseUrl: configuredApiBaseUrl,
      getAuthToken: auth.getToken,
    });
  }, [auth.getToken, auth.isSignedIn]);
}

export function useDashboardQuery() {
  const { dashboardMetrics } = useFinanceStore();
  return useQuery({
    queryKey: [API_ENDPOINTS.dashboard, dashboardMetrics],
    queryFn: async () => dashboardMetrics,
    initialData: dashboardMetrics,
    staleTime: Infinity,
  });
}

export function useTransactionsQuery() {
  const { state } = useFinanceStore();
  return useQuery({
    queryKey: [API_ENDPOINTS.transactions, state.transactions],
    queryFn: async () => state.transactions,
    initialData: state.transactions,
    staleTime: Infinity,
  });
}

export function useRecurringExpensesQuery() {
  const { state } = useFinanceStore();
  return useQuery({
    queryKey: [API_ENDPOINTS.recurringExpenses, state.recurringExpenses],
    queryFn: async () => state.recurringExpenses,
    initialData: state.recurringExpenses,
    staleTime: Infinity,
  });
}
