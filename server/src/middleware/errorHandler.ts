import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { ApiErrorResponse } from '../../../shared/types.js';

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function sendApiError(
  res: Parameters<RequestHandler>[1],
  statusCode: number,
  code: string,
  message: string,
): void {
  const body: ApiErrorResponse = {
    ok: false,
    success: false,
    error: { code, message },
  };
  res.status(statusCode).json(body);
}

export const notFoundHandler: RequestHandler = (req, res) => {
  sendApiError(res, 404, 'NOT_FOUND', `Route not found: ${req.method} ${req.originalUrl}`);
};

function isJsonSyntaxError(error: unknown): boolean {
  return (
    error instanceof SyntaxError &&
    'status' in error &&
    (error as { status?: unknown }).status === 400 &&
    'body' in error
  );
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (isJsonSyntaxError(error)) {
    sendApiError(res, 400, 'INVALID_JSON', 'Request body must contain valid JSON.');
    return;
  }

  if (error instanceof HttpError) {
    sendApiError(res, error.statusCode, error.code, error.message);
    return;
  }

  const label = error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error';
  console.error(`[repolens] Unhandled request error (${label})`);
  sendApiError(
    res,
    500,
    'INTERNAL_ERROR',
    'An unexpected server error occurred. Please try again.',
  );
};
