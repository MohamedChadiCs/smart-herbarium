export interface ApiErrorDetail {
  path?: string;
  message: string;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details: ApiErrorDetail[];
  requestId?: string;

  constructor(status: number, code: string, message: string, details: ApiErrorDetail[] = [], requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Paginated<T> {
  data: T[];
  meta: PageMeta;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

let accessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        accessToken = null;
        return null;
      }
      const json = (await res.json()) as { data?: { accessToken?: string } };
      accessToken = json.data?.accessToken ?? null;
      return accessToken;
    } catch {
      accessToken = null;
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const json = (await res.json()) as {
      error?: { code?: string; message?: string; details?: ApiErrorDetail[]; requestId?: string };
    };
    if (json?.error) {
      return new ApiError(
        res.status,
        json.error.code ?? 'ERROR',
        json.error.message ?? res.statusText,
        json.error.details ?? [],
        json.error.requestId,
      );
    }
  } catch {
    // ignore non-JSON error body
  }
  return new ApiError(res.status, 'HTTP_ERROR', res.statusText || `Request failed (${res.status})`);
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  auth?: boolean;
}

export function buildUrl(path: string, query?: RequestOptions['query']): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${API_BASE}${clean}`, window.location.origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }
  return `${url.pathname}${url.search}`;
}

async function rawFetch(path: string, opts: RequestOptions = {}, retried = false): Promise<Response> {
  const useAuth = opts.auth !== false;
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;

  if (opts.body instanceof FormData) {
    body = opts.body;
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  if (useAuth && accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const res = await fetch(buildUrl(path, opts.query), {
    method: opts.method ?? 'GET',
    headers,
    body,
    credentials: 'include',
  });

  if (res.status === 401 && useAuth && !retried) {
    const renewed = await refreshAccessToken();
    if (renewed) {
      return rawFetch(path, opts, true);
    }
  }

  if (!res.ok) {
    throw await parseError(res);
  }
  return res;
}

async function requestJson<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await rawFetch(path, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, query?: RequestOptions['query'], auth = true) =>
    requestJson<T>(path, { method: 'GET', query, auth }),
  post: <T>(path: string, body?: unknown, query?: RequestOptions['query'], auth = true) =>
    requestJson<T>(path, { method: 'POST', body, query, auth }),
  patch: <T>(path: string, body?: unknown, query?: RequestOptions['query']) =>
    requestJson<T>(path, { method: 'PATCH', body, query }),
  put: <T>(path: string, body?: unknown, query?: RequestOptions['query']) =>
    requestJson<T>(path, { method: 'PUT', body, query }),
  del: <T = void>(path: string, query?: RequestOptions['query']) =>
    requestJson<T>(path, { method: 'DELETE', query }),
  upload: <T>(path: string, formData: FormData) =>
    requestJson<T>(path, { method: 'POST', body: formData }),
  blob: async (path: string, opts: RequestOptions = {}): Promise<{ blob: Blob; filename?: string }> => {
    const res = await rawFetch(path, opts);
    const cd = res.headers.get('Content-Disposition') ?? '';
    const match = /filename="([^"]+)"/.exec(cd);
    return { blob: await res.blob(), filename: match?.[1] };
  },
};

export async function triggerDownload(path: string, fallbackName: string, opts: RequestOptions = {}) {
  const { blob, filename } = await api.blob(path, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
