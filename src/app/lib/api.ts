import { fullSubjectNamesEnabled, urlWithDataSubjectNames, withDataSubjectNames, withFullSubjectNames } from '@/app/lib/subject-names';

declare global {
  interface Window {
    __APP_CONFIG__?: {
      API_BASE_URL?: string;
    };
  }
}

const AUTH_TOKEN_KEY = 'auth_token';
const AUTH_EXPIRED_EVENT = 'auth:expired';
const AUTH_RESTORED_EVENT = 'auth:restored';
const AUTH_CHANGED_EVENT = 'auth:changed';

export type AuthChangeReason = 'set' | 'clear' | 'expired';
export type AuthChangeDetail = {
  reason: AuthChangeReason;
  token: string | null;
  previousToken: string | null;
};

function dispatchAuthChanged(detail: AuthChangeDetail) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<AuthChangeDetail>(AUTH_CHANGED_EVENT, { detail }));
}

export const USE_MOCK_API = import.meta.env.VITE_USE_MOCK_API === 'true' ||
  (import.meta.env.DEV && import.meta.env.VITE_USE_MOCK_API !== 'false');

function resolveApiBase() {
  const buildTimeBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  const runtimeBase = typeof window !== 'undefined'
    ? window.__APP_CONFIG__?.API_BASE_URL?.trim()
    : '';

  const apiBase = runtimeBase || buildTimeBase || '/api';

  if (import.meta.env.PROD && !buildTimeBase && !runtimeBase) {
    console.warn(
      'API base URL is using the same-origin /api fallback. Configure VITE_API_BASE_URL at build time or window.__APP_CONFIG__.API_BASE_URL at runtime if the backend is not served behind the same origin.'
    );
  }

  return apiBase;
}

const API_BASE = resolveApiBase().replace(/\/+$/, '');

export type ApiQueryValue = string | number | boolean | null | undefined;
export type ApiQuery = Record<string, ApiQueryValue>;

export function buildApiUrl(path: string, query?: ApiQuery) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = `${API_BASE}${normalizedPath}`;
  if (!query) return base;

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    const text = typeof value === 'string' ? value.trim() : String(value);
    if (text === '') continue;
    search.set(key, text);
  }

  const suffix = search.toString();
  if (!suffix) return base;
  return `${base}${base.includes('?') ? '&' : '?'}${suffix}`;
}

export function getAuthToken() {
  const sessionToken = sessionStorage.getItem(AUTH_TOKEN_KEY);
  if (sessionToken) return sessionToken;

  const legacyToken = localStorage.getItem(AUTH_TOKEN_KEY);
  if (legacyToken) {
    sessionStorage.setItem(AUTH_TOKEN_KEY, legacyToken);
    localStorage.removeItem(AUTH_TOKEN_KEY);
    return legacyToken;
  }

  return null;
}

export function setAuthToken(token: string) {
  const previousToken = sessionStorage.getItem(AUTH_TOKEN_KEY);
  sessionStorage.setItem(AUTH_TOKEN_KEY, token);
  localStorage.removeItem(AUTH_TOKEN_KEY);
  if (previousToken !== token) {
    dispatchAuthChanged({ reason: 'set', token, previousToken });
  }
}

function removeAuthToken() {
  const previousToken = sessionStorage.getItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY);
  return previousToken;
}

export function clearAuthToken() {
  dispatchAuthChanged({ reason: 'clear', token: null, previousToken: removeAuthToken() });
}

export function notifyAuthExpired(message = 'Sessiya bitib. Yenidən daxil olun.') {
  dispatchAuthChanged({ reason: 'expired', token: null, previousToken: removeAuthToken() });
  window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT, { detail: { message } }));
}

export function onAuthChanged(handler: (detail: AuthChangeDetail) => void) {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<AuthChangeDetail>).detail;
    if (detail) handler(detail);
  };
  window.addEventListener(AUTH_CHANGED_EVENT, listener);
  return () => window.removeEventListener(AUTH_CHANGED_EVENT, listener);
}

// The teacher signed in again in the session dialog: screens that failed on the dead session can
// read their data again before anything else is tried.
export function notifyAuthRestored() {
  window.dispatchEvent(new Event(AUTH_RESTORED_EVENT));
}

export function onAuthRestored(handler: () => void) {
  window.addEventListener(AUTH_RESTORED_EVENT, handler);
  return () => window.removeEventListener(AUTH_RESTORED_EVENT, handler);
}

export function onAuthExpired(handler: (message: string) => void) {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<{ message?: string }>).detail;
    handler(detail?.message || 'Sessiya bitib. Yenidən daxil olun.');
  };
  window.addEventListener(AUTH_EXPIRED_EVENT, listener);
  return () => window.removeEventListener(AUTH_EXPIRED_EVENT, listener);
}

export function getAuthHeaders(includeContentType = true) {
  const token = getAuthToken();
  return {
    ...(includeContentType ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

// Puts the demo backend's sample data back to its original state.
export async function resetDemoData() {
  const demo = await import('@/demo-backend');
  await demo.resetDemoData();
}

// Sign-in answers 401 for a wrong password: that is not an expired session.
const SESSIONLESS_PATHS = /\/(auth\/login|v1\/categories\/auth-sessions\/login)(\/|$|\?)/;

function requestPath(input: RequestInfo | URL) {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.pathname;
  return input.url;
}

// A table sent to be printed is shown as it is, so it keeps leadership's full subject names.
const DISPLAY_ONLY_PATHS = /\/statistics\/export\/table-pdf/;

// What leadership sends carries the subject names as the data spells them (see subject-names.ts).
async function withDataNames(input: RequestInfo | URL, init?: RequestInit): Promise<[RequestInfo | URL, RequestInit | undefined]> {
  const path = requestPath(input);
  if (input instanceof Request) {
    // Apply init first: fetch allows it to override a Request's headers, method and body.
    let request = new Request(input, init);
    const url = urlWithDataSubjectNames(request.url);
    if (url !== request.url) request = new Request(url, request);
    if (request.body && request.headers.get('content-type')?.includes('application/json') && !DISPLAY_ONLY_PATHS.test(path)) {
      const body = withDataSubjectNames(await request.clone().text());
      request = new Request(request, { body });
    }
    return [request, undefined];
  }
  const target = typeof input === 'string' ? urlWithDataSubjectNames(input) : input instanceof URL ? new URL(urlWithDataSubjectNames(input.toString())) : input;
  const body = typeof init?.body === 'string' && !DISPLAY_ONLY_PATHS.test(path) ? withDataSubjectNames(init.body) : init?.body;
  return [target, init && body !== init.body ? { ...init, body } : init];
}

// What leadership receives carries the full subject names.
async function withFullNames(response: Response) {
  const type = response.headers.get('content-type') || '';
  if (!type.includes('application/json') || [204, 205, 304].includes(response.status)) return response;
  const text = await response.text();
  return new Response(withFullSubjectNames(text), { status: response.status, statusText: response.statusText, headers: response.headers });
}

// The settings carry the abbreviations and the full names themselves: they travel as they are.
const UNTRANSLATED_PATHS = /\/(admin\/)?settings(\?|$)/;

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit) {
  const translate = fullSubjectNamesEnabled() && !UNTRANSLATED_PATHS.test(requestPath(input));
  const [target, options] = translate ? await withDataNames(input, init) : [input, init];
  let response: Response;
  try {
    if (USE_MOCK_API) {
      const demo = await import('@/demo-backend');
      response = await demo.demoApiFetch(target, options);
    } else {
      response = await window.fetch(target, options);
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error('Serverlə əlaqə qurulmadı. Şəbəkə bağlantısını yoxlayın və yenidən cəhd edin.');
  }
  // Only 401 means the session is gone. 423 is also used for an approved (locked) grade, and an
  // account lock is only ever reported by the login endpoints, which show the message themselves.
  if (response.status === 401 && !SESSIONLESS_PATHS.test(requestPath(input))) {
    // The server says why when the session ended by inactivity.
    const reason = await response.clone().json().catch(() => null);
    if (['session_idle', 'maintenance'].includes(reason?.error?.code) && typeof reason.error.message === 'string') {
      notifyAuthExpired(localizeApiErrorMessage(reason.error.message, reason.error.code));
    } else {
      notifyAuthExpired();
    }
  }
  return translate ? withFullNames(response) : response;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

type ErrorPayload = { error?: string | { message?: unknown; code?: unknown }; message?: unknown };

const API_ERROR_CODE_FALLBACKS: Record<string, string> = {
  session_idle: 'Fəaliyyətsizlik səbəbindən sessiya bitib. Yenidən daxil olun.',
  maintenance: 'Sistemdə texniki işlər aparılır. Bir az sonra yenidən cəhd edin.',
  account_disabled: 'Hesab deaktiv edilib. Rəhbərliklə əlaqə saxlayın.',
  locked: 'Bu qeyd təsdiqlənərək kilidlənib və dəyişdirilə bilməz.',
};

const ENGLISH_API_ERROR_PATTERNS: Array<[RegExp, string]> = [
  [/^(unauthorized|authentication required|invalid token|jwt expired|token expired|missing token)\.?$/i, 'Sessiya etibarsızdır. Yenidən daxil olun.'],
  [/^(forbidden|access denied|insufficient permissions)\.?$/i, 'Bu əməliyyat üçün icazəniz yoxdur.'],
  [/^(not found|route not found|cannot (get|post|put|patch|delete)\b.*)$/i, 'Tələb olunan məlumat və ya ünvan tapılmadı.'],
  [/^demo api endpoint tapılmadı(?::|\s|$)/i, 'Sorğu ünvanı tapılmadı.'],
  [/^(bad request|invalid json|unexpected token\b.*|unexpected end of json\b.*)$/i, 'Göndərilən məlumatın formatı yanlışdır.'],
  [/^(payload too large|request entity too large|entity too large|file too large)\.?$/i, 'Göndərilən məlumatın həcmi icazə verilən həddi aşır.'],
  [/^unsupported media type\.?$/i, 'Bu fayl formatı dəstəklənmir.'],
  [/^conflict\.?$/i, 'Məlumat ziddiyyəti baş verdi. Yeniləyib təkrar cəhd edin.'],
  [/^locked\.?$/i, 'Bu qeyd kilidlənib və dəyişdirilə bilməz.'],
  [/^too many requests\.?$/i, 'Çox sayda sorğu göndərildi. Bir az sonra yenidən cəhd edin.'],
  [/^(internal server error|handler failed)\.?$/i, 'Serverdə gözlənilməz xəta baş verdi.'],
  [/^(bad gateway|service unavailable|gateway timeout)\.?$/i, 'Server müvəqqəti əlçatan deyil. Bir az sonra yenidən cəhd edin.'],
  [/^cors origin not allowed\b/i, 'Server təhlükəsizlik siyasəti bu sorğuya icazə vermir.'],
  [/^(failed to fetch|networkerror\b.*|load failed)\.?$/i, 'Serverlə əlaqə qurulmadı. Şəbəkə bağlantısını yoxlayın və yenidən cəhd edin.'],
];

// Maps leaked English HTTP/proxy/Express/shim error texts to natural Azerbaijani while keeping
// Azerbaijani server messages intact.
export function localizeApiErrorMessage(message: string, code?: string) {
  const trimmed = message.trim();
  if (!trimmed) return code ? (API_ERROR_CODE_FALLBACKS[code] || '') : '';
  for (const [pattern, localized] of ENGLISH_API_ERROR_PATTERNS) {
    if (pattern.test(trimmed)) return localized;
  }
  if (/\bGeneral kafedrası(?=$|[\s.,;:!?])/.test(trimmed)) {
    return trimmed.replace(/\bGeneral kafedrası(?=$|[\s.,;:!?])/g, 'Ümumi kafedra');
  }
  return trimmed;
}

// The backend sends errors as { error: { message } } (errorResponseFormatter) and, in places,
// as { error: "text" } or { message: "text" }.
export function extractApiErrorMessage(data: unknown) {
  if (!data || typeof data !== 'object') return '';
  const record = data as ErrorPayload;
  const code = extractApiErrorCode(data);
  if (typeof record.error === 'string' && record.error.trim()) {
    return localizeApiErrorMessage(record.error, code);
  }
  if (record.error && typeof record.error === 'object' && typeof record.error.message === 'string') {
    const message = record.error.message.trim();
    if (message) return localizeApiErrorMessage(message, code);
  }
  if (typeof record.message === 'string' && record.message.trim()) {
    return localizeApiErrorMessage(record.message, code);
  }
  return code ? (API_ERROR_CODE_FALLBACKS[code] || '') : '';
}

function extractApiErrorCode(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const { error } = data as ErrorPayload;
  if (!error || typeof error !== 'object' || typeof error.code !== 'string') return undefined;
  return error.code.trim() || undefined;
}

export async function readApiError(response: Response, fallback: string) {
  try {
    return extractApiErrorMessage(await response.clone().json()) || fallback;
  } catch {
    return fallback;
  }
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body' | 'headers'> {
  query?: ApiQuery;
  /** Serialized with JSON.stringify and sent with `Content-Type: application/json`. */
  json?: unknown;
  /** Raw request body (for FormData or custom payloads). */
  body?: BodyInit | null;
  headers?: HeadersInit;
  /** Fallback error message when a non-OK response has no server error message. */
  fallback?: string;
}

export async function apiRequest(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const { query, json, body: rawBody, headers: extraHeaders, fallback, ...init } = options;
  const headers = new Headers(extraHeaders);

  const token = getAuthToken();
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);

  let body = rawBody;
  if (json !== undefined) {
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    body = JSON.stringify(json);
  }

  const response = await apiFetch(buildApiUrl(path, query), { ...init, headers, body });
  if (!response.ok) {
    const parsed = await response.clone().json().catch(() => null);
    const message = extractApiErrorMessage(parsed) || fallback || `Sorğu alınmadı (${response.status})`;
    throw new ApiError(message, response.status, extractApiErrorCode(parsed));
  }
  return response;
}

export async function apiJson<T>(path: string, options?: ApiRequestOptions): Promise<T> {
  const response = await apiRequest(path, options);
  if (response.status === 204 || response.status === 205) return undefined as T;
  return (await response.json()) as T;
}

export async function apiBlob(path: string, options?: ApiRequestOptions): Promise<Blob> {
  const response = await apiRequest(path, options);
  return response.blob();
}
