import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Source and compiled config directories are both three levels below the project root.
// Existing process variables win; the old backend/.env remains a fallback for deployments.
dotenv.config({ path: path.join(__dirname, '../../../.env') });
dotenv.config({ path: path.join(__dirname, '../../.env') });

function requireEnv(name: string): string {
	const value = process.env[name];
	if (!value) {
		throw new Error(`Missing required env: ${name}`);
	}
	return value;
}

export const PORT = process.env.PORT || 5000;
// Bind to loopback by default: clients are expected to come through the reverse proxy.
export const HOST = process.env.HOST || '127.0.0.1';
// Express `trust proxy` setting. 'loopback' trusts X-Forwarded-For only from a proxy on this
// machine (the Apache setup in deploy/windows); use a hop count or CIDR for a remote proxy.
export const TRUST_PROXY: string | number | boolean = parseTrustProxy(process.env.TRUST_PROXY);
export const API_RATE_LIMIT_MAX = Number(process.env.API_RATE_LIMIT_MAX || '600');
// Extra browser origins allowed to call the API from another origin (comma separated). The page
// served by the same host as the API never needs to be listed.
export const CORS_ORIGINS = String(process.env.CORS_ORIGINS || '')
	.split(',')
	.map((origin) => origin.trim().replace(/\/+$/, ''))
	.filter(Boolean);

function parseTrustProxy(raw: string | undefined): string | number | boolean {
	const value = String(raw ?? '').trim();
	if (!value) return 'loopback';
	if (value === 'false') return false;
	if (value === 'true') return true;
	if (/^\d+$/.test(value)) return Number(value);
	return value;
}
// Anyone who knows the signing key can mint an admin token, so a short or sample key stops startup.
const JWT_SECRET_PLACEHOLDERS = new Set(['replace-with-at-least-32-random-bytes', 'replace-with-a-long-random-secret', 'changeme', 'secret']);
export function assertStrongJwtSecret(value: string) {
	if (JWT_SECRET_PLACEHOLDERS.has(value.trim().toLowerCase())) {
		throw new Error('JWT_SECRET is still the sample value from .env.example. Generate one: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
	}
	if (Buffer.byteLength(value, 'utf8') < 32) {
		throw new Error('JWT_SECRET must be at least 32 bytes long');
	}
	return value;
}
export const JWT_SECRET = assertStrongJwtSecret(requireEnv('JWT_SECRET'));
// Optional server-only pepper and key version for our proprietary session token engine (security/tokenEngine.ts).
export const TOKEN_PEPPER = String(process.env.TOKEN_PEPPER || '');
export const TOKEN_KEY_VERSION = /^[A-Za-z0-9_-]{1,16}$/.test(String(process.env.TOKEN_KEY_VERSION || '').trim())
	? String(process.env.TOKEN_KEY_VERSION).trim()
	: 'v1';
// A working day: a forgotten session on a shared academy computer does not stay usable for a week.
// The longest a session lives, whatever the activity.
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';

// How long a signed-in user may do nothing, by role (minutes).
function minutes(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
export const IDLE_MINUTES = {
  admin: minutes('SESSION_IDLE_MINUTES_ADMIN', 30),
  inspector: minutes('SESSION_IDLE_MINUTES_INSPECTOR', 30),
  teacher: minutes('SESSION_IDLE_MINUTES_TEACHER', 60),
};
export const BACKEND_INSTANCE_COUNT = Number(process.env.BACKEND_INSTANCE_COUNT || '1');
export const APP_STATE_MULTI_INSTANCE_ACK = process.env.APP_STATE_MULTI_INSTANCE_ACK === 'true';

export const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash';

// PostgreSQL: a connection URL (postgres://user:password@host:5432/database), or the standard PGHOST,
// PGPORT, PGDATABASE, PGUSER and PGPASSWORD variables, which the driver reads itself.
export const DATABASE_URL = process.env.DATABASE_URL || '';

export type DatabaseSslMode = 'auto' | 'require' | 'no-verify' | 'disable';
const rawSsl = String(process.env.DATABASE_SSL || 'auto').trim().toLowerCase();
export const DATABASE_SSL: DatabaseSslMode =
  rawSsl === 'require' || rawSsl === 'no-verify' || rawSsl === 'disable' ? rawSsl : 'auto';

export interface StartupEnvCheckInput {
  jwtSecret?: string;
  port?: string | number;
  backendInstanceCount?: number;
  databaseUrl?: string;
  pgHost?: string;
  pgDatabase?: string;
  pgUser?: string;
}

// Fails fast on missing or invalid startup configuration.
export function validateStartupEnvironment(input: StartupEnvCheckInput = {}): { ok: true; port: number } {
  const jwtSecret = input.jwtSecret ?? JWT_SECRET;
  assertStrongJwtSecret(jwtSecret);

  const port = Number(input.port ?? PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT configuration: ${String(input.port ?? PORT)}. Expected an integer between 0 and 65535.`);
  }

  const instanceCount = Number(input.backendInstanceCount ?? BACKEND_INSTANCE_COUNT);
  if (instanceCount !== 1) {
    throw new Error(
      'The journal requires exactly one backend per database. APP_STATE_MULTI_INSTANCE_ACK cannot bypass the database lock.'
    );
  }

  const databaseUrl = String(input.databaseUrl ?? DATABASE_URL).trim();
  const pgHost = String(input.pgHost ?? process.env.PGHOST ?? '').trim();
  const pgDatabase = String(input.pgDatabase ?? process.env.PGDATABASE ?? '').trim();
  const pgUser = String(input.pgUser ?? process.env.PGUSER ?? '').trim();
  if (!databaseUrl && !(pgHost && pgDatabase && pgUser)) {
    throw new Error('Missing PostgreSQL config. Set DATABASE_URL, or PGHOST, PGDATABASE, PGUSER and PGPASSWORD.');
  }

  return { ok: true, port };
}
