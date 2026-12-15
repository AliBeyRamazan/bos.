// Express middleware over security/accessControl.ts; caches the resolved Principal per request.
import type { NextFunction, Request, Response } from 'express';
import { getDatabase, type Database } from '../database/init.js';
import {
  getDataCategoryPolicy,
  type DataCategoryId,
  type DataSensitivity,
} from '../security/dataClassification.js';
import {
  authorizeAccountModification,
  authorizeAnyRight,
  authorizeDataCategory,
  authorizeRight,
  authorizeRole,
  authorizeStudentAccess,
  resolvePrincipal,
  type Level,
  type Principal,
  type RoleTokenId,
} from '../security/accessControl.js';

declare global {
  namespace Express {
    interface Request {
      principal?: Principal | null;
      dataCategory?: DataCategoryId;
      dataSensitivity?: DataSensitivity;
    }
  }
}

export interface RequestAccess {
  readonly db: Database;
  readonly principal: Principal | null;
}

interface CachedRequestAccess extends RequestAccess {
  readonly teacherId: string | undefined;
}

export interface DataCategoryGuardOptions {
  allowedRoles?: readonly RoleTokenId[];
  allowAnonymous?: boolean;
}

export type AccessContext = {
  db: Database;
  principal: Principal;
  viewer: Principal;
  access: { teacher: any; allowedSubjects: Set<string> };
};

const requestAccessCache = new WeakMap<Request, CachedRequestAccess>();

export function resolveRequestAccess(req: Request, explicitDb?: Database): RequestAccess {
  const teacherId = req.teacher?.id;
  const cached = requestAccessCache.get(req);
  if (cached && cached.teacherId === teacherId && (!explicitDb || cached.db === explicitDb)) {
    return cached;
  }
  const db = explicitDb ?? getDatabase();
  const principal = teacherId ? resolvePrincipal(db, teacherId) : null;
  const entry: CachedRequestAccess = { db, teacherId, principal };
  if (!explicitDb) {
    requestAccessCache.set(req, entry);
  }
  req.principal = principal;
  return entry;
}

export function attachRequestPrincipal(req: Request): Principal | null {
  return resolveRequestAccess(req).principal;
}

export function resolveRequestPrincipal(req: Request, explicitDb?: Database): Principal | null {
  return resolveRequestAccess(req, explicitDb).principal;
}

export function requireDataCategory(
  categoryId: DataCategoryId,
  options: DataCategoryGuardOptions = {}
) {
  const policy = getDataCategoryPolicy(categoryId);

  return function dataCategoryGuard(req: Request, res: Response, next: NextFunction) {
    req.dataCategory = categoryId;
    req.dataSensitivity = policy.sensitivity;
    res.setHeader('X-Data-Category', categoryId);

    const authenticated = Boolean(req.teacher?.id);
    const principal = authenticated ? resolveRequestPrincipal(req) : null;
    const decision = authorizeDataCategory(principal, categoryId, {
      allowedRoles: options.allowedRoles,
      allowAnonymous: options.allowAnonymous,
      authenticated,
    });

    if (!decision.ok) {
      return res.status(decision.status).json({ error: decision.error });
    }
    next();
  };
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const authenticated = Boolean(req.teacher?.id);
  const principal = authenticated ? resolveRequestPrincipal(req) : null;
  const decision = authorizeRole(principal, 'admin', { authenticated });
  if (!decision.ok) {
    return res.status(decision.status).json({ error: decision.error });
  }
  next();
}

// Admins and inspectors. Course/platoon scope for inspectors is enforced by the handler via Principal.
export function requireAdminOrInspector(req: Request, res: Response, next: NextFunction) {
  const authenticated = Boolean(req.teacher?.id);
  const principal = authenticated ? resolveRequestPrincipal(req) : null;
  const decision = authorizeRole(principal, 'manager', { authenticated });
  if (!decision.ok) {
    return res.status(decision.status).json({ error: decision.error });
  }
  next();
}

// The route serves these sections: the principal needs `level` in at least one section its role owns.
export function requireRight(keys: string | string[], level: Exclude<Level, 'none'> = 'view') {
  return (req: Request, res: Response, next: NextFunction) => {
    const authenticated = Boolean(req.teacher?.id);
    const principal = authenticated ? resolveRequestPrincipal(req) : null;
    const decision = authorizeRight(principal, keys, level, authenticated);
    if (!decision.ok) {
      return res.status(decision.status).json({ error: decision.error });
    }
    next();
  };
}

// Like requireRight, with an explicit level per section ([key, level] pairs).
export function requireAnyRight(pairs: Array<[string, Exclude<Level, 'none'>]>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const authenticated = Boolean(req.teacher?.id);
    const principal = authenticated ? resolveRequestPrincipal(req) : null;
    const decision = authorizeAnyRight(principal, pairs, authenticated);
    if (!decision.ok) {
      return res.status(decision.status).json({ error: decision.error });
    }
    next();
  };
}

export function protectTargetAccount(req: Request, res: Response, next: NextFunction) {
  const { db, principal } = resolveRequestAccess(req);
  const decision = authorizeAccountModification(db, principal, String(req.params.id || ''));
  if (!decision.ok) {
    return res.status(decision.status).json({ error: decision.error });
  }
  next();
}

export function getAccessContext(req: Request, res: Response): AccessContext | null {
  if (!req.teacher?.id) {
    res.status(401).json({ error: 'Giriş icazəsi tələb olunur' });
    return null;
  }
  const { db, principal } = resolveRequestAccess(req);
  if (!principal) {
    res.status(403).json({ error: 'Müəllim tapılmadı' });
    return null;
  }
  return {
    db,
    principal,
    viewer: principal,
    access: { teacher: principal.teacher, allowedSubjects: principal.allowedSubjects },
  };
}

export function requireStudentAccessible(
  req: Request,
  res: Response,
  db: Database,
  studentId: number
) {
  const principal = resolveRequestPrincipal(req, db);
  const decision = authorizeStudentAccess(db, principal, studentId);
  if (!decision.ok) {
    res.status(decision.status).json({ error: decision.error });
    return null;
  }
  return decision.student;
}

export function requireManager(
  res: Response,
  viewer: Principal,
  message = 'Bu əməliyyat yalnız admin və ya inspektor üçündür'
) {
  if (viewer.isManager) return true;
  res.status(403).json({ error: message });
  return false;
}

export function requireAdminViewer(
  res: Response,
  viewer: Principal,
  message = 'Bu əməliyyat yalnız admin üçündür'
) {
  if (viewer.isAdmin) return true;
  res.status(403).json({ error: message });
  return false;
}
