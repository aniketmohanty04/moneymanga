/**
 * Modular HTTP client prepared for future backend connectivity.
 * Currently unused in 'demo' mode; activates when VITE_API_BASE_URL is configured.
 */
export type AuthTokenGetter = (options?: { skipCache?: boolean }) => Promise<string | null>;

export interface ApiClientConfig {
  baseUrl: string;
  getAuthToken?: AuthTokenGetter;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly getAuthToken?: AuthTokenGetter;

  constructor(config: ApiClientConfig) {
    this.baseUrl = normalizeApiBaseUrl(config.baseUrl);
    this.getAuthToken = config.getAuthToken;
  }

  private async buildHeaders(initHeaders: HeadersInit | undefined, body: BodyInit | null | undefined, forceRefresh: boolean): Promise<Headers> {
    const token = this.getAuthToken
      ? await this.getAuthToken(forceRefresh ? { skipCache: true } : undefined)
      : null;
    const headers = new Headers(initHeaders);
    if (!(body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return headers;
  }

  async request<TResponse>(
    path: string,
    init: RequestInit = {}
  ): Promise<TResponse> {
    let headers = await this.buildHeaders(init.headers, init.body, false);
    let res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (res.status === 401 && this.getAuthToken && !(init.body instanceof ReadableStream)) {
      headers = await this.buildHeaders(init.headers, init.body, true);
      if (headers.has('Authorization')) {
        res = await fetch(`${this.baseUrl}${path}`, {
          ...init,
          headers,
        });
      }
    }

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
