import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  ReportDetail,
  ReportImpactResponseData,
  ReportListResponseData,
} from '../../../shared/types';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;

  constructor(status: number, code: string, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds);
  }
  return undefined;
}

function extractApiError(
  status: number,
  body: unknown,
  fallbackMessage: string,
  retryAfterSeconds?: number,
): ApiClientError {
  if (isRecord(body) && isRecord(body.error)) {
    const err = body as Partial<ApiErrorResponse>;
    const code = typeof err.error?.code === 'string' ? err.error.code : `HTTP_${status}`;
    const message =
      typeof err.error?.message === 'string' && err.error.message.trim().length > 0
        ? err.error.message
        : fallbackMessage;
    return new ApiClientError(status, code, message, retryAfterSeconds);
  }
  return new ApiClientError(status, `HTTP_${status}`, fallbackMessage, retryAfterSeconds);
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<{ data: T; warnings: string[] }> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    if (init.signal?.aborted || isAbortError(error)) {
      throw new DOMException('The request was cancelled.', 'AbortError');
    }
    const detail = error instanceof Error ? error.message : 'Network error';
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      `Unable to reach the RepoLens API (${detail}).`,
    );
  }

  const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get('Retry-After'));

  if (response.status === 204) {
    return { data: undefined as T, warnings: [] };
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch (error) {
    if (init.signal?.aborted || isAbortError(error)) {
      throw new DOMException('The request was cancelled.', 'AbortError');
    }
    throw new ApiClientError(
      response.status,
      'INVALID_RESPONSE',
      `Server returned non-JSON response (HTTP ${response.status}).`,
      retryAfterSeconds,
    );
  }

  if (!response.ok) {
    throw extractApiError(
      response.status,
      parsedBody,
      `Request failed with status HTTP ${response.status}.`,
      retryAfterSeconds,
    );
  }

  if (!isRecord(parsedBody) || parsedBody.success !== true || !('data' in parsedBody)) {
    throw new ApiClientError(
      response.status,
      'INVALID_RESPONSE',
      'Server returned an unexpected API response shape.',
    );
  }

  const envelope = parsedBody as unknown as ApiSuccessResponse<T>;
  return {
    data: envelope.data,
    warnings: Array.isArray(envelope.warnings) ? envelope.warnings : [],
  };
}

export async function createReport(
  input: { source: 'sample' } | { source: 'github'; repositoryUrl: string },
  signal?: AbortSignal,
): Promise<{ detail: ReportDetail; warnings: string[] }> {
  const result = await requestJson<ReportDetail>('/api/reports', {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  });
  return { detail: result.data, warnings: result.warnings };
}

export async function listReports(
  page = 1,
  limit = 10,
  signal?: AbortSignal,
): Promise<ReportListResponseData> {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  const result = await requestJson<ReportListResponseData>(`/api/reports?${params.toString()}`, {
    method: 'GET',
    signal,
  });
  return result.data;
}

export async function getReportById(
  id: string,
  signal?: AbortSignal,
): Promise<{ detail: ReportDetail; warnings: string[] }> {
  const result = await requestJson<ReportDetail>(`/api/reports/${encodeURIComponent(id)}`, {
    method: 'GET',
    signal,
  });
  return { detail: result.data, warnings: result.warnings };
}

export async function getReportImpact(
  reportId: string,
  filePath: string,
  signal?: AbortSignal,
): Promise<{ data: ReportImpactResponseData; warnings: string[] }> {
  const params = new URLSearchParams({ file: filePath });
  return requestJson<ReportImpactResponseData>(
    `/api/reports/${encodeURIComponent(reportId)}/impact?${params.toString()}`,
    {
      method: 'GET',
      signal,
    },
  );
}

export async function deleteReport(id: string, signal?: AbortSignal): Promise<void> {
  await requestJson<void>(`/api/reports/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal,
  });
}

export async function reanalyzeReport(
  id: string,
  signal?: AbortSignal,
): Promise<{ detail: ReportDetail; warnings: string[] }> {
  const result = await requestJson<ReportDetail>(
    `/api/reports/${encodeURIComponent(id)}/reanalyze`,
    {
      method: 'POST',
      signal,
    },
  );
  return { detail: result.data, warnings: result.warnings };
}
