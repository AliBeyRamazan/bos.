import { Request, Response, NextFunction } from 'express';
import { sessionStore } from '../security/sessionStore.js';
import type { RoleTokenId } from '../security/roleTokens.js';
import { attachRequestPrincipal } from './accessControl.js';

declare global {
  namespace Express {
    interface Request {
      teacher?: {
        id: string;
        username: string;
        roleTokenId?: RoleTokenId;
        departmentId?: string | null;
        scope?: string;
        authVersion?: number;
        tokenId?: string;
        iat?: number;
        exp?: number;
      };
    }
  }
}

export interface AuthMiddlewareOptions {
  allowMaintenance?: boolean;
}

export function createAuthMiddleware(options: AuthMiddlewareOptions = {}) {
  const allowMaintenance = options.allowMaintenance === true;
  return async function authenticateRequest(
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    const result = await sessionStore.authenticate(req.headers.authorization, {
      fromHeader: true,
      allowMaintenance,
      touchActivity: req.headers['x-user-activity'] === '1',
    });

    if (!result.ok) {
      if (result.reason === 'missing') {
        return res.status(401).json({ error: 'Giriş icazəsi tələb olunur' });
      }
      if (result.reason === 'idle') {
        return res.status(401).json({
          error: { message: 'Uzun müddət fəaliyyət olmadığı üçün sessiya bitdi. Yenidən daxil olun.', code: 'session_idle' },
        });
      }
      if (result.reason === 'maintenance') {
        return res.status(401).json({ error: { message: result.message, code: 'maintenance' } });
      }
      return res.status(401).json({
        error: 'Sessiyanın müddəti bitib və ya sessiya etibarsızdır. Yenidən daxil olun.',
      });
    }

    req.teacher = result.session;
    attachRequestPrincipal(req);
    next();
  };
}

export const authMiddleware = createAuthMiddleware();
export const authMiddlewareAllowMaintenance = createAuthMiddleware({ allowMaintenance: true });

export async function optionalAuthMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  const result = await sessionStore.authenticate(req.headers.authorization, {
    fromHeader: true,
    allowMaintenance: false,
    touchActivity: false,
  });

  if (result.ok) {
    req.teacher = result.session;
    attachRequestPrincipal(req);
  }

  next();
}
