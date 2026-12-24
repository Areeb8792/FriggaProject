import crypto from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import mongoose, { Schema } from 'mongoose';
import type { AuthSessionResponse, AuthUserSummary, DatabaseStatus } from '../../shared/types.js';
import type { AppConfig, OAuthConfig } from './config.js';
import { HttpError } from './middleware/errorHandler.js';
import {
  generateSessionToken,
  hashSessionToken,
  isAllowedDevOrigin,
  parseCookieHeader,
} from './middleware/session.js';
import { ReportModel } from './models/Report.js';
import { UserModel } from './models/User.js';
import type { FetchLike } from './services/githubService.js';

const TOKEN_REGEX = /^[A-Za-z0-9_-]{32,128}$/;
const FLOW_REGEX = /^[A-Za-z0-9_-]{16,128}$/;
const GITHUB_LOGIN_REGEX = /^[a-zA-Z0-9-]{1,39}$/;

const oauthSessionSchema = new Schema(
  {
    _id: { type: String, required: true },
    kind: { type: String, enum: ['grant', 'session'] },
    githubId: { type: Number },
    login: { type: String },
    owner: { type: String },
    verifier: { type: String },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { bufferCommands: false, versionKey: false },
);

export const OAuthSessionModel = mongoose.model('OAuthSession', oauthSessionSchema);

export interface CreateAuthOptions {
  config: AppConfig;
  getDatabaseStatus: () => DatabaseStatus;
  fetchImpl?: FetchLike;
  now?: () => Date;
  authRateLimiter?: RequestHandler;
  githubWebOrigin?: string;
  githubApiOrigin?: string;
}

export function accountOwner(githubId: number): string {
  if (!Number.isSafeInteger(githubId) || githubId <= 0) {
    throw new Error('Invalid GitHub user ID');
  }
  return crypto.createHash('sha256').update(`github:${githubId}`, 'utf8').digest('hex');
}

function normalizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'avatars.githubusercontent.com' ||
        parsed.hostname.endsWith('.githubusercontent.com'))
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}

function buildCookieOptions(isProduction: boolean, path = '/') {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: isProduction,
    path,
  };
}

function isOriginAllowedForLogout(
  originHeader: string | undefined,
  oauth: OAuthConfig,
  isProduction: boolean,
): boolean {
  if (!originHeader || !oauth.origin) {
    return false;
  }
  try {
    const requestOrigin = new URL(originHeader);
    const configuredOrigin = new URL(oauth.origin);
    if (requestOrigin.origin === configuredOrigin.origin) {
      return true;
    }
    return !isProduction && isAllowedDevOrigin(requestOrigin.host, configuredOrigin.host);
  } catch {
    return false;
  }
}

export function createAuth(options: CreateAuthOptions) {
  const { config, getDatabaseStatus } = options;
  const oauth = config.oauth;
  const fetchFn: FetchLike = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());
  const githubWebOrigin = options.githubWebOrigin ?? 'https://github.com';
  const githubApiOrigin = options.githubApiOrigin ?? 'https://api.github.com';

  const accountCookieClearOpts = buildCookieOptions(config.isProduction, '/');
  const flowCookieClearOpts = buildCookieOptions(config.isProduction, '/api/auth');

  function isDatabaseReady(): boolean {
    return getDatabaseStatus().state === 'connected';
  }

  function clearFlowCookies(res: Response): void {
    res.clearCookie(oauth.flowCookieName, flowCookieClearOpts);
    res.clearCookie(oauth.flowCookieName, accountCookieClearOpts);
  }

  function buildRetention(): AuthSessionResponse['retention'] {
    return {
      guestReportTtlDays: config.reports.reportTtlDays,
      accountReportTtlDays: config.reports.accountReportTtlDays,
      maxReportsPerSession: config.reports.maxReportsPerSession,
    };
  }

  function redirectAuthResult(res: Response, status: 'success' | 'cancelled' | 'expired' | 'failed' | 'unavailable'): void {
    res.redirect(303, `/?auth=${status}`);
  }

  function readTokenCookie(req: Request, cookieName: string, regex: RegExp): string | undefined {
    const cookies = parseCookieHeader(req.headers.cookie);
    const raw = cookies[cookieName];
    if (!raw || !regex.test(raw)) {
      return undefined;
    }
    return raw;
  }

  const identity: RequestHandler = async (req, res, next) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const rawToken = cookies[oauth.accountCookieName];

    if (!rawToken) {
      res.locals.isAuthenticated = false;
      next();
      return;
    }

    if (!oauth.enabled) {
      res.clearCookie(oauth.accountCookieName, accountCookieClearOpts);
      next(
        new HttpError(
          401,
          'SESSION_EXPIRED',
          'GitHub sign-in is disabled on this server. Reload to continue in guest mode.',
        ),
      );
      return;
    }

    if (!TOKEN_REGEX.test(rawToken)) {
      res.clearCookie(oauth.accountCookieName, accountCookieClearOpts);
      next(
        new HttpError(
          401,
          'SESSION_EXPIRED',
          'Your signed-in session token is invalid. Reload to continue.',
        ),
      );
      return;
    }

    if (!isDatabaseReady()) {
      next(
        new HttpError(
          503,
          'ACCOUNT_UNAVAILABLE',
          'Account session storage is temporarily unavailable. Retry or sign out to continue as a guest.',
        ),
      );
      return;
    }

    try {
      const currentNow = now();
      const hashedId = hashSessionToken(rawToken);
      const session = await OAuthSessionModel.findOne({
        _id: hashedId,
        kind: { $in: ['session', null] },
      }).lean();

      if (
        !session ||
        !session.owner ||
        !session.login ||
        !(session.expiresAt instanceof Date) ||
        session.expiresAt.getTime() <= currentNow.getTime()
      ) {
        if (session) {
          await OAuthSessionModel.deleteOne({ _id: hashedId }).catch(() => undefined);
        }
        res.clearCookie(oauth.accountCookieName, accountCookieClearOpts);
        next(
          new HttpError(
            401,
            'SESSION_EXPIRED',
            'Your GitHub session expired or was signed out. Reload or sign in again.',
          ),
        );
        return;
      }

      res.locals.sessionHash = session.owner;
      res.locals.hasExistingSession = true;
      res.locals.isAuthenticated = true;
      res.locals.login = session.login;
      res.locals.githubId = session.githubId;
      next();
    } catch {
      next(
        new HttpError(
          503,
          'ACCOUNT_UNAVAILABLE',
          'Account session storage is temporarily unavailable. Retry or sign out to continue as a guest.',
        ),
      );
    }
  };

  const router = Router();
  if (options.authRateLimiter) {
    router.use(['/github', '/github/callback', '/logout'], options.authRateLimiter);
  }

  router.get('/me', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const retention = buildRetention();
    const cookies = parseCookieHeader(req.headers.cookie);
    const rawToken = cookies[oauth.accountCookieName];

    if (!oauth.enabled) {
      if (rawToken) {
        res.clearCookie(oauth.accountCookieName, accountCookieClearOpts);
      }
      const body: AuthSessionResponse = {
        enabled: false,
        authenticated: false,
        status: 'disabled',
        login: null,
        user: null,
        savedReportCount: null,
        sessionExpiresAt: null,
        retention,
      };
      res.json(body);
      return;
    }

    if (!rawToken) {
      const body: AuthSessionResponse = {
        enabled: true,
        authenticated: false,
        status: 'guest',
        login: null,
        user: null,
        savedReportCount: null,
        sessionExpiresAt: null,
        retention,
      };
      res.json(body);
      return;
    }

    if (!TOKEN_REGEX.test(rawToken)) {
      res.clearCookie(oauth.accountCookieName, accountCookieClearOpts);
      const body: AuthSessionResponse = {
        enabled: true,
        authenticated: false,
        status: 'expired',
        login: null,
        user: null,
        savedReportCount: null,
        sessionExpiresAt: null,
        retention,
      };
      res.json(body);
      return;
    }

    if (!isDatabaseReady()) {
      const body: AuthSessionResponse = {
        enabled: true,
        authenticated: false,
        status: 'unavailable',
        login: null,
        user: null,
        savedReportCount: null,
        sessionExpiresAt: null,
        retention,
      };
      res.json(body);
      return;
    }

    try {
      const currentNow = now();
      const hashedId = hashSessionToken(rawToken);
      const session = await OAuthSessionModel.findOne({
        _id: hashedId,
        kind: { $in: ['session', null] },
      }).lean();

      if (
        !session ||
        !session.owner ||
        !session.login ||
        !(session.expiresAt instanceof Date) ||
        session.expiresAt.getTime() <= currentNow.getTime()
      ) {
        if (session) {
          await OAuthSessionModel.deleteOne({ _id: hashedId }).catch(() => undefined);
        }
        res.clearCookie(oauth.accountCookieName, accountCookieClearOpts);
        const body: AuthSessionResponse = {
          enabled: true,
          authenticated: false,
          status: 'expired',
          login: null,
          user: null,
          savedReportCount: null,
          sessionExpiresAt: null,
          retention,
        };
        res.json(body);
        return;
      }

      const [userDoc, savedReportCount] = await Promise.all([
        typeof session.githubId === 'number'
          ? UserModel.findOne({ githubId: session.githubId }).lean()
          : Promise.resolve(null),
        ReportModel.countDocuments({
          sessionHash: session.owner,
          expiresAt: { $gt: currentNow },
        }),
      ]);

      const login = userDoc?.login ?? session.login;
      const user: AuthUserSummary = {
        githubId: userDoc?.githubId ?? session.githubId ?? 0,
        login,
        name: userDoc?.name ?? null,
        avatarUrl: userDoc?.avatarUrl ?? null,
        profileUrl: `https://github.com/${encodeURIComponent(login)}`,
      };

      const body: AuthSessionResponse = {
        enabled: true,
        authenticated: true,
        status: 'authenticated',
        login,
        user,
        savedReportCount,
        sessionExpiresAt: session.expiresAt.toISOString(),
        retention,
      };
      res.json(body);
    } catch {
      const body: AuthSessionResponse = {
        enabled: true,
        authenticated: false,
        status: 'unavailable',
        login: null,
        user: null,
        savedReportCount: null,
        sessionExpiresAt: null,
        retention,
      };
      res.json(body);
    }
  });

  router.get('/github', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.get('sec-fetch-site')?.toLowerCase() === 'cross-site' || !oauth.enabled || !oauth.origin || !oauth.clientId) {
      redirectAuthResult(res, 'failed');
      return;
    }

    if (!isDatabaseReady()) {
      redirectAuthResult(res, 'unavailable');
      return;
    }

    try {
      const currentNow = now();
      const state = crypto.randomBytes(24).toString('base64url');
      const verifier = crypto.randomBytes(32).toString('base64url');
      const binding = crypto.randomBytes(24).toString('base64url');
      const challenge = crypto.createHash('sha256').update(verifier, 'utf8').digest('base64url');

      await OAuthSessionModel.create({
        _id: hashSessionToken(`grant:${state}:${binding}`),
        kind: 'grant',
        verifier,
        expiresAt: new Date(currentNow.getTime() + oauth.grantTtlMs),
      });

      res.cookie(oauth.flowCookieName, binding, {
        ...flowCookieClearOpts,
        maxAge: oauth.grantTtlMs,
      });

      const authorizeUrl = new URL('/login/oauth/authorize', githubWebOrigin);
      authorizeUrl.search = new URLSearchParams({
        client_id: oauth.clientId,
        redirect_uri: `${oauth.origin}/api/auth/github/callback`,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      }).toString();

      res.redirect(302, authorizeUrl.toString());
    } catch {
      clearFlowCookies(res);
      redirectAuthResult(res, 'unavailable');
    }
  });

  router.get('/github/callback', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const binding = readTokenCookie(req, oauth.flowCookieName, FLOW_REGEX);
    clearFlowCookies(res);

    if (!oauth.enabled || !oauth.origin || !oauth.clientId || !oauth.clientSecret) {
      redirectAuthResult(res, 'failed');
      return;
    }

    if (!isDatabaseReady()) {
      redirectAuthResult(res, 'unavailable');
      return;
    }

    const { state, code, error } = req.query;
    if (!binding || typeof state !== 'string' || !FLOW_REGEX.test(state)) {
      redirectAuthResult(res, 'failed');
      return;
    }

    try {
      const currentNow = now();
      const grantId = hashSessionToken(`grant:${state}:${binding}`);
      const grant = await OAuthSessionModel.findOneAndDelete({
        _id: grantId,
        kind: 'grant',
      }).lean();

      if (!grant?.verifier) {
        redirectAuthResult(res, 'failed');
        return;
      }

      if (!(grant.expiresAt instanceof Date) || grant.expiresAt.getTime() <= currentNow.getTime()) {
        redirectAuthResult(res, 'expired');
        return;
      }

      if (error === 'access_denied') {
        redirectAuthResult(res, 'cancelled');
        return;
      }

      if (typeof error === 'string' && error.length > 0) {
        redirectAuthResult(res, 'failed');
        return;
      }

      if (typeof code !== 'string' || code.length === 0 || code.length > 512) {
        redirectAuthResult(res, 'failed');
        return;
      }

      const tokenResponse = await fetchFn(`${githubWebOrigin}/login/oauth/access_token`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'RepoLens',
        },
        body: new URLSearchParams({
          client_id: oauth.clientId,
          client_secret: oauth.clientSecret,
          code,
          redirect_uri: `${oauth.origin}/api/auth/github/callback`,
          code_verifier: grant.verifier,
        }).toString(),
        signal: AbortSignal.timeout(oauth.timeoutMs),
      });

      if (!tokenResponse.ok) {
        redirectAuthResult(res, tokenResponse.status >= 500 ? 'unavailable' : 'failed');
        return;
      }

      const tokenPayload = (await tokenResponse.json()) as {
        access_token?: unknown;
        error?: unknown;
      };
      if (
        typeof tokenPayload.access_token !== 'string' ||
        tokenPayload.access_token.length === 0 ||
        typeof tokenPayload.error === 'string'
      ) {
        redirectAuthResult(res, 'failed');
        return;
      }

      const userResponse = await fetchFn(`${githubApiOrigin}/user`, {
        headers: {
          Authorization: `Bearer ${tokenPayload.access_token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'RepoLens',
        },
        signal: AbortSignal.timeout(oauth.timeoutMs),
      });

      if (!userResponse.ok) {
        redirectAuthResult(res, userResponse.status >= 500 ? 'unavailable' : 'failed');
        return;
      }

      const userPayload = (await userResponse.json()) as {
        id?: unknown;
        login?: unknown;
        name?: unknown;
        avatar_url?: unknown;
      };

      if (
        typeof userPayload.id !== 'number' ||
        !Number.isSafeInteger(userPayload.id) ||
        userPayload.id <= 0 ||
        typeof userPayload.login !== 'string' ||
        !GITHUB_LOGIN_REGEX.test(userPayload.login)
      ) {
        redirectAuthResult(res, 'failed');
        return;
      }

      const normalizedName = normalizeDisplayName(userPayload.name);
      const normalizedAvatar = normalizeAvatarUrl(userPayload.avatar_url);

      await UserModel.findOneAndUpdate(
        { githubId: userPayload.id },
        {
          $set: {
            githubId: userPayload.id,
            login: userPayload.login,
            name: normalizedName,
            avatarUrl: normalizedAvatar,
            lastLoginAt: currentNow,
          },
        },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
        },
      );

      const owner = accountOwner(userPayload.id);
      const sessionSecret = generateSessionToken();
      const sessionMaxAgeMs = oauth.sessionTtlDays * 24 * 60 * 60 * 1000;

      await OAuthSessionModel.create({
        _id: hashSessionToken(sessionSecret),
        kind: 'session',
        githubId: userPayload.id,
        login: userPayload.login,
        owner,
        expiresAt: new Date(currentNow.getTime() + sessionMaxAgeMs),
      });

      res.cookie(oauth.accountCookieName, sessionSecret, {
        ...accountCookieClearOpts,
        maxAge: sessionMaxAgeMs,
      });

      redirectAuthResult(res, 'success');
    } catch {
      redirectAuthResult(res, 'unavailable');
    }
  });

  router.post('/logout', async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const originAllowed = isOriginAllowedForLogout(
      req.get('origin'),
      oauth,
      config.isProduction,
    );
    if (!originAllowed || req.get('x-repolens') !== 'logout') {
      next(new HttpError(403, 'FORBIDDEN_ORIGIN', 'Invalid logout origin or confirmation header.'));
      return;
    }

    const token = readTokenCookie(req, oauth.accountCookieName, TOKEN_REGEX);
    res.clearCookie(oauth.accountCookieName, accountCookieClearOpts);

    if (token && isDatabaseReady()) {
      await OAuthSessionModel.deleteOne({
        _id: hashSessionToken(token),
        kind: { $in: ['session', null] },
      }).catch(() => undefined);
    }

    res.status(204).end();
  });

  return { router, identity };
}
