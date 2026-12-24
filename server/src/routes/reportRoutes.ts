import { Router, type RequestHandler } from 'express';
import { createReportController } from '../controllers/reportController.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  createReportBodySchema,
  impactParamsSchema,
  impactQuerySchema,
  listReportsQuerySchema,
  reportIdParamsSchema,
} from '../validators/reportSchemas.js';

export interface ReportRouterOptions {
  controller: ReturnType<typeof createReportController>;
  analyzeRateLimiter: RequestHandler;
  generalRateLimiter: RequestHandler;
}

export function createReportRouter(options: ReportRouterOptions): Router {
  const router = Router();
  const { controller, analyzeRateLimiter, generalRateLimiter } = options;

  router.use(generalRateLimiter);

  router.post(
    '/',
    analyzeRateLimiter,
    validateRequest({ body: createReportBodySchema }),
    controller.createReport,
  );

  router.get(
    '/',
    validateRequest({ query: listReportsQuerySchema }),
    controller.listReports,
  );

  router.get(
    '/:id/impact',
    validateRequest({ params: impactParamsSchema, query: impactQuerySchema }),
    controller.getReportImpact,
  );

  router.get(
    '/:id',
    validateRequest({ params: reportIdParamsSchema }),
    controller.getReport,
  );

  router.delete(
    '/:id',
    validateRequest({ params: reportIdParamsSchema }),
    controller.deleteReport,
  );

  router.post(
    '/:id/reanalyze',
    analyzeRateLimiter,
    validateRequest({ params: reportIdParamsSchema }),
    controller.reanalyzeReport,
  );

  return router;
}
