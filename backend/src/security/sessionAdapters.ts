// Persistence adapters for the Session Store (PostgreSQL `auth_sessions` and bounded in-memory map).
import type { QueryRunner } from '../database/init.js';
import { isRoleTokenId, type RoleTokenId } from './roleTokens.js';

export interface AuthSessionRecord {
  tokenId: string;
  tokenHash: string;
  userId: string;
  roleTokenId: RoleTokenId;
  authVersion: number;
  algorithmVersion: string;
  issuedAt: string;
  lastActiveAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  clientIp: string | null;
}

export interface SessionPersistenceAdapter {
  save(record: AuthSessionRecord): Promise<void>;
  find(tokenId: string): Promise<AuthSessionRecord | null>;
  touch(tokenId: string, atIso: string): Promise<void>;
  revoke(tokenId: string, reason: string, atIso: string): Promise<void>;
  revokeUser(userId: string, reason: string, atIso: string): Promise<void>;
  prune?(nowMs: number, maxEntries?: number): void;
  reset?(): void;
}

export const DEFAULT_MAX_SESSIONS = 20_000;

function toIsoString(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value ?? '');
}

function mapSessionRow(row: Record<string, unknown>): AuthSessionRecord {
  return {
    tokenId: String(row.tokenId ?? ''),
    tokenHash: String(row.tokenHash ?? ''),
    userId: String(row.userId ?? ''),
    roleTokenId: isRoleTokenId(row.roleTokenId) ? row.roleTokenId : 'RT_TEACHER',
    authVersion: Number(row.authVersion ?? 1),
    algorithmVersion: String(row.algorithmVersion ?? 'v1'),
    issuedAt: toIsoString(row.issuedAt),
    lastActiveAt: toIsoString(row.lastActiveAt),
    expiresAt: toIsoString(row.expiresAt),
    revokedAt: row.revokedAt ? toIsoString(row.revokedAt) : null,
    revokedReason: row.revokedReason ? String(row.revokedReason) : null,
    clientIp: row.clientIp ? String(row.clientIp) : null,
  };
}

export function createMemorySessionAdapter(maxEntries = DEFAULT_MAX_SESSIONS): SessionPersistenceAdapter {
  const records = new Map<string, AuthSessionRecord>();

  const prune = (nowMs = Date.now(), limit = maxEntries): void => {
    if (records.size < limit) return;
    for (const [id, session] of records) {
      if (session.revokedAt || Date.parse(session.expiresAt) <= nowMs) {
        records.delete(id);
      }
    }
  };

  return {
    async save(record) {
      prune(Date.now());
      records.set(record.tokenId, { ...record });
    },
    async find(tokenId) {
      if (!tokenId) return null;
      const found = records.get(tokenId);
      return found ? { ...found } : null;
    },
    async touch(tokenId, atIso) {
      if (!tokenId) return;
      const existing = records.get(tokenId);
      if (existing && !existing.revokedAt) existing.lastActiveAt = atIso;
    },
    async revoke(tokenId, reason, atIso) {
      if (!tokenId) return;
      const existing = records.get(tokenId);
      if (existing && !existing.revokedAt) {
        existing.revokedAt = atIso;
        existing.revokedReason = reason;
      }
    },
    async revokeUser(userId, reason, atIso) {
      if (!userId) return;
      for (const session of records.values()) {
        if (session.userId === userId && !session.revokedAt) {
          session.revokedAt = atIso;
          session.revokedReason = reason;
        }
      }
    },
    prune,
    reset() {
      records.clear();
    },
  };
}

export function createPostgresSessionAdapter(runner: QueryRunner): SessionPersistenceAdapter {
  return {
    async save(record) {
      await runner.query(
        `INSERT INTO auth_sessions (
          token_id, token_hash, user_id, role_token_id, auth_version, algorithm_version,
          issued_at, last_active_at, expires_at, revoked_at, revoked_reason, client_ip
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        ON CONFLICT (token_id) DO UPDATE SET
          token_hash = EXCLUDED.token_hash,
          role_token_id = EXCLUDED.role_token_id,
          auth_version = EXCLUDED.auth_version,
          last_active_at = EXCLUDED.last_active_at,
          expires_at = EXCLUDED.expires_at,
          revoked_at = COALESCE(auth_sessions.revoked_at, EXCLUDED.revoked_at),
          revoked_reason = COALESCE(auth_sessions.revoked_reason, EXCLUDED.revoked_reason)`,
        [
          record.tokenId,
          record.tokenHash,
          record.userId,
          record.roleTokenId,
          record.authVersion,
          record.algorithmVersion,
          record.issuedAt,
          record.lastActiveAt,
          record.expiresAt,
          record.revokedAt,
          record.revokedReason,
          record.clientIp,
        ]
      );
    },
    async find(tokenId) {
      if (!tokenId) return null;
      const result = await runner.query(
        `SELECT
          token_id AS "tokenId",
          token_hash AS "tokenHash",
          user_id AS "userId",
          role_token_id AS "roleTokenId",
          auth_version AS "authVersion",
          algorithm_version AS "algorithmVersion",
          issued_at AS "issuedAt",
          last_active_at AS "lastActiveAt",
          expires_at AS "expiresAt",
          revoked_at AS "revokedAt",
          revoked_reason AS "revokedReason",
          client_ip AS "clientIp"
        FROM auth_sessions WHERE token_id = $1`,
        [tokenId]
      );
      return result.rows[0] ? mapSessionRow(result.rows[0]) : null;
    },
    async touch(tokenId, atIso) {
      if (!tokenId) return;
      await runner.query(
        `UPDATE auth_sessions SET last_active_at = $2 WHERE token_id = $1 AND revoked_at IS NULL`,
        [tokenId, atIso]
      );
    },
    async revoke(tokenId, reason, atIso) {
      if (!tokenId) return;
      await runner.query(
        `UPDATE auth_sessions SET revoked_at = $2, revoked_reason = $3 WHERE token_id = $1 AND revoked_at IS NULL`,
        [tokenId, atIso, reason]
      );
    },
    async revokeUser(userId, reason, atIso) {
      if (!userId) return;
      await runner.query(
        `UPDATE auth_sessions SET revoked_at = $2, revoked_reason = $3 WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId, atIso, reason]
      );
    },
  };
}
