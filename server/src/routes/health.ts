import { Router } from 'express';
import type { DatabaseStatus, HealthResponse, ReadyResponse } from '../../../shared/types.js';

export interface HealthRouterOptions {
  getDatabaseStatus: () => DatabaseStatus;
}

export function createHealthRouter(options: HealthRouterOptions): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    const payload: HealthResponse = {
      ok: true,
      service: 'repolens',
      status: 'alive',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
    res.status(200).json(payload);
  });

  router.get('/ready', (_req, res) => {
    const database = options.getDatabaseStatus();
    const isConnected = database.state === 'connected';

    const payload: ReadyResponse = {
      ok: isConnected,
      service: 'repolens',
      status: isConnected ? 'ready' : 'unavailable',
      timestamp: new Date().toISOString(),
      database,
      note: isConnected
        ? 'API process and MongoDB connection are ready.'
        : 'API process is running, but MongoDB is unavailable. Sample mode stays usable once implemented.',
    };

    res.status(isConnected ? 200 : 503).json(payload);
  });

  return router;
}
