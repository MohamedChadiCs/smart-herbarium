import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors';
import { logger } from '../config/logger';

const body = (req: { requestId?: string }, code: string, message: string, details?: unknown) =>
  ({ error: { code, message, details: details ?? [], requestId: req.requestId } });

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json(body(req, 'NOT_FOUND', 'Route not found'));
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return void res.status(400).json(body(req, 'VALIDATION_ERROR', 'Request validation failed', details));
  }
  if (err instanceof AppError) {
    return void res.status(err.status).json(body(req, err.code, err.message, err.details));
  }
  if (err?.type === 'entity.parse.failed') {
    return void res.status(400).json(body(req, 'VALIDATION_ERROR', 'Malformed JSON body'));
  }
  if (err?.type === 'entity.too.large') {
    return void res.status(413).json(body(req, 'PAYLOAD_TOO_LARGE', 'Request body too large'));
  }
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return void res.status(413).json(body(req, 'PAYLOAD_TOO_LARGE', 'File too large'));
  }
  if (typeof err?.code === 'string' && err.code.startsWith('LIMIT_')) {
    return void res.status(400).json(body(req, 'VALIDATION_ERROR', 'Invalid upload'));
  }
  logger.error({ err: { message: err?.message, stack: err?.stack }, requestId: req.requestId }, 'unhandled error');
  res.status(500).json(body(req, 'INTERNAL_ERROR', 'An unexpected error occurred'));
};
