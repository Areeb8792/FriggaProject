import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import type { Express } from 'express';
import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  ReportDetail,
  ReportImpactResponseData,
  ReportListResponseData,
} from '../../shared/types.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { ReportDocumentAttrs } from '../src/models/Report.js';
import type { FetchLike } from '../src/services/githubService.js';
import type { ReportStore, StoredReportRecord } from '../src/services/reportService.js';

function createInMemoryReportStore(): ReportStore {
  const records: StoredReportRecord[] = [];
  let seq = 1;

  return {
    async saveReport(attrs: ReportDocumentAttrs, maxReportsPerSession: number) {
      const id = String(seq).padStart(24, '0');
      seq += 1;
      const now = new Date();
      const record: StoredReportRecord = {
        ...attrs,
        id,
        createdAt: now,
        updatedAt: now,
      };
      records.push(record);

      const sessionRecords = records
        .filter((item) => item.sessionHash === attrs.sessionHash)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));

      for (const extra of sessionRecords.slice(maxReportsPerSession)) {
        const idx = records.findIndex((item) => item.id === extra.id);
        if (idx >= 0) records.splice(idx, 1);
      }

      return record;
    },

    async listReports(sessionHash, page, limit, now) {
      const matching = records
        .filter((item) => item.sessionHash === sessionHash && item.expiresAt.getTime() > now.getTime())
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      const skip = (page - 1) * limit;
      return {
        items: matching.slice(skip, skip + limit),
        total: matching.length,
      };
    },

    async findReportById(id, sessionHash, now) {
      return (
        records.find(
          (item) =>
            item.id === id &&
            item.sessionHash === sessionHash &&
            item.expiresAt.getTime() > now.getTime(),
        ) ?? null
      );
    },

    async deleteReportById(id, sessionHash, now) {
      const idx = records.findIndex(
        (item) =>
          item.id === id &&
          item.sessionHash === sessionHash &&
          item.expiresAt.getTime() > now.getTime(),
      );
      if (idx < 0) return false;
      records.splice(idx, 1);
      return true;
    },
  };
}

function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie, 'Expected Set-Cookie header');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Path=\//i);
  return setCookie.split(';')[0];
}

function createMockGitHubFetch(commitSha = 'sha-initial-1'): FetchLike {
  return async (input) => {
    const url = String(input);
    if (url.endsWith('/repos/acme/repolens-demo')) {
      return new Response(
        JSON.stringify({
          name: 'repolens-demo',
          private: false,
          default_branch: 'main',
          language: 'TypeScript',
          description: 'Mocked repo',
          html_url: 'https://github.com/acme/repolens-demo',
          owner: { login: 'acme' },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/branches/main')) {
      return new Response(JSON.stringify({ commit: { sha: commitSha } }), { status: 200 });
    }
    if (url.includes('/git/trees/')) {
      return new Response(
        JSON.stringify({
          sha: commitSha,
          truncated: false,
          tree: [
            { path: 'src/app.ts', mode: '100644', type: 'blob', sha: 'blob-app', size: 60 },
            { path: 'src/util.ts', mode: '100644', type: 'blob', sha: 'blob-util', size: 30 },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/git/blobs/blob-app')) {
      return new Response(
        JSON.stringify({
          size: 50,
          encoding: 'base64',
          content: Buffer.from("import { sum } from './util';\nexport const x = sum(1, 2);\n").toString('base64'),
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/git/blobs/blob-util')) {
      return new Response(
        JSON.stringify({
          size: 40,
          encoding: 'base64',
          content: Buffer.from('export const sum = (a: number, b: number) => a + b;\n').toString('base64'),
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
  };
}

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

describe('Reports API integration & session isolation', () => {
  it('creates sample report, verifies 7-file/7-edge/pricing.ts impact, lists, retrieves, and deletes', async () => {
    const app = createApp({
      config: loadConfig({}),
      reportStore: createInMemoryReportStore(),
      getDatabaseStatus: () => ({
        state: 'connected',
        readyState: 1,
        configured: true,
        message: 'Connected.',
      }),
    });

    await withServer(app, async (baseUrl) => {
      const createRes = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(createRes.status, 201);
      assert.ok(createRes.headers.get('x-content-type-options'));
      const cookieA = extractSessionCookie(createRes);

      const created = (await createRes.json()) as ApiSuccessResponse<ReportDetail>;
      assert.equal(created.success, true);
      assert.equal(created.data.saved, true);
      assert.equal(created.data.source, 'sample');
      assert.equal(created.data.analysis.stats.fileCount, 7);
      assert.equal(created.data.analysis.stats.edgeCount, 7);
      assert.equal(created.data.analysis.cycles.length, 1);
      assert.deepEqual(created.data.analysis.cycles[0].nodes, ['pricing.ts', 'tax.ts', 'pricing.ts']);

      // Session ID must never leak in JSON response.
      const serialized = JSON.stringify(created);
      assert.doesNotMatch(serialized, /sessionHash|repolens_sid/);

      const reportId = created.data.id;

      // List saved reports (lightweight summaries without full graph).
      const listRes = await fetch(`${baseUrl}/api/reports?page=1&limit=10`, {
        headers: { Cookie: cookieA },
      });
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as ApiSuccessResponse<ReportListResponseData>;
      assert.equal(listBody.data.total, 1);
      assert.equal(listBody.data.items[0].id, reportId);
      assert.equal(listBody.data.items[0].fileCount, 7);
      assert.equal(listBody.data.items[0].edgeCount, 7);
      assert.equal(listBody.data.items[0].cycleCount, 1);
      assert.equal('analysis' in (listBody.data.items[0] as unknown as Record<string, unknown>), false);

      // Retrieve saved report.
      const getRes = await fetch(`${baseUrl}/api/reports/${reportId}`, {
        headers: { Cookie: cookieA },
      });
      assert.equal(getRes.status, 200);
      const fetched = (await getRes.json()) as ApiSuccessResponse<ReportDetail>;
      assert.equal(fetched.data.id, reportId);
      assert.equal(fetched.data.analysis.edges.length, 7);

      // Change impact for pricing.ts: 3 direct, 2 indirect, 5 total, self excluded.
      const impactRes = await fetch(
        `${baseUrl}/api/reports/${reportId}/impact?file=${encodeURIComponent('pricing.ts')}`,
        { headers: { Cookie: cookieA } },
      );
      assert.equal(impactRes.status, 200);
      const impactBody = (await impactRes.json()) as ApiSuccessResponse<ReportImpactResponseData>;
      assert.equal(impactBody.data.impact.excludedSelf, true);
      assert.deepEqual(impactBody.data.impact.directPaths, ['Cart.tsx', 'Checkout.tsx', 'tax.ts']);
      assert.deepEqual(impactBody.data.impact.indirectPaths, ['App.tsx', 'analytics.ts']);
      assert.equal(
        impactBody.data.impact.direct.length + impactBody.data.impact.indirect.length,
        5,
      );

      // Session B isolation checks.
      const sessionBCreate = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      const cookieB = extractSessionCookie(sessionBCreate);
      assert.notEqual(cookieA, cookieB);

      const getAsB = await fetch(`${baseUrl}/api/reports/${reportId}`, {
        headers: { Cookie: cookieB },
      });
      assert.equal(getAsB.status, 404);

      const impactAsB = await fetch(
        `${baseUrl}/api/reports/${reportId}/impact?file=pricing.ts`,
        { headers: { Cookie: cookieB } },
      );
      assert.equal(impactAsB.status, 404);

      const deleteAsB = await fetch(`${baseUrl}/api/reports/${reportId}`, {
        method: 'DELETE',
        headers: { Cookie: cookieB },
      });
      assert.equal(deleteAsB.status, 404);

      // Session A can delete its own report.
      const deleteAsA = await fetch(`${baseUrl}/api/reports/${reportId}`, {
        method: 'DELETE',
        headers: { Cookie: cookieA },
      });
      assert.equal(deleteAsA.status, 204);

      const getAfterDelete = await fetch(`${baseUrl}/api/reports/${reportId}`, {
        headers: { Cookie: cookieA },
      });
      assert.equal(getAfterDelete.status, 404);
    });
  });

  it('creates and reanalyzes mocked GitHub reports while preserving the original snapshot', async () => {
    let currentCommit = 'sha-v1';
    const app = createApp({
      config: loadConfig({}),
      reportStore: createInMemoryReportStore(),
      githubFetchImpl: (input, init) => createMockGitHubFetch(currentCommit)(input, init),
      getDatabaseStatus: () => ({
        state: 'connected',
        readyState: 1,
        configured: true,
        message: 'Connected.',
      }),
    });

    await withServer(app, async (baseUrl) => {
      const res1 = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'github',
          repositoryUrl: 'https://github.com/acme/repolens-demo',
        }),
      });
      assert.equal(res1.status, 201);
      const cookie = extractSessionCookie(res1);
      const body1 = (await res1.json()) as ApiSuccessResponse<ReportDetail>;
      assert.equal(body1.data.source, 'github');
      assert.equal(body1.data.repository.commitSha, 'sha-v1');
      assert.equal(body1.data.analysis.edges.length, 1);

      // Reanalyze after upstream commit advances.
      currentCommit = 'sha-v2';
      const reanalyzeRes = await fetch(`${baseUrl}/api/reports/${body1.data.id}/reanalyze`, {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      assert.equal(reanalyzeRes.status, 201);
      const body2 = (await reanalyzeRes.json()) as ApiSuccessResponse<ReportDetail>;
      assert.notEqual(body2.data.id, body1.data.id);
      assert.equal(body2.data.repository.commitSha, 'sha-v2');

      // Original snapshot remains intact.
      const originalRes = await fetch(`${baseUrl}/api/reports/${body1.data.id}`, {
        headers: { Cookie: cookie },
      });
      assert.equal(originalRes.status, 200);
      const originalBody = (await originalRes.json()) as ApiSuccessResponse<ReportDetail>;
      assert.equal(originalBody.data.repository.commitSha, 'sha-v1');
    });
  });

  it('keeps sample and sample impact usable when MongoDB is unavailable', async () => {
    const app = createApp({
      config: loadConfig({}),
      reportStore: createInMemoryReportStore(),
      getDatabaseStatus: () => ({
        state: 'disconnected',
        readyState: 0,
        configured: false,
        message: 'MongoDB is disconnected.',
      }),
    });

    await withServer(app, async (baseUrl) => {
      const sampleRes = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(sampleRes.status, 200);
      const sampleBody = (await sampleRes.json()) as ApiSuccessResponse<ReportDetail>;
      assert.equal(sampleBody.data.saved, false);
      assert.equal(sampleBody.data.id, 'sample-transient');
      assert.ok(sampleBody.warnings.length >= 1);

      const impactRes = await fetch(`${baseUrl}/api/reports/sample-transient/impact?file=pricing.ts`);
      assert.equal(impactRes.status, 200);
      const impactBody = (await impactRes.json()) as ApiSuccessResponse<ReportImpactResponseData>;
      assert.equal(impactBody.data.saved, false);
      assert.deepEqual(impactBody.data.impact.directPaths, ['Cart.tsx', 'Checkout.tsx', 'tax.ts']);

      const listRes = await fetch(`${baseUrl}/api/reports`);
      assert.equal(listRes.status, 503);
      const listErr = (await listRes.json()) as ApiErrorResponse;
      assert.equal(listErr.success, false);
      assert.equal(listErr.error.code, 'DATABASE_UNAVAILABLE');
    });
  });

  it('validates inputs, enforces rate limiting, and rejects cross-site origins', async () => {
    let clock = 1_000_000;
    const app = createApp({
      config: loadConfig({ RATE_LIMIT_ANALYZE_MAX: '2' }),
      reportStore: createInMemoryReportStore(),
      rateLimitNow: () => clock,
      getDatabaseStatus: () => ({
        state: 'connected',
        readyState: 1,
        configured: true,
        message: 'Connected.',
      }),
    });

    await withServer(app, async (baseUrl) => {
      // Unexpected property rejected
      const badProp = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample', extra: true }),
      });
      assert.equal(badProp.status, 400);
      const cookie = extractSessionCookie(badProp);

      // Invalid report ID
      const badId = await fetch(`${baseUrl}/api/reports/not-an-object-id`, {
        headers: { Cookie: cookie },
      });
      assert.equal(badId.status, 400);
      assert.equal(((await badId.json()) as ApiErrorResponse).error.code, 'INVALID_REPORT_ID');

      // Cross-site Origin rejected
      const badOrigin = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
          Cookie: cookie,
        },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(badOrigin.status, 403);
      assert.equal(((await badOrigin.json()) as ApiErrorResponse).error.code, 'FORBIDDEN_ORIGIN');

      // Analyze rate limit enforced (2 allowed, 3rd returns 429)
      const r1 = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(r1.status, 201);
      const r2 = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(r2.status, 429);
      assert.equal(((await r2.json()) as ApiErrorResponse).error.code, 'RATE_LIMIT_EXCEEDED');

      // Window resets after advancing clock
      clock += 61_000;
      const r3 = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(r3.status, 201);
    });
  });

  it('prevents cookie-less rate-limit bypass, rejects path escapes on impact, and blocks sample reanalysis', async () => {
    let clock = 2_000_000;
    const app = createApp({
      config: loadConfig({ RATE_LIMIT_ANALYZE_MAX: '2' }),
      reportStore: createInMemoryReportStore(),
      rateLimitNow: () => clock,
      getDatabaseStatus: () => ({
        state: 'connected',
        readyState: 1,
        configured: true,
        message: 'Connected.',
      }),
    });

    await withServer(app, async (baseUrl) => {
      // Requests without returning Set-Cookie must share IP limiter bucket rather than minting unlimited buckets.
      const a1 = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(a1.status, 201);
      const cookie = extractSessionCookie(a1);
      const sampleId = ((await a1.json()) as ApiSuccessResponse<ReportDetail>).data.id;

      const a2 = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(a2.status, 201);

      const a3 = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(a3.status, 429);
      assert.equal(((await a3.json()) as ApiErrorResponse).error.code, 'RATE_LIMIT_EXCEEDED');

      // Path escape on impact query returns 400 INVALID_FILE_PATH
      const escapeRes = await fetch(
        `${baseUrl}/api/reports/${sampleId}/impact?file=${encodeURIComponent('../secret.ts')}`,
        { headers: { Cookie: cookie } },
      );
      assert.equal(escapeRes.status, 400);
      assert.equal(((await escapeRes.json()) as ApiErrorResponse).error.code, 'INVALID_FILE_PATH');

      // Missing file on impact query returns 404 FILE_NOT_FOUND
      const missingRes = await fetch(
        `${baseUrl}/api/reports/${sampleId}/impact?file=${encodeURIComponent('missing.ts')}`,
        { headers: { Cookie: cookie } },
      );
      assert.equal(missingRes.status, 404);
      assert.equal(((await missingRes.json()) as ApiErrorResponse).error.code, 'FILE_NOT_FOUND');

      // Advance clock so analyzeRateLimiter resets, then verify sample reanalysis is blocked (400)
      clock += 61_000;
      const reanalyzeSample = await fetch(`${baseUrl}/api/reports/${sampleId}/reanalyze`, {
        method: 'POST',
        headers: { Cookie: cookie },
      });
      assert.equal(reanalyzeSample.status, 400);
      assert.equal(((await reanalyzeSample.json()) as ApiErrorResponse).error.code, 'CANNOT_REANALYZE_SAMPLE');
    });
  });
});
