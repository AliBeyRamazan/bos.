import { Request, Response, NextFunction } from 'express';
import { recordRequestMetric } from '../utils/metrics.js';

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
  const start = Date.now();

  res.on('finish', () => {
    const durationMs = Date.now() - start;
    recordRequestMetric(req.method, res.statusCode, durationMs);
  });

  next();
}
