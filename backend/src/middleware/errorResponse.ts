import { Request, Response, NextFunction } from 'express';

function normalizeError(body: any) {
  if (body && typeof body === 'object') {
    if (body.error) {
      if (typeof body.error === 'string') {
        return { message: body.error };
      }
      if (typeof body.error === 'object') {
        const message = typeof body.error.message === 'string'
          ? body.error.message
          : 'Sorğu yerinə yetirilmədi';
        const code = typeof body.error.code === 'string' ? body.error.code : undefined;
        // What the message is about, item by item (e.g. the cadets of a lesson that are locked).
        const details = Array.isArray(body.error.details) ? body.error.details.filter((item: unknown) => typeof item === 'string').slice(0, 500) : undefined;
        return { message, ...(code ? { code } : {}), ...(details?.length ? { details } : {}) };
      }
    }

    if (typeof body.message === 'string') {
      return { message: body.message };
    }
  }

  if (typeof body === 'string') {
    return { message: body };
  }

  return { message: 'Sorğu yerinə yetirilmədi' };
}

export function errorResponseFormatter(req: Request, res: Response, next: NextFunction) {
  const originalJson = res.json.bind(res);

  res.json = ((body: any) => {
    const statusCode = res.statusCode;
    const hasErrorKey = Boolean(body && typeof body === 'object' && ('error' in body || 'errors' in body));

    if (statusCode < 400 && !hasErrorKey) {
      return originalJson(body);
    }

    if (statusCode < 400 && hasErrorKey) {
      res.status(400);
    }

    const normalizedError = normalizeError(body);
    return originalJson({
      error: normalizedError,
      requestId: req.requestId,
    });
  }) as Response['json'];

  next();
}
