import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import type { Express } from 'express';
import type {
  ApiSuccessResponse,
  ReportDetail,
  ReportImpactResponseData,
  ReportListResponseData,
} from '../../shared/types.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { getDatabaseStatus } from '../src/db.js';
import { ReportModel } from '../src/models/Report.js';

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI?.trim() || 'mongodb://127.0.0.1:27017/repolens_test_integration';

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

describe('Real MongoDB persistence integration', () => {
  let connected = false;

  before(async () => {
    try {
      await mongoose.connect(TEST_MONGO_URI, { serverSelectionTimeoutMS: 2000 });
      connected = true;
      await ReportModel.syncIndexes();
      await ReportModel.deleteMany({});
    } catch {
      connected = false;
    }
  });

  after(async () => {
    if (connected) {
      await ReportModel.deleteMany({});
      await mongoose.disconnect();
    }
  });

  it('persists, paginates, enforces session ownership, caps history, expires, and deletes in MongoDB', async (t) => {
    if (!connected) {
      if (process.env.REQUIRE_MONGO_TESTS === '1') {
        assert.fail(`MongoDB test instance not reachable at ${TEST_MONGO_URI}`);
      }
      t.skip('Local test MongoDB unavailable; skipping live MongoDB test.');
      return;
    }

    let currentTime = new Date('2026-12-23T12:00:00.000Z');
    const config = loadConfig({
      MONGODB_URI: TEST_MONGO_URI,
      MAX_REPORTS_PER_SESSION: '3',
      REPORT_TTL_DAYS: '7',
    });

    const app = createApp({
      config,
      mongodbConfigured: true,
      getDatabaseStatus: () => getDatabaseStatus(true, mongoose.connection.readyState),
      now: () => currentTime,
    });

    await withServer(app, async (baseUrl) => {
      // Create 4 reports in Session A; maxReportsPerSession=3 must cap retained history to 3.
      const createdIds: string[] = [];
      let cookieA = '';

      for (let i = 0; i < 4; i += 1) {
        currentTime = new Date(currentTime.getTime() + 1000);
        const res = await fetch(`${baseUrl}/api/reports`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(cookieA ? { Cookie: cookieA } : {}),
          },
          body: JSON.stringify({ source: 'sample' }),
        });
        assert.equal(res.status, 201);
        if (!cookieA) {
          cookieA = res.headers.get('set-cookie')!.split(';')[0];
        }
        const body = (await res.json()) as ApiSuccessResponse<ReportDetail>;
        createdIds.push(body.data.id);
      }

      // Oldest report (createdIds[0]) should be pruned by session cap.
      const listRes = await fetch(`${baseUrl}/api/reports?page=1&limit=2`, {
        headers: { Cookie: cookieA },
      });
      assert.equal(listRes.status, 200);
      const listPage1 = (await listRes.json()) as ApiSuccessResponse<ReportListResponseData>;
      assert.equal(listPage1.data.total, 3);
      assert.equal(listPage1.data.totalPages, 2);
      assert.equal(listPage1.data.items.length, 2);
      assert.equal(listPage1.data.items[0].id, createdIds[3]);
      assert.equal(listPage1.data.items[1].id, createdIds[2]);

      // Verify raw Mongo document stores derived graph only (no source code, no raw session token).
      const rawDoc = await ReportModel.findById(createdIds[3]).lean();
      assert.ok(rawDoc);
      const rawToken = cookieA.split('=')[1];
      assert.notEqual(rawDoc.sessionHash, rawToken);
      assert.equal(rawDoc.sessionHash.length, 64);

      // Session B isolation against real MongoDB queries.
      const sessionBRes = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(sessionBRes.status, 201);
      const cookieB = sessionBRes.headers.get('set-cookie')!.split(';')[0];

      const crossGet = await fetch(`${baseUrl}/api/reports/${createdIds[3]}`, {
        headers: { Cookie: cookieB },
      });
      assert.equal(crossGet.status, 404);

      // Impact endpoint works from persisted MongoDB report.
      const impactRes = await fetch(
        `${baseUrl}/api/reports/${createdIds[3]}/impact?file=pricing.ts`,
        { headers: { Cookie: cookieA } },
      );
      assert.equal(impactRes.status, 200);
      const impactBody = (await impactRes.json()) as ApiSuccessResponse<ReportImpactResponseData>;
      assert.deepEqual(impactBody.data.impact.directPaths, ['Cart.tsx', 'Checkout.tsx', 'tax.ts']);

      // Expiration enforcement even before MongoDB background TTL sweep runs.
      currentTime = new Date(currentTime.getTime() + 8 * 24 * 60 * 60 * 1000);
      const expiredGet = await fetch(`${baseUrl}/api/reports/${createdIds[3]}`, {
        headers: { Cookie: cookieA },
      });
      assert.equal(expiredGet.status, 404);

      const expiredList = await fetch(`${baseUrl}/api/reports`, {
        headers: { Cookie: cookieA },
      });
      assert.equal(expiredList.status, 200);
      assert.equal(((await expiredList.json()) as ApiSuccessResponse<ReportListResponseData>).data.total, 0);
    });

    // Reset clock and test explicit deletion in MongoDB.
    currentTime = new Date('2026-12-23T13:00:00.000Z');
    await withServer(app, async (baseUrl) => {
      const createRes = await fetch(`${baseUrl}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'sample' }),
      });
      assert.equal(createRes.status, 201);
      const cookie = createRes.headers.get('set-cookie')!.split(';')[0];
      const created = (await createRes.json()) as ApiSuccessResponse<ReportDetail>;

      const delRes = await fetch(`${baseUrl}/api/reports/${created.data.id}`, {
        method: 'DELETE',
        headers: { Cookie: cookie },
      });
      assert.equal(delRes.status, 204);

      const docAfterDelete = await ReportModel.findById(created.data.id).lean();
      assert.equal(docAfterDelete, null);
    });
  });
});
