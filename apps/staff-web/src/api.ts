import { useQuery } from '@tanstack/react-query';

export class ApiError extends Error {
  status: number;
  code?: string;
  fieldErrors?: Record<string, string>;
  requestId?: string;
  constructor(
    message: string,
    status: number,
    code?: string,
    fieldErrors?: Record<string, string>,
    requestId?: string,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.requestId = requestId;
  }
}
export const isAccessDenied = (error: unknown) =>
  error instanceof ApiError && [401, 403, 404].includes(error.status);
export async function apiResponse(url: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch('/api' + url, { credentials: 'same-origin', cache: 'no-store', ...init });
  if (!response.ok) {
    if (response.status === 401 && url.startsWith('/school/') && url !== '/school/session')
      window.dispatchEvent(new Event('staff-login-expired'));
    const body = await response.json().catch(() => ({}));
    throw new ApiError(
      body.message || '요청을 마치지 못했습니다.',
      response.status,
      typeof body.code === 'string' ? body.code : undefined,
      body.fieldErrors && typeof body.fieldErrors === 'object' ? body.fieldErrors : undefined,
      typeof body.requestId === 'string' ? body.requestId : response.headers.get('X-Request-Id') ?? undefined,
    );
  }
  return response;
}
export async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  return (await apiResponse(url, init)).json() as Promise<T>;
}
export function send<T>(url: string, body: object, method = 'POST') {
  return api<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
const NON_PERSISTED_RESOURCE_RE = /\/(reader|audit|history|search)(\?|$)/;
const VERSIONED_DETAIL_RE = /\/(students\/[^/]+\/(consultations|billing)|lessons\/[^/]+)(\?|$)/;

/**
 * Keeps immutable/sensitive streams non-persisted while allowing short SWR on list queries
 * and immediate background version revalidation on optimistically locked detail records.
 */
export function resourceCachePolicy(url: string | null): { staleTime: number; gcTime: number } {
  if (url?.startsWith('/portal/study-seats/') || url?.startsWith('/portal/shuttle/')) return { staleTime: 0, gcTime: 0 };
  if (url && /\/(?:portal-accounts|teacher-day|admissions|level-tests|lesson-schedule|makeups|enrollment-operations|academic-requests|academic|learning|evidence|exam-access|exam-results|student-register|settlements|rate-policy|bank-reconciliation|finance-ledger|certificates|operating-registers|personnel|textbook-stock|attendance-device|shuttle)(?:[/?]|$)/.test(url)) {
    return { staleTime: 0, gcTime: 0 };
  }
  if (url && NON_PERSISTED_RESOURCE_RE.test(url)) {
    return { staleTime: 0, gcTime: 0 };
  }
  if (url && VERSIONED_DETAIL_RE.test(url)) {
    return { staleTime: 0, gcTime: 300_000 };
  }
  return { staleTime: 5_000, gcTime: 300_000 };
}

export function useResource<T>(url: string | null, version: number | string, keepOnNetworkError = false) {
  const { staleTime, gcTime } = resourceCachePolicy(url);
  const result = useQuery<T, ApiError>({
    queryKey: ['staff', version, url],
    enabled: url !== null,
    queryFn: ({ signal }) => api<T>(url!, { signal }),
    retry: false,
    staleTime,
    gcTime,
    refetchOnWindowFocus: false,
  });
  return {
    data: result.isError && (!keepOnNetworkError || isAccessDenied(result.error)) ? undefined : result.data,
    error: result.error,
    loading: result.isFetching,
    refetch: result.refetch,
  };
}
