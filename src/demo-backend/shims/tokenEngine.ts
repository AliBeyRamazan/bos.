// Browser stand-in for backend/src/security/tokenEngine.ts (keeps server-side token crypto out of client bundles).
import type { RoleTokenId } from '../../../backend/src/security/roleTokens';

export interface SessionTokenInput {
  id: string;
  username: string;
  roleTokenId: RoleTokenId;
  departmentId?: string | null;
  scope?: string;
  authVersion?: number;
  tokenId?: string;
}

export interface VerifiedSessionToken {
  id: string;
  username: string;
  roleTokenId: RoleTokenId;
  departmentId: string | null;
  scope: string;
  authVersion: number;
  tokenId: string;
  algorithmVersion: string;
  iat: number;
  exp: number;
}

const DEMO_PREFIX = 'demo-ejt.v1.';
const DEMO_TTL_SECONDS = 8 * 3600;

function encode(value: unknown): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(value))));
}

function decode(text: string): unknown {
  return JSON.parse(decodeURIComponent(escape(atob(text))));
}

export function hashSessionToken(token: string): string {
  return `demo-hash:${token.slice(0, 64)}`;
}

export function timingSafeHashEquals(left: string, right: string): boolean {
  return left.length > 0 && left === right;
}

export function issueSessionToken(input: SessionTokenInput, options: { expiresInSeconds?: number; nowMs?: number } = {}) {
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const ttlSec = options.expiresInSeconds ?? DEMO_TTL_SECONDS;
  const claims: VerifiedSessionToken = {
    id: input.id,
    username: input.username,
    roleTokenId: input.roleTokenId,
    departmentId: input.departmentId ?? null,
    scope: input.scope || 'lessons:own',
    authVersion: input.authVersion || 1,
    tokenId: input.tokenId || globalThis.crypto.randomUUID(),
    algorithmVersion: 'demo-v1',
    iat: nowSec,
    exp: nowSec + ttlSec,
  };
  const token = `${DEMO_PREFIX}${encode(claims)}`;
  return { token, tokenHash: hashSessionToken(token), claims };
}

export function verifySessionToken(token: string, options: { nowMs?: number } = {}): VerifiedSessionToken | null {
  if (!token.startsWith(DEMO_PREFIX)) return null;
  try {
    const claims = decode(token.slice(DEMO_PREFIX.length)) as VerifiedSessionToken;
    const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
    if (!claims?.id || !claims.tokenId || claims.exp <= nowSec) return null;
    return claims;
  } catch {
    return null;
  }
}

export function inspectSessionToken(token: string): VerifiedSessionToken | null {
  if (!token.startsWith(DEMO_PREFIX)) return null;
  try {
    return decode(token.slice(DEMO_PREFIX.length)) as VerifiedSessionToken;
  } catch {
    return null;
  }
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const value = authHeader.substring(7).trim();
  return value || null;
}
