// Password hashes (bcrypt, cost 10) made and checked off the server's main thread. One check costs
// about a tenth of a second of processor time; at 8:55, when the whole academy signs in, a hundred of
// them on the one thread that answers every request froze the site for half a minute. A few worker
// threads do them in parallel instead, and the main thread goes on answering. The demo (in the
// browser) has its own shim with bcryptjs on the page's thread.
import os from 'node:os';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

// The worker loads bcryptjs from its file: `require` gives the path in an ES module.
const require = createRequire(import.meta.url);

export const PASSWORD_COST = 10;

type Job = { kind: 'hash' | 'compare'; password: string; other: string | number };
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
type Slot = { worker: Worker; jobs: Set<number> };

const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
const bcrypt = require(process.env.__BCRYPT_PATH);
parentPort.on('message', ({ id, kind, password, other }) => {
  try {
    const result = kind === 'hash' ? bcrypt.hashSync(password, other) : bcrypt.compareSync(password, other);
    parentPort.postMessage({ id, result });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error && error.message || error) });
  }
});
`;

const size = Math.max(1, Math.min(4, (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length) - 1));
let workers: Slot[] | null = null;
let unavailable = false;
let nextId = 1;
const pending = new Map<number, Pending>();

function disablePool() {
  unavailable = true;
  const pool = workers || [];
  workers = null;
  for (const slot of pool) {
    for (const id of slot.jobs) {
      pending.get(id)?.reject(new Error('Password hashing worker is unavailable'));
      pending.delete(id);
    }
    slot.jobs.clear();
    slot.worker.unref();
    void slot.worker.terminate().catch(() => undefined);
  }
}

function start() {
  if (workers || unavailable) return workers;
  try {
    const bcryptPath = require.resolve('bcryptjs');
    workers = [];
    for (let index = 0; index < size; index++) {
      const worker = new Worker(WORKER_SOURCE, { eval: true, env: { ...process.env, __BCRYPT_PATH: bcryptPath } });
      const slot: Slot = { worker, jobs: new Set() };
      workers.push(slot);
      worker.on('message', ({ id, result, error }) => {
        if (!slot.jobs.delete(id)) return;
        if (slot.jobs.size === 0) worker.unref();
        const job = pending.get(id);
        pending.delete(id);
        if (!job) return;
        if (error) job.reject(new Error(error));
        else job.resolve(result);
      });
      // A failed worker cannot answer its queued jobs. Reject them before switching future jobs
      // to bcrypt's asynchronous fallback; an unexpected clean exit is a failure as well.
      worker.on('error', () => { if (workers?.includes(slot)) disablePool(); });
      worker.on('exit', () => { if (workers?.includes(slot)) disablePool(); });
      // The workers never keep the process alive at shutdown.
      worker.unref();
    }
  } catch {
    disablePool();
  }
  return workers;
}

function run<T>(job: Job): Promise<T> {
  const pool = start();
  if (!pool) {
    return (job.kind === 'hash' ? bcrypt.hash(job.password, job.other as number) : bcrypt.compare(job.password, job.other as string)) as Promise<T>;
  }
  const slot = pool.reduce((least, item) => (item.jobs.size < least.jobs.size ? item : least), pool[0]);
  const id = nextId++;
  // A pending hash must complete even in a one-shot CLI with no open sockets. Idle workers
  // remain unreferenced, so they still allow a clean shutdown after the last result.
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    slot.jobs.add(id);
    try {
      slot.worker.ref();
      slot.worker.postMessage({ id, ...job });
    } catch {
      disablePool();
    }
  });
}

export const hashPassword = (password: string, cost = PASSWORD_COST) => run<string>({ kind: 'hash', password, other: cost });
export const checkPassword = (password: string, hash: string) => run<boolean>({ kind: 'compare', password, other: hash });
