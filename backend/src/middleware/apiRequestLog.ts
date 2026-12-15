// Global API request logging middleware: records every /api/* call (reads and writes) into
// the unified database (`api_request_logs`), tagged with its DataCategoryId and RoleTokenId.
// Never persists query strings, request bodies, passwords, or raw tokens.
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { safeLogPath } from './logging.js';
import { recordApiRequestLog } from '../database/repositories/apiRequestLogRepository.js';
import {
  recordSecurityAuditEvent,
  type SecurityAuditEventType,
} from '../database/repositories/securityAuditRepository.js';
import {
  getDataCategoryPolicy,
  type DataCategoryId,
  type DataSensitivity,
} from '../security/dataClassification.js';
import { resolveRoleTokenId, type RoleTokenId } from '../security/roleTokens.js';
import { getDatabase } from '../database/init.js';

declare global {
  namespace Express {
    interface Request {
      dataCategory?: DataCategoryId;
      dataSensitivity?: DataSensitivity;
    }
  }
}

// Single source of truth for auth lifecycle routes shared with services/auditLog.ts.
export const AUTH_ROUTE_PATTERNS = Object.freeze({
  login: /^\/api\/(auth|v1\/categories\/auth-sessions)\/login$/i,
  anyLogin: /^\/api\/(auth|v1\/categories\/auth-sessions)\/login$/i,
  rotate: /^\/api\/(auth\/session\/rotate|v1\/categories\/auth-sessions\/rotate)$/i,
  logout: /^\/api\/(auth\/logout|v1\/categories\/auth-sessions\/logout)$/i,
});

export function classifySecurityEvent(
  method: string,
  cleanPath: string,
  statusCode: number
): { eventType: SecurityAuditEventType; action: string } | null {
  const upperMethod = method.toUpperCase();
  if (statusCode === 403) {
    return { eventType: 'access_denied', action: 'Səlahiyyət rədd edildi (403)' };
  }
  if (upperMethod === 'POST' && AUTH_ROUTE_PATTERNS.anyLogin.test(cleanPath)) {
    if (statusCode >= 200 && statusCode < 300) {
      return { eventType: 'login_success', action: 'Sistemə uğurlu giriş' };
    }
    if (statusCode === 401 || statusCode === 429) {
      return { eventType: 'login_failed', action: 'Uğursuz giriş cəhdi' };
    }
  }
  if (upperMethod === 'POST' && AUTH_ROUTE_PATTERNS.rotate.test(cleanPath) && statusCode >= 200 && statusCode < 300) {
    return { eventType: 'token_rotated', action: 'Sessiya tokeni yeniləndi' };
  }
  if (upperMethod === 'POST' && AUTH_ROUTE_PATTERNS.logout.test(cleanPath) && statusCode >= 200 && statusCode < 300) {
    return { eventType: 'logout', action: 'Sistemdən çıxış edildi' };
  }
  if (
    ['POST', 'PUT', 'DELETE'].includes(upperMethod) &&
    statusCode >= 200 &&
    statusCode < 300 &&
    !AUTH_ROUTE_PATTERNS.anyLogin.test(cleanPath) &&
    !AUTH_ROUTE_PATTERNS.rotate.test(cleanPath) &&
    !AUTH_ROUTE_PATTERNS.logout.test(cleanPath)
  ) {
    return { eventType: 'data_mutation', action: `${upperMethod} əməliyyatı icra edildi` };
  }
  return null;
}

export function createApiRequestLogMiddleware(
  sink = recordApiRequestLog,
  securitySink = recordSecurityAuditEvent
) {
  return function apiRequestLogHandler(req: Request, res: Response, next: NextFunction) {
    const startedAt = Date.now();
    res.on('finish', () => {
      const cleanPath = safeLogPath(req.originalUrl || req.url);
      // Routes declare their category via requireDataCategory; unmatched 404s fall back to PUBLIC_META.
      const categoryId: DataCategoryId = req.dataCategory ?? 'PUBLIC_META';
      const policy = getDataCategoryPolicy(categoryId);
      const actorId = req.teacher?.id ?? null;
      const roleTokenId: RoleTokenId | null =
        req.principal?.roleTokenId ??
        req.teacher?.roleTokenId ??
        (actorId ? resolveRoleTokenId(getDatabase(), getDatabase().teachers?.[actorId]) : null);
      const requestId = req.requestId || randomUUID();
      const method = req.method.toUpperCase();
      const requestedAt = new Date(startedAt).toISOString();
      const clientIp = String(req.ip || req.socket?.remoteAddress || '').slice(0, 120) || null;

      void sink({
        requestId,
        requestedAt,
        method,
        path: cleanPath,
        dataCategory: categoryId,
        sensitivity: req.dataSensitivity ?? policy.sensitivity,
        actorId,
        roleTokenId,
        tokenId: req.teacher?.tokenId ?? null,
        statusCode: res.statusCode,
        latencyMs: Math.max(0, Date.now() - startedAt),
        clientIp,
      }).catch((error: unknown) => {
        console.error('[api-request-log] failed to record request:', error instanceof Error ? error.message : String(error));
      });

      const securityEvent = classifySecurityEvent(method, cleanPath, res.statusCode);
      if (securityEvent) {
        void securitySink({
          id: randomUUID(),
          occurredAt: requestedAt,
          eventType: securityEvent.eventType,
          actorId,
          roleTokenId,
          dataCategory: categoryId,
          action: securityEvent.action,
          method,
          path: cleanPath,
          statusCode: res.statusCode,
          clientIp,
          requestId,
        }).catch((error: unknown) => {
          console.error('[security-audit] failed to record event:', error instanceof Error ? error.message : String(error));
        });
      }
    });
    next();
  };
}

export const apiRequestLogMiddleware = createApiRequestLogMiddleware();
