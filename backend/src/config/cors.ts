import type { CorsOptions, CorsOptionsDelegate } from 'cors';
import type { Request } from 'express';
import { CORS_ORIGINS } from './env.js';

// Local development servers. Production origins come from CORS_ORIGINS; the page that is served
// from the same host as the API (the reverse-proxy setup) is recognised on its own.
const DEVELOPMENT_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
];

const allowedOrigins = new Set([...DEVELOPMENT_ORIGINS, ...CORS_ORIGINS]);

const baseOptions: CorsOptions = {
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-User-Activity'],
  // Paged lists report total counts and page bounds in these headers.
  exposedHeaders: ['X-Total-Count', 'X-Page', 'X-Limit', 'X-Total-Pages', 'X-Data-Category'],
};

function originHost(origin: string) {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return '';
  }
}

// Browsers send Origin on same-origin POST/PUT/DELETE too; those requests come from our own page.
// Behind the proxy the browser's host arrives as X-Forwarded-Host.
function isSameOrigin(req: Request, origin: string) {
  const host = originHost(origin);
  if (!host) return false;
  const forwarded = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
  const direct = String(req.headers.host || '').trim().toLowerCase();
  return host === direct || (Boolean(forwarded) && host === forwarded);
}

export function isOriginAllowed(req: Request, origin: string | undefined) {
  if (!origin) return true;
  return allowedOrigins.has(origin.replace(/\/+$/, '')) || isSameOrigin(req, origin);
}

export const corsOptions: CorsOptionsDelegate<Request> = (req, callback) => {
  const origin = req.headers.origin;
  if (isOriginAllowed(req, origin)) {
    callback(null, { ...baseOptions, origin: true });
    return;
  }
  callback(new Error(`CORS origin not allowed: ${origin}`));
};
