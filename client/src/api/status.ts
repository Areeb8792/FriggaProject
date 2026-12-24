import type {
  ApiErrorResponse,
  DatabaseConnectionState,
  DatabaseStatus,
  HealthResponse,
  ReadyResponse,
} from '../../../shared/types';

export interface ServiceStatusSnapshot {
  health: HealthResponse | null;
  ready: ReadyResponse | null;
  readyHttpStatus: number | null;
  readyError: string | null;
  error: string | null;
  checkedAt: string;
}

interface FetchJsonResult {
  status: number;
  data: unknown;
  jsonValid: boolean;
}

const DATABASE_STATES = new Set<string>([
  'disconnected',
  'connected',
  'connecting',
  'disconnecting',
] satisfies DatabaseConnectionState[]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function isDatabaseStatus(value: unknown): value is DatabaseStatus {
  if (!isRecord(value)) return false;
  return (
    typeof value.state === 'string' &&
    DATABASE_STATES.has(value.state) &&
    typeof value.readyState === 'number' &&
    typeof value.configured === 'boolean' &&
    typeof value.message === 'string'
  );
}

export function isHealthResponse(value: unknown): value is HealthResponse {
  if (!isRecord(value)) return false;
  return (
    value.ok === true &&
    value.service === 'repolens' &&
    value.status === 'alive' &&
    typeof value.timestamp === 'string' &&
    typeof value.uptimeSeconds === 'number'
  );
}

export function isReadyResponse(value: unknown): value is ReadyResponse {
  if (!isRecord(value)) return false;
  return (
    typeof value.ok === 'boolean' &&
    value.service === 'repolens' &&
    (value.status === 'ready' || value.status === 'unavailable') &&
    typeof value.timestamp === 'string' &&
    isDatabaseStatus(value.database) &&
    typeof value.note === 'string'
  );
}

function getApiErrorMessage(value: unknown): string | null {
  if (!isRecord(value) || value.ok !== false || !isRecord(value.error)) {
    return null;
  }
  const candidate = value as unknown as ApiErrorResponse;
  return typeof candidate.error.message === 'string' && candidate.error.message.trim().length > 0
    ? candidate.error.message
    : null;
}

async function fetchJsonSafe(url: string, signal?: AbortSignal): Promise<FetchJsonResult> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal,
  });

  try {
    const data: unknown = await response.json();
    return { status: response.status, data, jsonValid: true };
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    return { status: response.status, data: null, jsonValid: false };
  }
}

function formatErrorMessage(error: unknown): string {
  return error instanceof Error
    ? `Unable to reach the RepoLens API (${error.message}).`
    : 'Unable to reach the RepoLens API.';
}

export async function fetchServiceStatus(signal?: AbortSignal): Promise<ServiceStatusSnapshot> {
  const checkedAt = new Date().toISOString();

  const [healthOutcome, readyOutcome] = await Promise.allSettled([
    fetchJsonSafe('/api/health', signal),
    fetchJsonSafe('/api/ready', signal),
  ]);

  if (
    (healthOutcome.status === 'rejected' && isAbortError(healthOutcome.reason)) ||
    (readyOutcome.status === 'rejected' && isAbortError(readyOutcome.reason))
  ) {
    throw new DOMException('The request was aborted.', 'AbortError');
  }

  if (healthOutcome.status === 'rejected' && readyOutcome.status === 'rejected') {
    return {
      health: null,
      ready: null,
      readyHttpStatus: null,
      readyError: null,
      error: formatErrorMessage(healthOutcome.reason),
      checkedAt,
    };
  }

  const health =
    healthOutcome.status === 'fulfilled' &&
    healthOutcome.value.status === 200 &&
    healthOutcome.value.jsonValid &&
    isHealthResponse(healthOutcome.value.data)
      ? healthOutcome.value.data
      : null;

  let ready: ReadyResponse | null = null;
  let readyHttpStatus: number | null = null;
  let readyError: string | null = null;

  if (readyOutcome.status === 'rejected') {
    readyError = formatErrorMessage(readyOutcome.reason);
  } else {
    readyHttpStatus = readyOutcome.value.status;
    const isExpectedReadyStatus = readyHttpStatus === 200 || readyHttpStatus === 503;

    if (
      isExpectedReadyStatus &&
      readyOutcome.value.jsonValid &&
      isReadyResponse(readyOutcome.value.data)
    ) {
      ready = readyOutcome.value.data;
    } else {
      const apiMessage = readyOutcome.value.jsonValid
        ? getApiErrorMessage(readyOutcome.value.data)
        : null;
      readyError =
        apiMessage ??
        (readyOutcome.value.jsonValid
          ? `Readiness check returned an unexpected response (HTTP ${readyHttpStatus}).`
          : `Readiness check returned invalid JSON (HTTP ${readyHttpStatus}).`);
    }
  }

  const error =
    !health && healthOutcome.status === 'rejected'
      ? formatErrorMessage(healthOutcome.reason)
      : null;

  return {
    health,
    ready,
    readyHttpStatus,
    readyError,
    error,
    checkedAt,
  };
}
