import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { HttpError } from './errorHandler.js';

export interface ValidatedRequestData<TBody = unknown, TParams = unknown, TQuery = unknown> {
  body: TBody;
  params: TParams;
  query: TQuery;
}

export function validateRequest<TBody = unknown, TParams = unknown, TQuery = unknown>(schemas: {
  body?: ZodType<TBody>;
  params?: ZodType<TParams>;
  query?: ZodType<TQuery>;
}): RequestHandler {
  return (req, res, next) => {
    const validated: Partial<ValidatedRequestData<TBody, TParams, TQuery>> = {};

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        const message = result.error.issues[0]?.message ?? 'Invalid route parameter.';
        const isReportIdError = result.error.issues.some((issue) => issue.path.includes('id'));
        next(new HttpError(400, isReportIdError ? 'INVALID_REPORT_ID' : 'VALIDATION_ERROR', message));
        return;
      }
      validated.params = result.data;
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        const message = result.error.issues[0]?.message ?? 'Invalid query parameters.';
        next(new HttpError(400, 'VALIDATION_ERROR', message));
        return;
      }
      validated.query = result.data;
    }

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        const message = result.error.issues[0]?.message ?? 'Invalid request body.';
        next(new HttpError(400, 'VALIDATION_ERROR', message));
        return;
      }
      validated.body = result.data;
    }

    res.locals.validated = validated;
    next();
  };
}
