import type {
  AuthRetentionInfo,
  AuthSessionResponse,
  AuthSessionStatus,
  AuthUserSummary,
} from '../../../shared/types';
import { ApiClientError, isAbortError } from './reports';

export type AuthCallbackOutcome = 'success' | 'cancelled' | 'expired' | 'failed' | 'unavailable';

const DEFAULT_RETENTION: AuthRetentionInfo = {
  guestReportTtlDays: 7,
  accountReportTtlDays: 30,
  maxReportsPerSession: 20,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseUserSummary(raw: unknown): AuthUserSummary | null {
  if (!isRecord(raw) || typeof raw.login !== 'string' || !raw.login) {
    return null;
  }
  return {
    githubId: typeof raw.githubId === 'number' ? raw.githubId : 0,
    login: raw.login,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : null,
    avatarUrl: typeof raw.avatarUrl === 'string' && raw.avatarUrl.startsWith('https://')
      ? raw.avatarUrl
      : null,
    profileUrl:
      typeof raw.profileUrl === 'string' && raw.profileUrl.startsWith('https://github.com/')
        ? raw.profileUrl
        : `https://github.com/${encodeURIComponent(raw.login)}`,
  };
}

function parseRetention(raw: unknown): AuthRetentionInfo {
  if (!isRecord(raw)) {
    return DEFAULT_RETENTION;
  }
  return {
    guestReportTtlDays:
      typeof raw.guestReportTtlDays === 'number' && raw.guestReportTtlDays > 0
        ? raw.guestReportTtlDays
        : DEFAULT_RETENTION.guestReportTtlDays,
    accountReportTtlDays:
      typeof raw.accountReportTtlDays === 'number' && raw.accountReportTtlDays > 0
        ? raw.accountReportTtlDays
        : DEFAULT_RETENTION.accountReportTtlDays,
    maxReportsPerSession:
      typeof raw.maxReportsPerSession === 'number' && raw.maxReportsPerSession > 0
        ? raw.maxReportsPerSession
        : DEFAULT_RETENTION.maxReportsPerSession,
  };
}

function parseStatus(raw: unknown, enabled: boolean, authenticated: boolean): AuthSessionStatus {
  if (
    raw === 'disabled' ||
    raw === 'guest' ||
    raw === 'authenticated' ||
    raw === 'expired' ||
    raw === 'unavailable'
  ) {
    return raw;
  }
  if (!enabled) return 'disabled';
  return authenticated ? 'authenticated' : 'guest';
}

export async function fetchAuthSession(signal?: AbortSignal): Promise<AuthSessionResponse> {
  let response: Response;
  try {
    response = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    });
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw new DOMException('The request was cancelled.', 'AbortError');
    }
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Unable to verify authentication session.');
  }

  if (!response.ok) {
    throw new ApiClientError(
      response.status,
      `HTTP_${response.status}`,
      `Unable to verify authentication session (HTTP ${response.status}).`,
    );
  }

  const body: unknown = await response.json();
  if (!isRecord(body)) {
    throw new ApiClientError(response.status, 'INVALID_RESPONSE', 'Unexpected auth response.');
  }

  const enabled = Boolean(body.enabled);
  const login = typeof body.login === 'string' && body.login ? body.login : null;
  const parsedUser =
    parseUserSummary(body.user) ??
    (login
      ? {
          githubId: 0,
          login,
          name: null,
          avatarUrl: null,
          profileUrl: `https://github.com/${encodeURIComponent(login)}`,
        }
      : null);
  const authenticated = Boolean(body.authenticated ?? parsedUser);

  return {
    enabled,
    authenticated,
    status: parseStatus(body.status, enabled, authenticated),
    login,
    user: authenticated ? parsedUser : null,
    savedReportCount:
      typeof body.savedReportCount === 'number' && body.savedReportCount >= 0
        ? body.savedReportCount
        : null,
    sessionExpiresAt: typeof body.sessionExpiresAt === 'string' ? body.sessionExpiresAt : null,
    retention: parseRetention(body.retention),
  };
}

export async function logoutAuthSession(signal?: AbortSignal): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'x-repolens': 'logout',
      },
      signal,
    });
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw new DOMException('The request was cancelled.', 'AbortError');
    }
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Unable to sign out right now.');
  }

  if (!response.ok) {
    throw new ApiClientError(
      response.status,
      `HTTP_${response.status}`,
      `Sign-out request failed (HTTP ${response.status}).`,
    );
  }
}

export function consumeAuthCallbackOutcome(): AuthCallbackOutcome | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const url = new URL(window.location.href);
  const rawOutcome = url.searchParams.get('auth');
  if (
    rawOutcome !== 'success' &&
    rawOutcome !== 'cancelled' &&
    rawOutcome !== 'expired' &&
    rawOutcome !== 'failed' &&
    rawOutcome !== 'unavailable'
  ) {
    return null;
  }

  url.searchParams.delete('auth');
  const nextUrl = `${url.pathname}${url.searchParams.toString() ? `?${url.searchParams.toString()}` : ''}${url.hash}`;
  window.history.replaceState(null, '', nextUrl);
  return rawOutcome;
}
