import { createHash } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import mongoose, { Schema } from 'mongoose';
import { generateSessionToken, hashSessionToken, parseCookieHeader } from './middleware/session.js';
import { createRateLimiter } from './middleware/rateLimiter.js';

const schema = new Schema({
  _id: { type: String, required: true },
  login: String, owner: String, verifier: String,
  expiresAt: { type: Date, required: true, expires: 0 },
}, { bufferCommands: false, versionKey: false });
const Sessions = mongoose.model('OAuthSession', schema);

export function oauthConfig(env: NodeJS.ProcessEnv) {
  const { GITHUB_CLIENT_ID: id, GITHUB_CLIENT_SECRET: secret, APP_ORIGIN: origin } = env;
  if (!id && !secret) return null;
  if (!id || !secret || !origin) throw new Error('Configure both GitHub OAuth credentials and APP_ORIGIN');
  const url = new URL(origin);
  if (url.origin !== origin || !(url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
    throw new Error('APP_ORIGIN must be an HTTPS origin or loopback HTTP origin without trailing slash');
  }
  return { id, secret, origin, secure: url.protocol === 'https:' };
}

export function accountOwner(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid GitHub identity');
  // Colon separates account keys from the base64url guest-token namespace.
  return hashSessionToken('github:' + id);
}

export function createAuth(config = oauthConfig(process.env), request = fetch) {
  const router = Router();
  const cookie = { path: '/', sameSite: 'lax' as const, httpOnly: true, secure: !!config?.secure };
  const prefix = config?.secure ? '__Host-repolens_' : 'repolens_';
  const sid = prefix + 'account';
  const flow = prefix + 'flow';
  const available = () => mongoose.connection.readyState === 1;
  const identity: RequestHandler = async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    const token = parseCookieHeader(req.headers.cookie)[sid];
    if (!config || !token) return next();
    if (!available()) {
      res.status(503).json({ ok: false, success: false, error: { code: 'ACCOUNT_UNAVAILABLE', message: 'Cannot verify account. Retry shortly.' } });
      return;
    }
    const session = await Sessions.findOne({ _id: hashSessionToken(token), expiresAt: { $gt: new Date() } }).lean();
    if (!session?.owner || !session.login) {
      res.clearCookie(sid, cookie);
      if (req.baseUrl === '/api/reports') {
        res.status(401).json({ ok: false, success: false, error: { code: 'SESSION_EXPIRED', message: 'Session expired. Reload to continue.' } });
        return;
      }
    } else {
      res.locals.sessionHash = session.owner;
      res.locals.hasExistingSession = true;
      res.locals.login = session.login;
    }
    next();
  };
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.use(createRateLimiter({ maxRequests: 60, windowMs: 60000, keyPrefix: 'auth' }));
  router.get('/me', identity, (_req, res) => {
    res.json({ enabled: !!config, login: res.locals.login ?? null });
  });
  if (!config) return { router, identity };
  const redirect = config.origin + '/api/auth/github/callback';
  router.get('/github', async (req, res) => {
    if (req.get('sec-fetch-site') === 'cross-site' || !available()) return res.redirect('/?auth=failed');
    const state = generateSessionToken();
    const binding = generateSessionToken();
    const verifier = generateSessionToken();
    const maxAge = 600000;
    await Sessions.create({ _id: hashSessionToken(state + ':' + binding), verifier,
      expiresAt: new Date(Date.now() + maxAge) });
    res.cookie(flow, binding, { ...cookie, maxAge });
    const query = new URLSearchParams({ client_id: config.id, redirect_uri: redirect, state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256', scope: '' });
    res.redirect('https://github.com/login/oauth/authorize?' + query);
  });
  router.get('/github/callback', async (req, res) => {
    const { state, code } = req.query;
    const cookies = parseCookieHeader(req.headers.cookie);
    const binding = cookies[flow];
    if (!binding || typeof state !== 'string' || !available()) return res.redirect('/?auth=failed');
    try {
      const grant = await Sessions.findOneAndDelete({ _id: hashSessionToken(state + ':' + binding),
        expiresAt: { $gt: new Date() } }).lean();
      if (!grant?.verifier) return res.redirect('/?auth=failed');
      res.clearCookie(flow, cookie);
      if (typeof code !== 'string' || !code) return res.redirect('/?auth=cancelled');
      const exchange = await request('https://github.com/login/oauth/access_token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Accept: 'application/json' },
        body: new URLSearchParams({ client_id: config.id, client_secret: config.secret,
          redirect_uri: redirect, code, code_verifier: grant.verifier }),
      });
      if (!exchange.ok) throw new Error();
      const data = await exchange.json() as { access_token?: string };
      if (!data.access_token) throw new Error();
      const profile = await request('https://api.github.com/user', {
        headers: { Authorization: 'Bearer ' + data.access_token, Accept: 'application/vnd.github+json' },
        redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (!profile.ok) throw new Error();
      const { id, login } = await profile.json() as { id: number; login: string };
      if (typeof login !== 'string' || !login) throw new Error();
      const token = generateSessionToken();
      const maxAge = 7 * 86400000;
      if (cookies[sid]) await Sessions.deleteOne({ _id: hashSessionToken(cookies[sid]) });
      await Sessions.create({ _id: hashSessionToken(token), owner: accountOwner(id), login,
        expiresAt: new Date(Date.now() + maxAge) });
      res.cookie(sid, token, { ...cookie, maxAge });
      res.redirect(303, '/?auth=success');
    } catch {
      res.redirect(303, '/?auth=failed');
    }
  });
  router.post('/logout', async (req, res) => {
    if (req.get('origin') !== config.origin || req.get('x-repolens') !== 'logout') return res.sendStatus(403);
    const token = parseCookieHeader(req.headers.cookie)[sid];
    if (token) await Sessions.deleteOne({ _id: hashSessionToken(token) });
    res.clearCookie(sid, cookie);
    res.clearCookie(flow, cookie);
    res.status(204).end();
  });
  return { router, identity };
}
