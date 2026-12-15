/**
 * Future backend REST API endpoints specification.
 * NOTE: No backend or database is implemented in this frontend-only build.
 * See /design/api-contract.md for full request/response schemas.
 */
export const API_ENDPOINTS = {
  dashboard: '/api/dashboard',
  transactions: '/api/transactions',
  transactionById: (id: string) => `/api/transactions/${id}`,
  transactionUpload: '/api/transactions/upload',
  jobStatus: (id: string) => `/api/jobs/${id}`,
  recurringExpenses: '/api/recurring-expenses',
  confirmRecurringChange: (id: string) =>
    `/api/recurring-expenses/${id}/confirm-change`,
  budgets: '/api/budgets',
  goals: '/api/goals',
  preferences: '/api/settings/preferences',
} as const;
