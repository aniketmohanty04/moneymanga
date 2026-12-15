/**
 * Modular HTTP client prepared for future backend connectivity.
 * Currently unused in 'demo' mode; activates when VITE_API_BASE_URL is configured.
 */
export interface ApiClientConfig {
  baseUrl: string;
  getAuthToken?: () => Promise<string | null>;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly getAuthToken?: () => Promise<string | null>;

  constructor(config: ApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, '');
    this.getAuthToken = config.getAuthToken;
  }

  async request<TResponse>(
    path: string,
    init: RequestInit = {}
  ): Promise<TResponse> {
    const token = this.getAuthToken ? await this.getAuthToken() : null;
    const headers = new Headers(init.headers);
    if (!(init.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => res.statusText);
      throw new Error(`API ${res.status}: ${errorText}`);
    }

    if (res.status === 204) {
      return undefined as TResponse;
    }

    return (await res.json()) as TResponse;
  }
}

export function normalizeApiBaseUrl(raw: string | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
}

export const configuredApiBaseUrl = normalizeApiBaseUrl(
  import.meta.env?.VITE_API_BASE_URL as string | undefined
);

export const isBackendConfigured = configuredApiBaseUrl.length > 0;
