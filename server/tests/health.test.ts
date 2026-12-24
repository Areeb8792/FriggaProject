import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Express } from 'express';
import type { ApiErrorResponse, HealthResponse, ReadyResponse } from '../../shared/types.js';
import { createApp } from '../src/app.js';
import { HttpError } from '../src/middleware/errorHandler.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const testTmpRoot = path.join(projectRoot, 'tmp');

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

describe('RepoLens health and readiness API', () => {
  it('GET /api/health returns 200 indicating process is alive', async () => {
    const app = createApp();

    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 200);

      const body = (await response.json()) as HealthResponse;
      assert.equal(body.ok, true);
      assert.equal(body.service, 'repolens');
      assert.equal(body.status, 'alive');
      assert.equal(typeof body.timestamp, 'string');
      assert.equal(typeof body.uptimeSeconds, 'number');
      assert.ok(body.uptimeSeconds >= 0);
    });
  });

  it('GET /api/ready returns 503 with honest disconnected status when MongoDB is unavailable', async () => {
    const app = createApp({ mongodbConfigured: false });

    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/ready`);
      assert.equal(response.status, 503);

      const body = (await response.json()) as ReadyResponse;
      assert.equal(body.ok, false);
      assert.equal(body.service, 'repolens');
      assert.equal(body.status, 'unavailable');
      assert.equal(body.database.state, 'disconnected');
      assert.equal(body.database.readyState, 0);
      assert.equal(body.database.configured, false);
      assert.match(body.database.message, /not configured|unavailable/i);
    });
  });

  it('GET /api/ready returns 200 when MongoDB status reports connected', async () => {
    const app = createApp({
      getDatabaseStatus: () => ({
        state: 'connected',
        readyState: 1,
        configured: true,
        message: 'MongoDB connection is active.',
      }),
    });

    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/ready`);
      assert.equal(response.status, 200);

      const body = (await response.json()) as ReadyResponse;
      assert.equal(body.ok, true);
      assert.equal(body.status, 'ready');
      assert.equal(body.database.state, 'connected');
      assert.equal(body.database.readyState, 1);
      assert.equal(body.database.configured, true);
    });
  });

  it('returns structured JSON 404 for unknown API routes', async () => {
    const app = createApp();

    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/does-not-exist`);
      assert.equal(response.status, 404);

      const body = (await response.json()) as ApiErrorResponse;
      assert.equal(body.ok, false);
      assert.equal(body.error.code, 'NOT_FOUND');
      assert.equal(body.error.message, 'Route not found: GET /api/does-not-exist');
    });
  });

  it('returns friendly JSON errors from error middleware for invalid JSON, HttpError, and unexpected errors', async () => {
    const app = createApp({
      registerExtraRoutes: (instance) => {
        instance.get('/api/test-http-error', () => {
          throw new HttpError(400, 'BAD_SAMPLE_INPUT', 'Sample input is invalid.');
        });
        instance.get('/api/test-crash', () => {
          throw new Error('sensitive internal detail');
        });
        instance.post('/api/test-echo', (_req, res) => {
          res.status(200).json({ ok: true });
        });
      },
    });

    await withServer(app, async (baseUrl) => {
      const badJsonResponse = await fetch(`${baseUrl}/api/test-echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid json',
      });
      assert.equal(badJsonResponse.status, 400);
      const badJsonBody = (await badJsonResponse.json()) as ApiErrorResponse;
      assert.equal(badJsonBody.ok, false);
      assert.equal(badJsonBody.error.code, 'INVALID_JSON');

      const httpErrorResponse = await fetch(`${baseUrl}/api/test-http-error`);
      assert.equal(httpErrorResponse.status, 400);
      const httpErrorBody = (await httpErrorResponse.json()) as ApiErrorResponse;
      assert.equal(httpErrorBody.ok, false);
      assert.equal(httpErrorBody.error.code, 'BAD_SAMPLE_INPUT');
      assert.equal(httpErrorBody.error.message, 'Sample input is invalid.');

      const crashResponse = await fetch(`${baseUrl}/api/test-crash`);
      assert.equal(crashResponse.status, 500);
      const crashBody = (await crashResponse.json()) as ApiErrorResponse;
      assert.equal(crashBody.ok, false);
      assert.equal(crashBody.error.code, 'INTERNAL_ERROR');
      assert.doesNotMatch(crashBody.error.message, /sensitive internal detail/);
    });
  });

  it('serves workspace HTML at / and keeps JSON 404 for unknown API routes when static serving is enabled', async () => {
    fs.mkdirSync(testTmpRoot, { recursive: true });
    const tempDir = fs.mkdtempSync(path.join(testTmpRoot, 'repolens-static-'));
    try {
      fs.writeFileSync(
        path.join(tempDir, 'index.html'),
        '<!doctype html><html><body><div id="root">RepoLens Workspace</div></body></html>',
      );

      const app = createApp({
        mongodbConfigured: false,
        clientDistDir: tempDir,
        serveStatic: true,
      });

      await withServer(app, async (baseUrl) => {
        const rootResponse = await fetch(`${baseUrl}/`);
        assert.equal(rootResponse.status, 200);
        assert.match(rootResponse.headers.get('content-type') ?? '', /text\/html/i);
        const rootHtml = await rootResponse.text();
        assert.match(rootHtml, /RepoLens Workspace/);

        const healthResponse = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthResponse.status, 200);

        const readyResponse = await fetch(`${baseUrl}/api/ready`);
        assert.equal(readyResponse.status, 503);

        const missingApiResponse = await fetch(`${baseUrl}/api/unknown-route`);
        assert.equal(missingApiResponse.status, 404);
        assert.match(missingApiResponse.headers.get('content-type') ?? '', /application\/json/i);
        const missingApiBody = (await missingApiResponse.json()) as ApiErrorResponse;
        assert.equal(missingApiBody.ok, false);
        assert.equal(missingApiBody.error.code, 'NOT_FOUND');
      });
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
