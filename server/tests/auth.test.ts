import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { Express } from 'express';
import mongoose from 'mongoose';
import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  AuthSessionResponse,
  ReportDetail,
  ReportListResponseData,
} from '../../shared/types.js';
import { accountOwner, OAuthSessionModel } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { getDatabaseStatus } from '../src/db.js';
import { ReportModel } from '../src/models/Report.js';
import { UserModel } from '../src/models/User.js';

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI?.trim() || 'mongodb://127.0.0.1:27017/repolens_test_auth';

async function withServer(app: Express, run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server: Server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function splitCookies(response: Response): Record<string, string> {
  const map: Record<string, string> = {};
  const setCookies = response.headers.getSetCookie?.() ?? [];
  for (const raw of setCookies) {
    const pair = raw.split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) {
      map[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
    }
  }
  return map;
}

describe('GitHub OAuth & Guest Access Integration', () => {
  let connected = false;

  before(async () => {
    try {
      await mongoose.connect(TEST_MONGO_URI, { serverSelectionTimeoutMS: 2000 });
      connected = true;
      await Promise.all([
        OAuthSessionModel.syncIndexes(),
        UserModel.syncIndexes(),
        ReportModel.syncIndexes(),
      ]);
    } catch {
      connected = false;
    }
  });

  beforeEach(async () => {
    if (connected) {
      await Promise.all([
        OAuthSessionModel.deleteMany({}),
        UserModel.deleteMany({}),
        ReportModel.deleteMany({}),
      ]);
    }
  });

  after(async () => {
    if (connected) {
      await Promise.all([
        OAuthSessionModel.deleteMany({}),
        UserModel.deleteMany({}),
        ReportModel.deleteMany({}),
      ]);
      await mongoose.disconnect();
    }
  });

  it('derives deterministic stable owner hashes and validates GitHub user IDs', () => {
    assert.equal(accountOwner(42), accountOwner(42));
    assert.notEqual(accountOwner(42), accountOwner(43));
    assert.throws(() => accountOwner(0));
    assert.throws(() => accountOwner(-5));
    assert.throws(() => accountOwner(1.5));
  });

  it('defaults to guest-only mode cleanly when OAuth credentials are absent and allows GitHub avatars in CSP', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
    });
    const app = createApp({
      config,
      mongodbConfigured: false,
      getDatabaseStatus: () => getDatabaseStatus(false, 0),
    });

    await withServer(app, async (baseUrl) => {
      const me = await fetch(`${baseUrl}/api/auth/me`);
      assert.equal(me.status, 200);
      assert.equal(me.headers.get('cache-control'), 'no-store');
      const csp = me.headers.get('content-security-policy') ?? '';
      assert.match(csp, /img-src 'self' data: https:\/\/avatars\.githubusercontent\.com/);

      const body = (await me.json()) as AuthSessionResponse;
      assert.equal(body.enabled, false);
      assert.equal(body.authenticated, false);
      assert.equal(body.status, 'disabled');
      assert.equal(body.login, null);
      assert.equal(body.user, null);

      const start = await fetch(`${baseUrl}/api/auth/github`, { redirect: 'manual' });
      assert.equal(start.status, 303);
      assert.equal(start.headers.get('location'), '/?auth=failed');
    });
  });

  it('enforces PKCE S256, state/cookie binding, single-use grants, user upsert, guest isolation, retention, rename survival, and session expiration', async (t) => {
    if (!connected) {
      if (process.env.REQUIRE_MONGO_TESTS === '1') {
        assert.fail(`MongoDB test instance not reachable at ${TEST_MONGO_URI}`);
      }
      t.skip('Local test MongoDB unavailable; skipping live MongoDB OAuth tests.');
      return;
    }

    let currentTime = new Date('2026-12-24T10:00:00.000Z');
    let upstreamProfile = {
      id: 777,
      login: 'alice-dev',
      name: 'Alice Developer',
      avatar_url: 'https://avatars.githubusercontent.com/u/777?v=4',
    };
    const seenTokenVerifiers: string[] = [];

    const config = loadConfig({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://repolens.example',
      GITHUB_CLIENT_ID: 'client-id-1',
      GITHUB_CLIENT_SECRET: 'client-secret-1',
      MONGODB_URI: TEST_MONGO_URI,
      REPORT_TTL_DAYS: '7',
      ACCOUNT_REPORT_TTL_DAYS: '30',
      OAUTH_SESSION_TTL_DAYS: '7',
    });

    const app = createApp({
      config,
      mongodbConfigured: true,
      getDatabaseStatus: () => getDatabaseStatus(true, mongoose.connection.readyState),
      now: () => currentTime,
      oauthFetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/login/oauth/access_token')) {
          const form = new URLSearchParams(String(init?.body ?? ''));
          const verifier = form.get('code_verifier') ?? '';
          seenTokenVerifiers.push(verifier);
          return Response.json({ access_token: 'gho_test_token_never_persisted' });
        }
        if (url.endsWith('/user')) {
          const headers = init?.headers as Record<string, string>;
          assert.equal(headers['User-Agent'], 'RepoLens');
          return Response.json(upstreamProfile);
        }
        return new Response(null, { status: 404 });
      },
    });

    await withServer(app, async (baseUrl) => {
      // 1. Guest creates a report before signing in.
      const guestCreate = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(guestCreate.status, 201);
      const guestCookie = `repolens_sid=${splitCookies(guestCreate).repolens_sid}`;
      const guestReport = (await guestCreate.json()) as ApiSuccessResponse<ReportDetail>;

      // 2. Cross-site initiation rejected.
      const crossSite = await fetch(`${baseUrl}/api/auth/github`, {
        headers: { 'Sec-Fetch-Site': 'cross-site' },
        redirect: 'manual',
      });
      assert.equal(crossSite.status, 303);
      assert.equal(crossSite.headers.get('location'), '/?auth=failed');

      // 3. Valid initiation creates bound flow cookie + PKCE S256 challenge.
      const start1 = await fetch(`${baseUrl}/api/auth/github`, { redirect: 'manual' });
      assert.equal(start1.status, 302);
      const authUrl = new URL(start1.headers.get('location')!);
      const state1 = authUrl.searchParams.get('state')!;
      const challenge1 = authUrl.searchParams.get('code_challenge')!;
      assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
      assert.equal(authUrl.searchParams.get('scope'), null);
      const flowCookie1 = `repolens_flow=${splitCookies(start1).repolens_flow}`;

      // Mismatched state is rejected without issuing account cookie.
      const wrongState = await fetch(
        `${baseUrl}/api/auth/github/callback?code=code-1&state=wrong-state-value-123456`,
        { headers: { Cookie: flowCookie1 }, redirect: 'manual' },
      );
      assert.equal(wrongState.status, 303);
      assert.equal(wrongState.headers.get('location'), '/?auth=failed');

      // Missing binding cookie is rejected.
      const missingCookie = await fetch(
        `${baseUrl}/api/auth/github/callback?code=code-1&state=${encodeURIComponent(state1)}`,
        { redirect: 'manual' },
      );
      assert.equal(missingCookie.status, 303);
      assert.equal(missingCookie.headers.get('location'), '/?auth=failed');

      // 4. Access denial produces cancelled redirect and consumes the grant.
      const cancelCallback = await fetch(
        `${baseUrl}/api/auth/github/callback?error=access_denied&state=${encodeURIComponent(state1)}`,
        { headers: { Cookie: flowCookie1 }, redirect: 'manual' },
      );
      assert.equal(cancelCallback.status, 303);
      assert.equal(cancelCallback.headers.get('location'), '/?auth=cancelled');

      // Replaying consumed grant fails.
      const replayDenied = await fetch(
        `${baseUrl}/api/auth/github/callback?code=code-1&state=${encodeURIComponent(state1)}`,
        { headers: { Cookie: flowCookie1 }, redirect: 'manual' },
      );
      assert.equal(replayDenied.status, 303);
      assert.equal(replayDenied.headers.get('location'), '/?auth=failed');

      // 5. Expired grant (>10m) rejects with ?auth=expired.
      const startExpired = await fetch(`${baseUrl}/api/auth/github`, { redirect: 'manual' });
      const expState = new URL(startExpired.headers.get('location')!).searchParams.get('state')!;
      const expFlow = `repolens_flow=${splitCookies(startExpired).repolens_flow}`;
      currentTime = new Date(currentTime.getTime() + 11 * 60 * 1000);
      const expiredCallback = await fetch(
        `${baseUrl}/api/auth/github/callback?code=code-exp&state=${encodeURIComponent(expState)}`,
        { headers: { Cookie: expFlow }, redirect: 'manual' },
      );
      assert.equal(expiredCallback.status, 303);
      assert.equal(expiredCallback.headers.get('location'), '/?auth=expired');

      // 6. Successful Browser A login verifies S256 PKCE verifier, persists UserModel without access token, and returns account session.
      const start2 = await fetch(`${baseUrl}/api/auth/github`, { redirect: 'manual' });
      const authUrl2 = new URL(start2.headers.get('location')!);
      const state2 = authUrl2.searchParams.get('state')!;
      const challenge2 = authUrl2.searchParams.get('code_challenge')!;
      const flowCookie2 = `repolens_flow=${splitCookies(start2).repolens_flow}`;

      const callbackOk = await fetch(
        `${baseUrl}/api/auth/github/callback?code=valid-code-1&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: `${flowCookie2}; ${guestCookie}` }, redirect: 'manual' },
      );
      assert.equal(callbackOk.status, 303);
      assert.equal(callbackOk.headers.get('location'), '/?auth=success');
      const acctCookies = splitCookies(callbackOk);
      assert.ok(acctCookies.repolens_acct);
      const acctCookieA = `repolens_acct=${acctCookies.repolens_acct}`;

      // Verify PKCE verifier matched S256 challenge sent to GitHub.
      assert.equal(seenTokenVerifiers.length, 1);
      const recomputedChallenge = crypto
        .createHash('sha256')
        .update(seenTokenVerifiers[0], 'utf8')
        .digest('base64url');
      assert.equal(recomputedChallenge, challenge2);
      assert.notEqual(challenge1, challenge2);

      // Replaying successful authorization callback fails (single-use).
      const replayOk = await fetch(
        `${baseUrl}/api/auth/github/callback?code=valid-code-1&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: flowCookie2 }, redirect: 'manual' },
      );
      assert.equal(replayOk.status, 303);
      assert.equal(replayOk.headers.get('location'), '/?auth=failed');

      // Check UserModel persisted safely with unique githubId & no OAuth token stored anywhere.
      const userDocs = await UserModel.find({}).lean();
      assert.equal(userDocs.length, 1);
      assert.equal(userDocs[0].githubId, 777);
      assert.equal(userDocs[0].login, 'alice-dev');
      assert.equal(userDocs[0].name, 'Alice Developer');
      assert.equal(JSON.stringify(userDocs[0]).includes('gho_test_token_never_persisted'), false);
      const sessionDocs = await OAuthSessionModel.find({}).lean();
      assert.equal(JSON.stringify(sessionDocs).includes('gho_test_token_never_persisted'), false);

      // 7. Authenticated report uses 30-day account retention vs 7-day guest retention and stays isolated from guest report.
      const acctCreate = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `${acctCookieA}; ${guestCookie}` },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(acctCreate.status, 201);
      assert.equal(splitCookies(acctCreate).repolens_sid, undefined);
      const acctReport = (await acctCreate.json()) as ApiSuccessResponse<ReportDetail>;

      const acctTtlDays = Math.round(
        (new Date(acctReport.data.expiresAt!).getTime() -
          new Date(acctReport.data.analyzedAt).getTime()) /
          (24 * 60 * 60 * 1000),
      );
      const guestTtlDays = Math.round(
        (new Date(guestReport.data.expiresAt!).getTime() -
          new Date(guestReport.data.analyzedAt).getTime()) /
          (24 * 60 * 60 * 1000),
      );
      assert.equal(acctTtlDays, 30);
      assert.equal(guestTtlDays, 7);

      // Signing in did NOT attach guest report to account; guest & account lists are disjoint.
      const acctList = (await (
        await fetch(`${baseUrl}/api/reports`, { headers: { Cookie: acctCookieA } })
      ).json()) as ApiSuccessResponse<ReportListResponseData>;
      assert.equal(acctList.data.total, 1);
      assert.equal(acctList.data.items[0].id, acctReport.data.id);

      const guestList = (await (
        await fetch(`${baseUrl}/api/reports`, { headers: { Cookie: guestCookie } })
      ).json()) as ApiSuccessResponse<ReportListResponseData>;
      assert.equal(guestList.data.total, 1);
      assert.equal(guestList.data.items[0].id, guestReport.data.id);

      // Cross-boundary report lookup is denied (404).
      const crossLookup = await fetch(`${baseUrl}/api/reports/${guestReport.data.id}`, {
        headers: { Cookie: acctCookieA },
      });
      assert.equal(crossLookup.status, 404);

      // /api/auth/me includes savedReportCount, avatarUrl, and retention policy.
      const meAcct = (await (
        await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: acctCookieA } })
      ).json()) as AuthSessionResponse;
      assert.equal(meAcct.authenticated, true);
      assert.equal(meAcct.login, 'alice-dev');
      assert.equal(meAcct.user?.githubId, 777);
      assert.equal(meAcct.savedReportCount, 1);
      assert.equal(meAcct.retention.accountReportTtlDays, 30);

      // 8. Browser B logs in as the SAME numeric GitHub user AFTER username rename -> updates existing User doc & accesses same account reports!
      upstreamProfile = {
        ...upstreamProfile,
        login: 'alice-renamed',
        name: 'Alice R.',
      };
      const start3 = await fetch(`${baseUrl}/api/auth/github`, { redirect: 'manual' });
      const state3 = new URL(start3.headers.get('location')!).searchParams.get('state')!;
      const flowCookie3 = `repolens_flow=${splitCookies(start3).repolens_flow}`;
      const callbackB = await fetch(
        `${baseUrl}/api/auth/github/callback?code=valid-code-2&state=${encodeURIComponent(state3)}`,
        { headers: { Cookie: flowCookie3 }, redirect: 'manual' },
      );
      const acctCookieB = `repolens_acct=${splitCookies(callbackB).repolens_acct}`;

      const updatedUsers = await UserModel.find({}).lean();
      assert.equal(updatedUsers.length, 1);
      assert.equal(updatedUsers[0].login, 'alice-renamed');
      assert.equal(updatedUsers[0].name, 'Alice R.');

      const sameAccountReportViaB = await fetch(`${baseUrl}/api/reports/${acctReport.data.id}`, {
        headers: { Cookie: acctCookieB },
      });
      assert.equal(sameAccountReportViaB.status, 200);

      // 9. Logout requires exact origin & header, clears only Browser A session, leaves Browser B active.
      const badLogout = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'X-RepoLens': 'logout', Cookie: acctCookieA },
      });
      assert.equal(badLogout.status, 403);

      const okLogoutA = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Origin: 'https://repolens.example', 'X-RepoLens': 'logout', Cookie: acctCookieA },
      });
      assert.equal(okLogoutA.status, 204);

      // Verify Browser A session was revoked in MongoDB while Browser B session remains.
      const remainingSessions = await OAuthSessionModel.find({ kind: 'session' }).lean();
      assert.equal(remainingSessions.length, 1);
      assert.equal(remainingSessions[0].login, 'alice-renamed');

      // Browser A returns to original isolated guest history cleanly without seeing account reports.
      const guestRestored = (await (
        await fetch(`${baseUrl}/api/reports`, { headers: { Cookie: guestCookie } })
      ).json()) as ApiSuccessResponse<ReportListResponseData>;
      assert.equal(guestRestored.data.total, 1);
      assert.equal(guestRestored.data.items[0].id, guestReport.data.id);

      const reportsAfterLogoutA = await fetch(`${baseUrl}/api/reports`, {
        headers: { Cookie: acctCookieA },
      });
      assert.equal(reportsAfterLogoutA.status, 401);
      const errBody = (await reportsAfterLogoutA.json()) as ApiErrorResponse;
      assert.equal(errBody.error.code, 'SESSION_EXPIRED');

      // Browser B remains authenticated!
      const meB = (await (
        await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: acctCookieB } })
      ).json()) as AuthSessionResponse;
      assert.equal(meB.authenticated, true);
      assert.equal(meB.login, 'alice-renamed');

      // 10. Session expiration (>7 days) denies account reports cleanly with 401.
      currentTime = new Date(currentTime.getTime() + 8 * 24 * 60 * 60 * 1000);
      const expiredSessionRes = await fetch(`${baseUrl}/api/reports`, {
        headers: { Cookie: acctCookieB },
      });
      assert.equal(expiredSessionRes.status, 401);

      const expiredMe = (await (
        await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: acctCookieB } })
      ).json()) as AuthSessionResponse;
      assert.equal(expiredMe.authenticated, false);
      assert.equal(expiredMe.status, 'expired');
    });
  });

  it('degrades gracefully during MongoDB outage without blocking guest analysis or trapping signed-in cookies', async () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://repolens.example',
      GITHUB_CLIENT_ID: 'client-id-1',
      GITHUB_CLIENT_SECRET: 'client-secret-1',
    });

    const app = createApp({
      config,
      mongodbConfigured: true,
      getDatabaseStatus: () => getDatabaseStatus(true, 0),
    });

    await withServer(app, async (baseUrl) => {
      // Guest without account cookie can still run built-in demo offline.
      const guestSample = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(guestSample.status, 200);
      const guestSampleBody = (await guestSample.json()) as ApiSuccessResponse<ReportDetail>;
      assert.equal(guestSampleBody.data.saved, false);

      // Visitor holding an account cookie while DB is unreachable receives 503 ACCOUNT_UNAVAILABLE and /auth/me status 'unavailable'.
      const fakeAcctCookie = `repolens_acct=${'a'.repeat(40)}`;
      const acctReports = await fetch(`${baseUrl}/api/reports`, {
        headers: { Cookie: fakeAcctCookie },
      });
      assert.equal(acctReports.status, 503);
      const acctErr = (await acctReports.json()) as ApiErrorResponse;
      assert.equal(acctErr.error.code, 'ACCOUNT_UNAVAILABLE');

      const meUnavailable = (await (
        await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: fakeAcctCookie } })
      ).json()) as AuthSessionResponse;
      assert.equal(meUnavailable.status, 'unavailable');
      assert.equal(meUnavailable.authenticated, false);

      // Sign-out still succeeds while DB is offline so user can escape back to guest mode.
      const offlineLogout = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: 'https://repolens.example',
          'X-RepoLens': 'logout',
          Cookie: fakeAcctCookie,
        },
      });
      assert.equal(offlineLogout.status, 204);
    });
  });
});
