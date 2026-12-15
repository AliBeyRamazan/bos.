// The PostgreSQL connections: a pool for the storage, and one dedicated session
// for the application lock (instanceLock.ts). Settings come from DATABASE_URL or the standard
// PGHOST, PGPORT, PGDATABASE, PGUSER and PGPASSWORD variables.
import pg from 'pg';
import { Duplex } from 'node:stream';
import { DATABASE_SSL, DATABASE_URL, type DatabaseSslMode } from '../config/env.js';

// The calls the storage makes on a pooled connection; the tests' stand-ins have the same.
export type DbConnection = {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  release(error?: Error | boolean): void;
};

export type DatabaseTransportMode = 'postgres' | 'direct-tls' | 'websocket';

const CLOUD_PG_HOST = /\.(neon\.tech|supabase\.co|supabase\.com|aivencloud\.com|render\.com)(:|\/|$)/i;
const NEON_PG_HOST = /\.neon\.tech(:|\/|$)/i;
const TRANSIENT_DB_CODES = new Set(['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', '57P03']);

export function isCloudDatabaseUrl(databaseUrl: string = DATABASE_URL || process.env.PGHOST || ''): boolean {
  return CLOUD_PG_HOST.test(String(databaseUrl || ''));
}

export function isNeonDatabaseUrl(databaseUrl: string = DATABASE_URL || ''): boolean {
  return NEON_PG_HOST.test(String(databaseUrl || ''));
}

export function isTransientDatabaseError(error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code || '');
  if (TRANSIENT_DB_CODES.has(code)) return true;
  const message = error instanceof Error ? error.message : String(error || '');
  return /timeout expired|query read timeout|connection terminated|etimedout|econnreset|econnrefused|eai_again|websocket connection failed/i.test(message);
}

let transportMode: DatabaseTransportMode = 'postgres';

export function getDatabaseTransportMode(): DatabaseTransportMode {
  return transportMode;
}

export function setDatabaseTransportMode(mode: DatabaseTransportMode) {
  transportMode = mode;
}

export async function advanceDatabaseTransport(
  attempt: number,
  error: unknown,
  {
    cloudHost = isCloudDatabaseUrl(),
    neonHost = isNeonDatabaseUrl(),
    hasWebSocket = typeof globalThis.WebSocket === 'function',
  }: { cloudHost?: boolean; neonHost?: boolean; hasWebSocket?: boolean } = {}
): Promise<boolean> {
  const message = error instanceof Error ? error.message : String(error);
  if (cloudHost && /econnreset/i.test(message)) {
    if (transportMode === 'postgres') {
      transportMode = 'direct-tls';
      await closePool();
      console.warn(`[database] Connection attempt ${attempt} reset (ECONNRESET); retrying with direct TLS (sslnegotiation=direct)...`);
      return true;
    }
    if (transportMode === 'direct-tls' && neonHost && hasWebSocket) {
      transportMode = 'websocket';
      await closePool();
      console.warn(`[database] Connection attempt ${attempt} reset (ECONNRESET); retrying over WebSocket (wss:443)...`);
      return true;
    }
  }
  console.warn(`[database] Connection attempt ${attempt} failed (${message}); retrying...`);
  return false;
}

export async function runWithDatabaseRetry<T>(
  task: () => Promise<T>,
  {
    attempts = 3,
    delayMs = 2000,
    cloudHost = isCloudDatabaseUrl(),
    neonHost = isNeonDatabaseUrl(),
    hasWebSocket = typeof globalThis.WebSocket === 'function',
    onRetry = (attempt: number, error: unknown) => advanceDatabaseTransport(attempt, error, { cloudHost, neonHost, hasWebSocket }),
  }: {
    attempts?: number;
    delayMs?: number;
    cloudHost?: boolean;
    neonHost?: boolean;
    hasWebSocket?: boolean;
    onRetry?: (attempt: number, error: unknown) => boolean | void | Promise<boolean | void>;
  } = {}
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (attempt >= attempts || !isTransientDatabaseError(error)) throw error;
      const switched = await onRetry(attempt, error);
      if (!switched && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}

export function createWebSocketStream(
  url: string,
  WebSocketCtor: typeof WebSocket = globalThis.WebSocket
): Duplex {
  let socket: WebSocket | null = null;
  const stream = new Duplex({
    read() {},
    write(chunk, _encoding, callback) {
      if (socket && socket.readyState === WebSocketCtor.OPEN) {
        socket.send(chunk);
        callback();
        return;
      }
      callback(new Error('WebSocket is not open'));
    },
    final(callback) {
      socket?.close();
      callback();
    },
    destroy(error, callback) {
      socket?.close();
      callback(error);
    },
  }) as Duplex & {
    setNoDelay: () => Duplex;
    setKeepAlive: () => Duplex;
    ref: () => Duplex;
    unref: () => Duplex;
    connect: () => Duplex;
  };
  stream.setNoDelay = () => stream;
  stream.setKeepAlive = () => stream;
  stream.ref = () => stream;
  stream.unref = () => stream;
  stream.connect = () => {
    socket = new WebSocketCtor(url);
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('open', () => stream.emit('connect'));
    socket.addEventListener('message', (event) => {
      const data = event.data;
      stream.push(data instanceof ArrayBuffer ? Buffer.from(data) : Buffer.from(String(data)));
    });
    socket.addEventListener('close', () => {
      stream.push(null);
      stream.destroy();
    });
    socket.addEventListener('error', (event) => {
      const message = (event as { message?: string }).message || 'WebSocket connection failed';
      stream.destroy(new Error(message));
    });
    return stream;
  };
  return stream;
}

export function isTransactionPoolerUrl(databaseUrl: string): boolean {
  const value = String(databaseUrl || '').toLowerCase();
  return value.includes('-pooler.') || (value.includes('pooler.supabase.com') && value.includes(':6543'));
}

export function resolveDatabaseSslConfig(
  databaseUrl: string,
  mode: DatabaseSslMode = DATABASE_SSL
): pg.ClientConfig['ssl'] {
  if (mode === 'disable') return undefined;
  if (mode === 'require') return { rejectUnauthorized: true };
  if (mode === 'no-verify') return { rejectUnauthorized: false };
  const value = String(databaseUrl || '');
  if (/[?&]sslmode=(require|verify-ca|verify-full)/i.test(value) || CLOUD_PG_HOST.test(value)) {
    return { rejectUnauthorized: true };
  }
  return undefined;
}

export function buildPgClientConfig(databaseUrl: string = DATABASE_URL): pg.ClientConfig {
  if (!databaseUrl && !(process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER)) {
    throw new Error('Missing PostgreSQL config. Set DATABASE_URL, or PGHOST, PGDATABASE, PGUSER and PGPASSWORD.');
  }
  if (transportMode === 'websocket' && databaseUrl && isNeonDatabaseUrl(databaseUrl)) {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname;
    const user = decodeURIComponent(parsed.username);
    return {
      host,
      port: parsed.port ? Number(parsed.port) : 5432,
      user,
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, '') || user,
      ssl: false,
      application_name: 'elektron-jurnal',
      connectionTimeoutMillis: 30000,
      stream: () => createWebSocketStream(`wss://${host}/v2`),
    };
  }
  const ssl = resolveDatabaseSslConfig(databaseUrl, DATABASE_SSL);
  return {
    ...(databaseUrl ? { connectionString: databaseUrl } : {}),
    ...(ssl ? { ssl, ...(transportMode === 'direct-tls' ? { sslnegotiation: 'direct' as const } : {}) } : {}),
    application_name: 'elektron-jurnal',
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    // Cloud PostgreSQL endpoints (e.g. Neon auto-suspend) can take >10s on cold start.
    connectionTimeoutMillis: isCloudDatabaseUrl(databaseUrl || process.env.PGHOST || '') ? 30000 : 10000,
  };
}

let pool: pg.Pool | null = null;

export function initPool() {
  if (!pool) {
    pool = new pg.Pool({ ...buildPgClientConfig(), max: 10, idleTimeoutMillis: 30000 });
    // A pooled connection the server drops while idle is replaced; unheard, the error would stop the process.
    pool.on('error', (error) => console.error('[database] idle connection lost:', error.message));
  }
  return pool;
}

export async function getConnection(): Promise<DbConnection> {
  return initPool().connect();
}

// A session outside the pool, which closes idle connections: the lock lives exactly as long as it.
// Its calls give up after `timeoutMs`, so a check on a dead network does not hang a write.
export async function openDedicatedSession(timeoutMs: number) {
  const client = new pg.Client({ ...buildPgClientConfig(), query_timeout: timeoutMs });
  await client.connect();
  return client;
}

export async function closePool() {
  const current = pool;
  pool = null;
  if (current) await current.end().catch(() => undefined);
}
