// Strictly server-side proprietary session token engine.
// NEVER imported into frontend bundles (shimmed by vite.config.ts -> src/demo-backend/shims/tokenEngine.ts
// and verified absent from dist/ by scripts/check-production-bundle.mjs).
//
// Format: ejt.<algVersion>.<base64url(iv[12] | authTag[16] | ciphertext)>.<base64url(hmacSha256)>
// Encrypt-then-MAC using HKDF-SHA256 derived independent AES-256-GCM & HMAC-SHA256 subkeys.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'crypto';
import { JWT_EXPIRES_IN, JWT_SECRET, TOKEN_KEY_VERSION, TOKEN_PEPPER } from '../config/env.js';
import { academySettings } from '../services/academySettings.js';
import { isRoleTokenId, type RoleTokenId } from './roleTokens.js';

const TOKEN_PREFIX = 'ejt';
const ENGINE_DOMAIN = 'elektron-jurnal-session-engine';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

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

export interface IssuedSessionToken {
  token: string;
  tokenHash: string;
  claims: VerifiedSessionToken;
}

interface CompactClaims {
  tid: string;
  uid: string;
  usr: string;
  rtid: RoleTokenId;
  dept: string | null;
  scp: string;
  av: number;
  avn: string;
  iat: number;
  exp: number;
}

interface DerivedKeys {
  encKey: Buffer;
  macKey: Buffer;
}

const keyCache = new Map<string, DerivedKeys>();

function deriveKeys(algVersion: string, secret = JWT_SECRET, pepper = TOKEN_PEPPER): DerivedKeys {
  const fingerprint = createHash('sha256')
    .update(`${algVersion}\0${secret}\0${pepper}`, 'utf8')
    .digest('hex');
  const cacheKey = `${algVersion}:${fingerprint}`;
  const cached = keyCache.get(cacheKey);
  if (cached) return cached;

  const master = Buffer.from(`${secret}:${pepper}`, 'utf8');
  const salt = Buffer.from(`${ENGINE_DOMAIN}:${algVersion}`, 'utf8');
  const encKey = Buffer.from(hkdfSync('sha256', master, salt, Buffer.from(`ej-token-enc:${algVersion}`, 'utf8'), 32));
  const macKey = Buffer.from(hkdfSync('sha256', master, salt, Buffer.from(`ej-token-mac:${algVersion}`, 'utf8'), 32));
  const derived = { encKey, macKey };
  keyCache.set(cacheKey, derived);
  return derived;
}

export function parseExpirySeconds(raw: string | number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  const text = String(raw || '8h').trim().toLowerCase();
  const match = text.match(/^(\d+)\s*([smhd]?)$/);
  if (!match) return 8 * 3600;
  const amount = Number(match[1]);
  const unit = match[2] || 's';
  const multiplier = unit === 'd' ? 86400 : unit === 'h' ? 3600 : unit === 'm' ? 60 : 1;
  return Math.max(1, amount * multiplier);
}

function defaultExpirySeconds(): number {
  const academyHours = academySettings().access.sessionHours;
  return academyHours ? parseExpirySeconds(`${academyHours}h`) : parseExpirySeconds(JWT_EXPIRES_IN);
}

export function hashSessionToken(token: string, pepper = TOKEN_PEPPER): string {
  return createHash('sha256').update(`${ENGINE_DOMAIN}:hash:${pepper}:${token}`, 'utf8').digest('hex');
}

export function timingSafeHashEquals(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, 'utf8');
  const right = Buffer.from(rightHex, 'utf8');
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

export function issueSessionToken(
  input: SessionTokenInput,
  options: { expiresInSeconds?: number; nowMs?: number; algVersion?: string } = {}
): IssuedSessionToken {
  const algVersion = options.algVersion || TOKEN_KEY_VERSION;
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const ttlSec = options.expiresInSeconds !== undefined ? Math.floor(options.expiresInSeconds) : defaultExpirySeconds();
  const tokenId = String(input.tokenId || randomUUID()).trim();
  const authVersion = Number.isFinite(Number(input.authVersion)) && Number(input.authVersion) >= 1 ? Number(input.authVersion) : 1;

  const claims: VerifiedSessionToken = {
    id: String(input.id),
    username: String(input.username),
    roleTokenId: input.roleTokenId,
    departmentId: input.departmentId ?? null,
    scope: String(input.scope || 'lessons:own'),
    authVersion,
    tokenId,
    algorithmVersion: algVersion,
    iat: nowSec,
    exp: nowSec + ttlSec,
  };

  const compact: CompactClaims = {
    tid: claims.tokenId,
    uid: claims.id,
    usr: claims.username,
    rtid: claims.roleTokenId,
    dept: claims.departmentId,
    scp: claims.scope,
    av: claims.authVersion,
    avn: claims.algorithmVersion,
    iat: claims.iat,
    exp: claims.exp,
  };

  const { encKey, macKey } = deriveKeys(algVersion);
  const iv = randomBytes(IV_BYTES);
  const aad = Buffer.from(`${TOKEN_PREFIX}.${algVersion}`, 'utf8');
  const cipher = createCipheriv('aes-256-gcm', encKey, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(compact), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const envelope = Buffer.concat([iv, authTag, encrypted]).toString('base64url');
  const signingInput = `${TOKEN_PREFIX}.${algVersion}.${envelope}`;
  const mac = createHmac('sha256', macKey).update(signingInput, 'utf8').digest('base64url');
  const token = `${signingInput}.${mac}`;

  return { token, tokenHash: hashSessionToken(token), claims };
}

function decryptTokenEnvelope(token: string): VerifiedSessionToken | null {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [prefix, algVersion, envelopeB64, macB64] = parts;
  if (prefix !== TOKEN_PREFIX || algVersion !== TOKEN_KEY_VERSION || !envelopeB64 || !macB64) return null;

  try {
    const { encKey, macKey } = deriveKeys(algVersion);
    const signingInput = `${prefix}.${algVersion}.${envelopeB64}`;
    const expectedMac = createHmac('sha256', macKey).update(signingInput, 'utf8').digest();
    const providedMac = Buffer.from(macB64, 'base64url');
    if (providedMac.length !== expectedMac.length || !timingSafeEqual(providedMac, expectedMac)) return null;

    const raw = Buffer.from(envelopeB64, 'base64url');
    if (raw.length <= IV_BYTES + AUTH_TAG_BYTES) return null;
    const iv = raw.subarray(0, IV_BYTES);
    const authTag = raw.subarray(IV_BYTES, IV_BYTES + AUTH_TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES + AUTH_TAG_BYTES);

    const decipher = createDecipheriv('aes-256-gcm', encKey, iv);
    decipher.setAAD(Buffer.from(`${prefix}.${algVersion}`, 'utf8'));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext) as Partial<CompactClaims>;

    if (
      typeof parsed.tid !== 'string' ||
      !parsed.tid ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.usr !== 'string' ||
      !isRoleTokenId(parsed.rtid) ||
      typeof parsed.av !== 'number' ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number' ||
      parsed.avn !== algVersion
    ) {
      return null;
    }

    return {
      id: parsed.uid,
      username: parsed.usr,
      roleTokenId: parsed.rtid,
      departmentId: typeof parsed.dept === 'string' ? parsed.dept : null,
      scope: typeof parsed.scp === 'string' ? parsed.scp : 'lessons:own',
      authVersion: parsed.av,
      tokenId: parsed.tid,
      algorithmVersion: parsed.avn,
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function verifySessionToken(
  token: string,
  options: { nowMs?: number } = {}
): VerifiedSessionToken | null {
  const claims = decryptTokenEnvelope(token);
  if (!claims) return null;
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  return claims.exp > nowSec ? claims : null;
}

export function inspectSessionToken(token: string): VerifiedSessionToken | null {
  return decryptTokenEnvelope(token);
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const value = authHeader.substring(7).trim();
  return value || null;
}
