import { createAuth } from './auth.js';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { DatabaseStatus } from '../../shared/types.js';
import { loadConfig, type AppConfig } from './config.js';
import { createReportController } from './controllers/reportController.js';
import { getDatabaseStatus as defaultGetDatabaseStatus } from './db.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRateLimiter } from './middleware/rateLimiter.js';
import { createSameOriginCsrfGuard, createSessionMiddleware } from './middleware/session.js';
import { createHealthRouter } from './routes/health.js';
import { createReportRouter } from './routes/reportRoutes.js';
import { createGitHubService, type FetchLike } from './services/githubService.js';
import {
  createMongooseReportStore,
  createReportService,
  type ReportStore,
} from './services/reportService.js';

export interface CreateAppOptions {
  mongodbConfigured?: boolean;
  getDatabaseStatus?: () => DatabaseStatus;
  clientDistDir?: string;
  serveStatic?: boolean;
  registerExtraRoutes?: (app: Express) => void;
  config?: AppConfig;
  reportStore?: ReportStore;
  githubFetchImpl?: FetchLike;
  oauthFetchImpl?: FetchLike;
  githubWebOrigin?: string;
  githubApiOrigin?: string;
  now?: () => Date;
  rateLimitNow?: () => number;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const config = options.config ?? loadConfig();
  const mongodbConfigured = options.mongodbConfigured ?? Boolean(config.mongodbUri);
  const readDatabaseStatus =
    options.getDatabaseStatus ?? (() => defaultGetDatabaseStatus(mongodbConfigured));

  app.disable('x-powered-by');
  if (config.trustProxy) {
    app.set('trust proxy', 1);
  }
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https://avatars.githubusercontent.com'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', createHealthRouter({ getDatabaseStatus: readDatabaseStatus }));

  const githubService = createGitHubService({ fetchImpl: options.githubFetchImpl });
  const reportStore = options.reportStore ?? createMongooseReportStore();
  const reportService = createReportService({
    store: reportStore,
    githubService,
    githubConfig: config.github,
    retentionConfig: config.reports,
    getDatabaseStatus: readDatabaseStatus,
    now: options.now,
  });
  const reportController = createReportController(reportService);

  const sessionMiddleware = createSessionMiddleware(config.session, config.isProduction);
  const csrfGuard = createSameOriginCsrfGuard(config.isProduction, config.oauth.origin);
  const generalRateLimiter = createRateLimiter({
    maxRequests: config.rateLimit.generalMaxRequests,
    windowMs: config.rateLimit.generalWindowMs,
    now: options.rateLimitNow,
    keyPrefix: 'general',
  });
  const analyzeRateLimiter = createRateLimiter({
    maxRequests: config.rateLimit.analyzeMaxRequests,
    windowMs: config.rateLimit.analyzeWindowMs,
    now: options.rateLimitNow,
    keyPrefix: 'analyze',
  });

  const authRateLimiter = createRateLimiter({
    maxRequests: config.rateLimit.authMaxRequests,
    windowMs: config.rateLimit.authWindowMs,
    now: options.rateLimitNow,
    keyPrefix: 'auth',
  });

  const auth = createAuth({
    config,
    getDatabaseStatus: readDatabaseStatus,
    fetchImpl: options.oauthFetchImpl,
    now: options.now,
    authRateLimiter,
    githubWebOrigin: options.githubWebOrigin,
    githubApiOrigin: options.githubApiOrigin,
  });
  app.use('/api/auth', csrfGuard, auth.router);
  app.use(
    '/api/reports',
    csrfGuard,
    auth.identity,
    sessionMiddleware,
    createReportRouter({
      controller: reportController,
      analyzeRateLimiter,
      generalRateLimiter,
    }),
  );

  if (options.registerExtraRoutes) {
    options.registerExtraRoutes(app);
  }

  // Always return JSON 404 for unknown API endpoints even when static serving is enabled.
  app.use('/api', notFoundHandler);

  if (options.serveStatic && options.clientDistDir) {
    const indexHtmlPath = path.join(options.clientDistDir, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.use(express.static(options.clientDistDir));
      app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next();
          return;
        }
        if (req.path.startsWith('/api')) {
          next();
          return;
        }
        res.sendFile(indexHtmlPath);
      });
    }
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
