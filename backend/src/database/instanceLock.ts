import { isCloudDatabaseUrl, isTransactionPoolerUrl, openDedicatedSession } from './postgres.js';
import { DATABASE_URL } from '../config/env.js';

// The calls made on the lock's session; a pg.Client has them, and so do the tests' stand-ins.
export type LockSession = {
  query(text: string): Promise<{ rows: any[] }>;
  end(): Promise<void>;
  on?(event: 'error', listener: (error: Error) => void): unknown;
};

let lease: LockSession | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let onFailure: () => void = () => undefined;
let failureReported = false;
export function onInstanceLockLost(callback: () => void) { onFailure = callback; }

// Losing the lock means another process may now write: the owner is told once and stops.
function reportLockLost() {
  if (failureReported) return;
  failureReported = true;
  onFailure();
}

// A check on a dead network must not hang a write for minutes.
const LEASE_CALL_TIMEOUT_MS = isCloudDatabaseUrl() ? 15000 : 5000;

// The lock's key: one per database and schema, so two journals in two schemas do not block each other.
const LOCK_KEY = `hashtext('elektron-jurnal:' || current_database() || ':' || current_schema())`;

function dropLease() {
  const session = lease;
  lease = null;
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
  return session;
}

// A dedicated PostgreSQL session holds an advisory lock throughout the process lifetime. This
// detects a second backend on another machine even when its configured count says one; the lock
// ends with the session, so a crashed backend never leaves it behind.
export async function acquireInstanceLock(open: () => Promise<LockSession> = () => openDedicatedSession(LEASE_CALL_TIMEOUT_MS)) {
  if (lease) return;
  const session = await open();
  try {
    const result = await session.query(`SELECT pg_try_advisory_lock(${LOCK_KEY}) AS "locked"`);
    if (result.rows[0]?.locked !== true) {
      const poolerHint = isTransactionPoolerUrl(DATABASE_URL)
        ? ' Detected a transaction-pooled URL (-pooler / port 6543); switch DATABASE_URL to a direct or session connection string.'
        : '';
      throw new Error(`Another backend already holds the database application lock. Only one backend may run for this database.${poolerHint}`);
    }
    lease = session;
    failureReported = false;
    // The session's connection broke (the server restarted, the network went down): the lock is gone with it.
    session.on?.('error', () => {
      if (lease !== session) return;
      dropLease();
      void session.end().catch(() => undefined);
      reportLockLost();
    });
    let checking = false;
    heartbeat = setInterval(() => {
      if (checking) return;
      checking = true;
      void assertInstanceLock().catch(() => reportLockLost()).finally(() => { checking = false; });
    }, 10000);
    heartbeat.unref();
  } catch (error) {
    await session.end().catch(() => undefined);
    throw error;
  }
}

class LockGone extends Error {}
// A call that timed out is asked again before the lock counts as lost: the server's own thread may
// have been busy for longer than the timeout (the answer then waits in the socket while the timer
// fires first), and a busy moment must not stop the journal. A broken connection ends the session
// ('error' above); a lock really gone answers "not held".
const TIMEOUT_ATTEMPTS = 3;

export async function assertInstanceLock() {
  if (!lease) throw new Error('Database application lock is not held');
  const session = lease;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await session.query(
        `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted) AS "held"`
      );
      if (result.rows[0]?.held !== true) throw new LockGone('The database application lock is no longer held');
      return;
    } catch (error) {
      const timedOut = !(error instanceof LockGone) && /timeout/i.test(String((error as Error)?.message || ''));
      if (timedOut && attempt < TIMEOUT_ATTEMPTS && lease === session) continue;
      if (lease === session) dropLease();
      await session.end().catch(() => undefined);
      // A write found the lock gone: stop the process instead of failing every later write.
      reportLockLost();
      throw error;
    }
  }
}

export async function releaseInstanceLock() {
  const session = dropLease();
  if (session) {
    await session.query(`SELECT pg_advisory_unlock(${LOCK_KEY})`).catch(() => undefined);
    await session.end().catch(() => undefined);
  }
}
