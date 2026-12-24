import type { RequestHandler } from 'express';
import type { ApiSuccessResponse } from '../../../shared/types.js';
import type { ValidatedRequestData } from '../middleware/validateRequest.js';
import type { createReportService } from '../services/reportService.js';

function sendSuccess<T>(
  res: Parameters<RequestHandler>[1],
  statusCode: number,
  data: T,
  warnings: string[] = [],
): void {
  const payload: ApiSuccessResponse<T> = {
    success: true,
    data,
    warnings,
  };
  res.status(statusCode).json(payload);
}

export function createReportController(reportService: ReturnType<typeof createReportService>) {
  const createReport: RequestHandler = async (_req, res, next) => {
    try {
      const { body } = res.locals.validated as ValidatedRequestData<
        { source: 'sample' } | { source: 'github'; repositoryUrl: string }
      >;
      const sessionHash = res.locals.sessionHash as string;
      const isAuthenticated = Boolean(res.locals.isAuthenticated);
      const result = await reportService.createReport(sessionHash, body, { isAuthenticated });
      sendSuccess(res, result.saved ? 201 : 200, result.detail, result.warnings);
    } catch (error) {
      next(error);
    }
  };

  const listReports: RequestHandler = async (_req, res, next) => {
    try {
      const { query } = res.locals.validated as ValidatedRequestData<
        unknown,
        unknown,
        { page: number; limit: number }
      >;
      const sessionHash = res.locals.sessionHash as string;
      const data = await reportService.listReports(sessionHash, query.page, query.limit);
      sendSuccess(res, 200, data);
    } catch (error) {
      next(error);
    }
  };

  const getReport: RequestHandler = async (_req, res, next) => {
    try {
      const { params } = res.locals.validated as ValidatedRequestData<
        unknown,
        { id: string }
      >;
      const sessionHash = res.locals.sessionHash as string;
      const detail = await reportService.getReportById(sessionHash, params.id);
      sendSuccess(res, 200, detail, detail.coverage.partialReason ? [detail.coverage.partialReason] : []);
    } catch (error) {
      next(error);
    }
  };

  const getReportImpact: RequestHandler = async (_req, res, next) => {
    try {
      const { params, query } = res.locals.validated as ValidatedRequestData<
        unknown,
        { id: string },
        { file: string }
      >;
      const sessionHash = res.locals.sessionHash as string;
      const result = await reportService.getReportImpact(sessionHash, params.id, query.file);
      sendSuccess(res, 200, result.data, result.warnings);
    } catch (error) {
      next(error);
    }
  };

  const deleteReport: RequestHandler = async (_req, res, next) => {
    try {
      const { params } = res.locals.validated as ValidatedRequestData<
        unknown,
        { id: string }
      >;
      const sessionHash = res.locals.sessionHash as string;
      await reportService.deleteReport(sessionHash, params.id);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  const reanalyzeReport: RequestHandler = async (_req, res, next) => {
    try {
      const { params } = res.locals.validated as ValidatedRequestData<
        unknown,
        { id: string }
      >;
      const sessionHash = res.locals.sessionHash as string;
      const isAuthenticated = Boolean(res.locals.isAuthenticated);
      const result = await reportService.reanalyzeReport(sessionHash, params.id, { isAuthenticated });
      sendSuccess(res, result.saved ? 201 : 200, result.detail, result.warnings);
    } catch (error) {
      next(error);
    }
  };

  return {
    createReport,
    listReports,
    getReport,
    getReportImpact,
    deleteReport,
    reanalyzeReport,
  };
}
