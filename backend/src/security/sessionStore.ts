// Session Store: owns opaque server-only token lifecycle, idle limits, per-token write
// serialization, revocation, and fail-closed verification backed by a single persistence adapter
// (`auth_sessions` in PostgreSQL or bounded in-memory adapter).
import { IDLE_MINUTES } from '../config/env.js';
import {
  getDatabase,
  getQueryRunner,
  type Database,
  type QueryRunner,
} from '../database/init.js';
import { academySettings } from '../services/academySettings.js';
import {
  getUserRole,
  maintenanceNoticeFor,
  matchesLiveRoleTokenId,
  resolveCanonicalRole,
  resolveDepartmentScope,
  resolveRoleTokenId,
  type CanonicalAuditRole,
  type RoleTokenId,
  type UserRole,
} from './accessControl.js';
import {
  DEFAULT_MAX_SESSIONS,
  createMemorySessionAdapter,
  createPostgresSessionAdapter,
  type AuthSessionRecord,
  type SessionPersistenceAdapter,
} from './sessionAdapters.js';
import {
  extractBearerToken,
  hashSessionToken,
  inspectSessionToken,
  issueSessionToken,
  timingSafeHashEquals,
  verifySessionToken,
  type VerifiedSessionToken,
} from './tokenEngine.js';

export {
  createMemorySessionAdapter,
  createPostgresSessionAdapter,
  type AuthSessionRecord,
  type SessionPersistenceAdapter,
};

export type SessionRole = UserRole;

export interface SessionTokenRef {
  id: string;
  tokenId?: string;
  iat?: number;
  exp?: number;
}

export interface AuthenticatedSession {
  id: string;
  username: string;
  roleTokenId: RoleTokenId;
  departmentId: string | null;
  scope: string;
  authVersion: number;
  tokenId: string;
  iat: number;
  exp: number;
}

export type AuthenticateResult =
  | { ok: true; session: AuthenticatedSession }
  | { ok: false; reason: 'missing' | 'invalid' | 'idle' | 'maintenance'; message?: string };

export interface IssuedSession {
  token: string;
  tokenHash: string;
  claims: VerifiedSessionToken;
  record: AuthSessionRecord;
  roleTokenId: RoleTokenId;
  canonicalRole: CanonicalAuditRole;
  departmentId: string | null;
  scope: string;
  summary: {
    idleLimitSeconds: number;
    expiresAt: string | null;
    roleTokenId: RoleTokenId;
    tokenId: string;
  };
}

export interface SessionStatusSnapshot {
  ok: boolean;
  idleLimitSeconds: number;
  remainingSeconds: number;
  expiresAt: string | null;
  roleTokenId: RoleTokenId;
  tokenId: string | null;
}

export interface IssueSessionOptions {
  clientIp?: string | null;
  expiresInSeconds?: number;
  nowMs?: number;
  tokenId?: string;
}

export interface AuthenticateOptions {
  fromHeader?: boolean;
  touchActivity?: boolean;
  allowMaintenance?: boolean;
  nowMs?: number;
}

export interface RevokeSessionOptions {
  nowMs?: number;
}

export interface SessionStoreOptions {
  adapter?: SessionPersistenceAdapter;
  getRunner?: () => QueryRunner | null;
  getDb?: () => Database;
  now?: () => number;
  maxIdleEntries?: number;
  maxMemoryRecords?: number;
}

interface TokenQueueEntry {
  userId: string;
  tail: Promise<void>;
}

const idleMinutes = (role: SessionRole) =>
  academySettings().access.idleMinutes?.[role] ?? IDLE_MINUTES[role];

export function idleLimitMs(role: SessionRole): number {
  return idleMinutes(role) * 60_000;
}

function sessionKey(ref: Pick<SessionTokenRef, 'id' | 'tokenId' | 'iat'>): string {
  return ref.tokenId || `${ref.id}:${ref.iat ?? 0}`;
}

export function createSessionStore(options: SessionStoreOptions = {}) {
  const getDb = options.getDb ?? getDatabase;
  const getRunner = options.getRunner ?? getQueryRunner;
  const clock = options.now ?? (() => Date.now());
  const maxIdleEntries = options.maxIdleEntries ?? DEFAULT_MAX_SESSIONS;

  const memoryAdapter = createMemorySessionAdapter(options.maxMemoryRecords ?? DEFAULT_MAX_SESSIONS);
  let cachedRunner: QueryRunner | null = null;
  let cachedPgAdapter: SessionPersistenceAdapter | null = null;

  const idleSessions = new Map<string, { userId: string; lastActive: number }>();
  const tokenQueues = new Map<string, TokenQueueEntry>();
  const revokedInFlight = new Set<string>();

  function resolveAdapter(): SessionPersistenceAdapter {
    if (options.adapter) return options.adapter;
    const runner = getRunner();
    if (!runner) return memoryAdapter;
    if (runner !== cachedRunner || !cachedPgAdapter) {
      cachedRunner = runner;
      cachedPgAdapter = createPostgresSessionAdapter(runner);
    }
    return cachedPgAdapter;
  }

  function enqueue<T>(tokenId: string, userId: string, task: () => Promise<T>): Promise<T> {
    const previous = tokenQueues.get(tokenId)?.tail ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(task);
    const tail = result.then(() => undefined, () => undefined);
    const entry: TokenQueueEntry = { userId, tail };
    tokenQueues.set(tokenId, entry);
    void tail.finally(() => {
      if (tokenQueues.get(tokenId)?.tail === tail) tokenQueues.delete(tokenId);
    });
    return result;
  }

  async function waitInFlight(tokenId: string): Promise<void> {
    const pending = tokenQueues.get(tokenId)?.tail;
    if (pending) await pending;
  }

  function pruneIdle(nowMs: number): void {
    if (idleSessions.size < maxIdleEntries) return;
    const longest = Math.max(...(['admin', 'inspector', 'teacher'] as const).map(idleMinutes)) * 60_000;
    for (const [key, entry] of idleSessions) {
      if (nowMs - entry.lastActive > longest) idleSessions.delete(key);
    }
  }

  function recordIdleStart(ref: Pick<SessionTokenRef, 'id' | 'tokenId' | 'iat'>, nowMs: number): void {
    pruneIdle(nowMs);
    idleSessions.set(sessionKey(ref), { userId: ref.id, lastActive: nowMs });
  }

  function checkIdle(
    ref: Pick<SessionTokenRef, 'id' | 'tokenId' | 'iat'>,
    role: SessionRole,
    nowMs: number
  ): { ok: true; idleRemainingMs: number } | { ok: false } {
    const key = sessionKey(ref);
    let entry = idleSessions.get(key);
    if (!entry) {
      pruneIdle(nowMs);
      entry = { userId: ref.id, lastActive: Math.min(nowMs, (ref.iat ?? 0) * 1000) };
      idleSessions.set(key, entry);
    }
    const limit = idleLimitMs(role);
    const idle = nowMs - entry.lastActive;
    if (idle > limit) {
      idleSessions.delete(key);
      return { ok: false };
    }
    return { ok: true, idleRemainingMs: limit - idle };
  }

  async function issue(
    teacher: Record<string, unknown>,
    issueOptions: IssueSessionOptions = {}
  ): Promise<IssuedSession> {
    const db = getDb();
    const nowMs = issueOptions.nowMs ?? clock();
    const nowIso = new Date(nowMs).toISOString();
    const roleTokenId = resolveRoleTokenId(db, teacher) || 'RT_TEACHER';
    const canonicalRole = resolveCanonicalRole(db, teacher) || 'teacher';
    const { departmentId, scope } = resolveDepartmentScope(db, teacher);
    const authVersion = Number(teacher.authVersion || 1);

    const issued = issueSessionToken(
      {
        id: String(teacher.id),
        username: String(teacher.username),
        roleTokenId,
        departmentId,
        scope,
        authVersion,
        tokenId: issueOptions.tokenId,
      },
      {
        expiresInSeconds: issueOptions.expiresInSeconds,
        nowMs,
      }
    );

    const { token, tokenHash, claims } = issued;
    const record: AuthSessionRecord = {
      tokenId: claims.tokenId,
      tokenHash,
      userId: claims.id,
      roleTokenId,
      authVersion: claims.authVersion,
      algorithmVersion: claims.algorithmVersion || 'v1',
      issuedAt: new Date(claims.iat * 1000).toISOString(),
      lastActiveAt: nowIso,
      expiresAt: new Date(claims.exp * 1000).toISOString(),
      revokedAt: null,
      revokedReason: null,
      clientIp: issueOptions.clientIp ?? null,
    };

    await enqueue(claims.tokenId, claims.id, () => resolveAdapter().save(record));
    recordIdleStart({ id: claims.id, tokenId: claims.tokenId, iat: claims.iat }, nowMs);

    return {
      token,
      tokenHash,
      claims,
      record,
      roleTokenId,
      canonicalRole,
      departmentId,
      scope,
      summary: {
        idleLimitSeconds: Math.round(idleLimitMs(getUserRole(teacher)) / 1000),
        expiresAt: new Date(claims.exp * 1000).toISOString(),
        roleTokenId,
        tokenId: claims.tokenId,
      },
    };
  }

  async function touch(ref: SessionTokenRef, touchOptions: { nowMs?: number } = {}): Promise<void> {
    const nowMs = touchOptions.nowMs ?? clock();
    const key = sessionKey(ref);
    const existing = idleSessions.get(key);
    if (existing) existing.lastActive = nowMs;
    const tokenId = String(ref.tokenId || '').trim();
    if (!tokenId) return;
    await enqueue(tokenId, ref.id, () => resolveAdapter().touch(tokenId, new Date(nowMs).toISOString()));
  }

  async function authenticate(
    tokenOrHeader: string | undefined,
    authOptions: AuthenticateOptions = {}
  ): Promise<AuthenticateResult> {
    const rawToken = authOptions.fromHeader
      ? extractBearerToken(tokenOrHeader)
      : (typeof tokenOrHeader === 'string' && tokenOrHeader.trim() ? tokenOrHeader.trim() : null);

    if (!rawToken) return { ok: false, reason: 'missing' };

    const nowMs = authOptions.nowMs ?? clock();
    const decoded = verifySessionToken(rawToken, { nowMs });
    if (!decoded) return { ok: false, reason: 'invalid' };

    const db = getDb();
    const teacher = db.teachers?.[decoded.id];
    const currentAuthVersion = Number(teacher?.authVersion || 1);
    const tokenAuthVersion = Number(decoded.authVersion || 1);
    const tokenId = String(decoded.tokenId || '').trim();

    if (!teacher || currentAuthVersion !== tokenAuthVersion) return { ok: false, reason: 'invalid' };
    if (teacher.isActive === false) return { ok: false, reason: 'invalid' };
    if (!tokenId || revokedInFlight.has(tokenId)) return { ok: false, reason: 'invalid' };

    // Exact Role Token ID match: rejects demoted/promoted tokens (e.g. RT_SYSADMIN -> RT_ADMIN, RT_SENIOR_TEACHER -> RT_TEACHER).
    if (!matchesLiveRoleTokenId(db, teacher, decoded.roleTokenId)) {
      return { ok: false, reason: 'invalid' };
    }

    await waitInFlight(tokenId);
    if (revokedInFlight.has(tokenId)) return { ok: false, reason: 'invalid' };
    const persisted = await resolveAdapter().find(tokenId);
    // Fail closed: unknown/unpersisted tokenIds are never accepted.
    if (!persisted) return { ok: false, reason: 'invalid' };

    const expired = Number.isFinite(Date.parse(persisted.expiresAt)) && Date.parse(persisted.expiresAt) <= nowMs;
    if (
      persisted.revokedAt !== null ||
      persisted.userId !== decoded.id ||
      persisted.roleTokenId !== decoded.roleTokenId ||
      expired ||
      !timingSafeHashEquals(persisted.tokenHash, hashSessionToken(rawToken))
    ) {
      return { ok: false, reason: 'invalid' };
    }

    const idleRole = getUserRole(teacher);
    const idleState = checkIdle(decoded, idleRole, nowMs);
    if (!idleState.ok) return { ok: false, reason: 'idle' };

    if (!authOptions.allowMaintenance) {
      const blocked = maintenanceNoticeFor(db, teacher, academySettings().notice);
      if (blocked) return { ok: false, reason: 'maintenance', message: blocked };
    }

    if (authOptions.touchActivity) {
      await touch(decoded, { nowMs }).catch((error: unknown) => {
        console.error('[session-store] touch error:', error instanceof Error ? error.message : String(error));
      });
    }

    const liveScope = resolveDepartmentScope(db, teacher);
    return {
      ok: true,
      session: {
        id: decoded.id,
        username: decoded.username,
        roleTokenId: decoded.roleTokenId,
        departmentId: liveScope.departmentId,
        scope: liveScope.scope,
        authVersion: decoded.authVersion,
        tokenId: decoded.tokenId,
        iat: decoded.iat,
        exp: decoded.exp,
      },
    };
  }

  function status(ref: SessionTokenRef, statusOptions: { nowMs?: number } = {}): SessionStatusSnapshot {
    const nowMs = statusOptions.nowMs ?? clock();
    const db = getDb();
    const teacher = db.teachers?.[ref.id];
    const role = getUserRole(teacher);
    const idleState = checkIdle(ref, role, nowMs);
    const idleRemaining = idleState.ok ? Math.round(idleState.idleRemainingMs / 1000) : 0;
    const absoluteRemaining = ref.exp ? Math.max(0, Math.round(ref.exp - nowMs / 1000)) : null;
    const roleTokenId = resolveRoleTokenId(db, teacher) || 'RT_TEACHER';

    return {
      ok: idleState.ok && (absoluteRemaining === null || absoluteRemaining > 0),
      idleLimitSeconds: Math.round(idleLimitMs(role) / 1000),
      remainingSeconds: absoluteRemaining === null ? idleRemaining : Math.min(idleRemaining, absoluteRemaining),
      expiresAt: ref.exp ? new Date(ref.exp * 1000).toISOString() : null,
      roleTokenId,
      tokenId: ref.tokenId || null,
    };
  }

  async function revoke(
    ref: SessionTokenRef,
    reason = 'session_ended',
    revokeOptions: RevokeSessionOptions = {}
  ): Promise<void> {
    const nowMs = revokeOptions.nowMs ?? clock();
    idleSessions.delete(sessionKey(ref));

    const tokenId = String(ref.tokenId || '').trim();
    if (!tokenId) return;

    revokedInFlight.add(tokenId);
    try {
      const nowIso = new Date(nowMs).toISOString();
      await enqueue(tokenId, ref.id, () => resolveAdapter().revoke(tokenId, reason, nowIso));
    } finally {
      revokedInFlight.delete(tokenId);
    }
  }

  async function revokeUser(
    userId: string,
    reason = 'account_sessions_ended',
    revokeOptions: { nowMs?: number } = {}
  ): Promise<void> {
    if (!userId) return;
    const nowMs = revokeOptions.nowMs ?? clock();
    for (const [key, entry] of idleSessions) {
      if (entry.userId === userId) idleSessions.delete(key);
    }
    const pendingForUser: Promise<void>[] = [];
    for (const entry of tokenQueues.values()) {
      if (entry.userId === userId) pendingForUser.push(entry.tail);
    }
    if (pendingForUser.length > 0) {
      await Promise.all(pendingForUser);
    }
    await resolveAdapter().revokeUser(userId, reason, new Date(nowMs).toISOString());
  }

  async function rotate(
    currentRef: SessionTokenRef,
    teacher: Record<string, unknown>,
    rotateOptions: IssueSessionOptions = {}
  ): Promise<IssuedSession> {
    const nowMs = rotateOptions.nowMs ?? clock();
    // Issue the replacement session first so a persistence failure never strands the user.
    const next = await issue(teacher, { ...rotateOptions, nowMs });
    await revoke(currentRef, 'rotated', { nowMs });
    return next;
  }

  function activeUsers(
    roleOf: (userId: string) => SessionRole | null,
    nowMs = clock()
  ): Map<string, number> {
    const latest = new Map<string, number>();
    for (const entry of idleSessions.values()) {
      const role = roleOf(entry.userId);
      if (!role || nowMs - entry.lastActive > idleLimitMs(role)) continue;
      latest.set(entry.userId, Math.max(latest.get(entry.userId) || 0, entry.lastActive));
    }
    return latest;
  }

  async function findRecord(tokenId: string): Promise<AuthSessionRecord | null> {
    if (!tokenId) return null;
    await waitInFlight(tokenId);
    return resolveAdapter().find(tokenId);
  }

  function inspect(token: string): VerifiedSessionToken | null {
    return inspectSessionToken(token);
  }

  function clearIdleCache(): void {
    idleSessions.clear();
  }

  function reset(): void {
    idleSessions.clear();
    tokenQueues.clear();
    revokedInFlight.clear();
    memoryAdapter.reset?.();
    options.adapter?.reset?.();
  }

  return {
    issue,
    authenticate,
    status,
    touch,
    rotate,
    revoke,
    revokeUser,
    activeUsers,
    idleLimitMs,
    findRecord,
    inspect,
    clearIdleCache,
    reset,
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;

export const sessionStore = createSessionStore();
