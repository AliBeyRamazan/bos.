import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { register } from 'node:module';
import { isMainThread } from 'node:worker_threads';
import pg from 'pg';
import readline from 'node:readline';
import bcrypt from 'bcryptjs';
import { createFakePostgres } from './fake-postgres.mjs';

register('./process-fixture-hooks.mjs', import.meta.url);
const scenario = process.env.PROCESS_SCENARIO;
const storage = scenario?.startsWith('init-cli') ? createFakePostgres() : null;
if (scenario === 'init-cli-failed') storage.failOn('CREATE TABLE');
if (storage) {
  const readFile = fs.promises.readFile;
  fs.promises.readFile = (name, ...args) => {
    if (String(name).endsWith('/data/journal.json')) {
      if (scenario === 'init-cli-legacy') return Promise.resolve(JSON.stringify({ students: [{ id: 1, name: 'Sınaq', surname: 'Kursant', course: 2, team: 1 }] }));
      return Promise.reject(Object.assign(new Error('No isolated legacy file'), { code: 'ENOENT' }));
    }
    return readFile(name, ...args);
  };
}
const marks = [];
const record = (mark) => {
  marks.push(mark);
  if (process.env.PROCESS_MARKS_FILE) fs.writeFileSync(process.env.PROCESS_MARKS_FILE, JSON.stringify(marks));
};

class Pool extends EventEmitter {
  constructor(config) { super(); record({ pool: config }); }
  async connect() {
    if (storage) return storage.connect();
    if (scenario === 'db-connect-failed') throw new Error('isolated connection failure');
    return {
      async query(sql) {
        if (scenario === 'db-query-failed') throw new Error('isolated query failure');
        if (sql.includes('information_schema.tables')) return { rows: scenario === 'db-empty' ? [] : [{ name: 'app_state' }, { name: 'journal_records' }, {}] };
        return { rows: [{ user: 'test-user', database: 'test-db', schema: 'public', version: '18-test', size: '1 MB' }] };
      },
      release() { record('released'); },
    };
  }
  async end() { record('pool-closed'); if (scenario === 'pool-close-failed') throw new Error('isolated pool close failure'); }
}
pg.Pool = Pool;
pg.Client = class {
  constructor(config) {
    record({ dedicated: config });
    if (storage) {
      this.session = storage.lockSession();
    }
  }
  async connect() {
    record('dedicated-connected');
    if (this.session) {
      const session = await this.session;
      this.query = (...args) => session.query(...args);
      this.end = () => session.end();
      this.on = (...args) => session.on(...args);
    }
  }
};

if (isMainThread) {
  const memory = await import('../../dist/database/memory.js');
  const duplicate = scenario === 'admin-duplicate';
  const state = { teachers: duplicate ? { existing: { id: 'existing', username: 'AZ99991', name: 'Əvvəlki', surname: 'Admin', isAdmin: true } } : {} };
  if (scenario?.startsWith('server') || scenario === 'lock-lost') state.teachers.admin = { id: 'admin', username: 'AZ99990', password: bcrypt.hashSync('Sınaq-Parol-2026', 4), name: 'Sınaq', surname: 'Admin', isAdmin: true, systemAdmin: true, authVersion: 1 };
  memory.loadDatabaseState(state, (value) => {
    if (process.env.PROCESS_STATE_FILE) fs.writeFileSync(process.env.PROCESS_STATE_FILE, JSON.stringify(value));
  });
  if (scenario === 'prompt') {
    Object.defineProperty(process.stdin, 'isTTY', { value: true });
    readline.createInterface = () => ({
      _writeToOutput() {}, close() { record('prompt-closed'); },
      question(question, done) {
        this._writeToOutput(question);
        this._writeToOutput('typed-characters-must-be-hidden');
        queueMicrotask(() => done('Sınaq-Parol-2026'));
      },
    });
  }
}
