import { NextFunction, Request, Response } from 'express';
import status from 'http-status';
import { HttpApiError } from '../types/events.js';

/**
 * Global error handler converting body-parser JSON syntax errors and HttpApiError
 * instances into Night Watch's exact { "error": "<CODE>" } format.
 */
export const globalErrorHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void => {
  if (err instanceof HttpApiError) {
    res.status(err.status).json({ error: err.code });
    return;
  }

  if (err instanceof SyntaxError && 'status' in err && err.status === 400) {
    res.status(status.BAD_REQUEST).json({ error: 'MALFORMED_JSON' });
    return;
  }

  console.error('Unhandled error in Night Watch:', err);
  res.status(status.INTERNAL_SERVER_ERROR).json({ error: 'INTERNAL_ERROR' });
};
