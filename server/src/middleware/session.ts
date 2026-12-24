import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import type { SessionConfig } from '../config.js';
import { HttpError } from './errorHandler.js';

const SESSION_TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function parseCookieHeader(rawCookieHeader: string | undefined): Record<string, string> {
  if (!rawCookieHeader) {
    return {};
  }
  const cookies: Record<string, string> = {};
  for (const part of rawCookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!name) {
      continue;
    }
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

export function isAllowedDevOrigin(originHost: string, requestHost: string): boolean {
  const extractHostname = (host: string): string => host.split(':')[0].toLowerCase();
  const localHosts = new Set(['localhost', '127.0.0.1']);
  return localHosts.has(extractHostname(originHost)) && localHosts.has(extractHostname(requestHost));
}

export function createSameOriginCsrfGuard(
  isProduction: boolean,
  trustedOrigin?: string,
): RequestHandler {
  return (req, _res, next) => {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const secFetchSite = req.get('sec-fetch-site')?.toLowerCase();
    if (secFetchSite === 'cross-site') {
      next(new HttpError(403, 'FORBIDDEN_ORIGIN', 'Cross-site state-changing requests are rejected.'));
      return;
    }

    const originHeader = req.get('origin');
    if (originHeader) {
      const requestHost = req.get('host');
      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(originHeader);
      } catch {
        next(new HttpError(403, 'FORBIDDEN_ORIGIN', 'Invalid Origin header.'));
        return;
      }

      const hostMatches = Boolean(requestHost && parsedOrigin.host.toLowerCase() === requestHost.toLowerCase());
      const trustedOriginMatches = Boolean(trustedOrigin && parsedOrigin.origin === trustedOrigin);
      const devLocalAllowed =
        !isProduction && Boolean(requestHost && isAllowedDevOrigin(parsedOrigin.host, requestHost));

      if (!hostMatches && !trustedOriginMatches && !devLocalAllowed) {
        next(new HttpError(403, 'FORBIDDEN_ORIGIN', 'Origin does not match the RepoLens host.'));
        return;
      }
    }

    next();
  };
}

export function createSessionMiddleware(
  sessionConfig: SessionConfig,
  isProduction: boolean,
): RequestHandler {
  const maxAgeMs = sessionConfig.ttlDays * 24 * 60 * 60 * 1000;

  return (req, res, next) => {
    if (res.locals.isAuthenticated === true && typeof res.locals.sessionHash === 'string') {
      next();
      return;
    }

    const cookies = parseCookieHeader(req.headers.cookie);
    const existingToken = cookies[sessionConfig.cookieName];

    let token: string;
    let hasExistingSession = false;
    if (existingToken && SESSION_TOKEN_REGEX.test(existingToken)) {
      token = existingToken;
      hasExistingSession = true;
    } else {
      token = generateSessionToken();
      res.cookie(sessionConfig.cookieName, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProduction,
        path: '/',
        maxAge: maxAgeMs,
      });
    }

    res.locals.sessionHash = hashSessionToken(token);
    res.locals.hasExistingSession = hasExistingSession;
    next();
  };
}
