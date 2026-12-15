// Backups of the journal's PostgreSQL database (see DEPLOYMENT.md, "Backups").
//
//   node scripts/database-backup.mjs backup
//     Nightly. A pg_dump of one consistent moment into BACKUP_DIR (and BACKUP_COPY_DIR), with a
//     manifest: the file's SHA-256 and, from the very same moment, the number of journal rows and
//     checksums of the snapshot and of every row. The archive is read back before it counts as done.
//     Older backups go: the last BACKUP_KEEP_DAYS days (14) and the first of each of the last
//     BACKUP_KEEP_MONTHS months (12) stay.
//   node scripts/database-backup.mjs verify [--file <dump>]
//     Weekly. The newest backup is restored into RESTORE_CHECK_DATABASE_URL (a database kept for
//     this check only), compared with its manifest row for row, and the journal's storage is started
//     on it, as it would be after a real loss.
//   node scripts/database-backup.mjs restore --file <dump> --into <database URL>
//     After a loss: into an empty database, then checked the same way. Point DATABASE_URL at it.
//
// Every run leaves its outcome in BACKUP_DIR/last-backup.json or last-restore-check.json, and exits
// with 1 on failure, so the scheduler shows it. Settings come from the environment or the project's
// .env, like the backend's.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

// A backup holds the password hashes and the cadets' data: its files are the owner's alone (also
// pg_dump's, which inherits this).
process.umask(0o077);

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.join(here, '..');
dotenv.config({ path: path.join(backendRoot, '../.env') });
dotenv.config({ path: path.join(backendRoot, '.env') });

// jurnal-2026-11-03_023000.dump: the Baku date and time of the backup.
const NAME = /^jurnal-(\d{4}-\d{2}-\d{2})_(\d{6})\.dump$/;
const command = process.argv[2];
const option = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const log = (...parts) => console.log(`[${new Date().toISOString()}]`, ...parts);

// The libpq variables for a database URL: the password goes through the environment, never the
// command line (where other users of the server could read it).
function connectionEnv(url) {
  if (!url) return {};
  const parsed = new URL(url);
  const env = {
    PGHOST: decodeURIComponent(parsed.hostname),
    PGPORT: parsed.port || '5432',
    PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGDATABASE: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
  };
  const sslmode = parsed.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  return env;
}
const databaseName = (url) => (url ? connectionEnv(url).PGDATABASE : process.env.PGDATABASE || '');
const clientConfig = (url) => (url ? { connectionString: url } : {});

function tool(name) {
  const bin = process.env.PG_BIN;
  return bin ? path.join(bin, process.platform === 'win32' ? `${name}.exe` : name) : name;
}

function run(name, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(tool(name), args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', (error) => reject(new Error(`${name} could not be started (${error.message}); install the PostgreSQL tools or set PG_BIN`)));
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${name} failed (${code}): ${err.trim().slice(-800)}`))));
  });
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    fs.createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

function bakuStamp(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}_${parts.hour}${parts.minute}${parts.second}`;
}

// What the database holds, read in the caller's transaction: rows per collection,
// and checksums of the snapshot and of every journal row (so a copy can be compared exactly).
async function census(client) {
  const rows = (await client.query(`SELECT collection, count(*)::int AS n FROM journal_records GROUP BY collection ORDER BY collection`)).rows;
  const state = (await client.query(`SELECT revision::text AS revision, md5(state_json) AS md5, length(state_json) AS length FROM app_state WHERE state_key = 'journal'`)).rows[0];
  const records = (await client.query(
    `SELECT md5(string_agg(md5(collection || '|' || record_id || '|' || record_json), '' ORDER BY collection, record_id)) AS md5 FROM journal_records`
  )).rows[0];
  if (!state) throw new Error('the database has no journal state (app_state is empty)');
  return {
    journalRows: Object.fromEntries(rows.map((row) => [row.collection, row.n])),
    stateRevision: state.revision,
    stateMd5: state.md5,
    stateLength: state.length,
    recordsMd5: records.md5 || '',
  };
}

function writeStatus(dir, name, status) {
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const partial = `${file}.${randomUUID()}.partial`;
  fs.writeFileSync(partial, `${JSON.stringify(status, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(partial, file);
}

function backupsIn(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => NAME.test(name)).sort();
}

// The last `days` days and the first backup of each of the last `months` months stay; the newest always.
function prune(dir, days, months) {
  const names = backupsIn(dir);
  if (names.length === 0) return [];
  const dayOf = (name) => name.match(NAME)[1];
  const keptDays = new Set([...new Set(names.map(dayOf))].slice(-days));
  const firstOfMonth = new Map();
  for (const name of names) {
    const month = dayOf(name).slice(0, 7);
    if (!firstOfMonth.has(month)) firstOfMonth.set(month, name);
  }
  const keptMonths = new Set([...firstOfMonth.values()].slice(-months));
  const removed = [];
  for (const name of names.slice(0, -1)) {
    if (keptDays.has(dayOf(name)) || keptMonths.has(name)) continue;
    fs.rmSync(path.join(dir, name), { force: true });
    fs.rmSync(path.join(dir, name.replace(/\.dump$/, '.json')), { force: true });
    removed.push(name);
  }
  return removed;
}

async function backup() {
  const dir = process.env.BACKUP_DIR;
  if (!dir) throw new Error('BACKUP_DIR is not set');
  fs.mkdirSync(dir, { recursive: true });
  const url = process.env.DATABASE_URL;
  const started = Date.now();
  let file = path.join(dir, `jurnal-${bakuStamp()}.dump`);
  // Two manual/scheduled backups in the same second must not overwrite one another.
  while (fs.existsSync(file)) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    file = path.join(dir, `jurnal-${bakuStamp()}.dump`);
  }
  const partial = `${file}.partial`;

  // One moment for everything: the transaction exports its snapshot, pg_dump reads the same one,
  // and the counts and checksums of the manifest come from it too.
  const client = new pg.Client(clientConfig(url));
  await client.connect();
  let manifest;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot = (await client.query('SELECT pg_export_snapshot() AS id')).rows[0].id;
    const server = (await client.query(`SELECT current_setting('server_version') AS version, current_database() AS name`)).rows[0];
    const counted = await census(client);
    await run('pg_dump', ['--format=custom', `--snapshot=${snapshot}`, '--no-password', `--file=${partial}`], connectionEnv(url));
    await client.query('COMMIT');
    manifest = { file: path.basename(file), createdAt: new Date().toISOString(), database: server.name, serverVersion: server.version, ...counted };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    fs.rmSync(partial, { force: true });
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }

  // The archive must read back: its table of contents lists the journal's tables.
  const contents = await run('pg_restore', ['--list', partial]);
  for (const table of ['app_state', 'journal_records']) {
    if (!new RegExp(`TABLE DATA public ${table}\\b`).test(contents)) throw new Error(`the archive has no data of ${table}`);
  }
  manifest.bytes = fs.statSync(partial).size;
  manifest.sha256 = await sha256(partial);
  manifest.pgDump = (await run('pg_dump', ['--version'])).trim();
  fs.renameSync(partial, file);
  fs.writeFileSync(file.replace(/\.dump$/, '.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const copyDir = process.env.BACKUP_COPY_DIR;
  if (copyDir) {
    fs.mkdirSync(copyDir, { recursive: true });
    const copy = path.join(copyDir, path.basename(file));
    fs.copyFileSync(file, `${copy}.partial`);
    if ((await sha256(`${copy}.partial`)) !== manifest.sha256) throw new Error(`the copy in ${copyDir} differs from the backup`);
    fs.renameSync(`${copy}.partial`, copy);
    fs.copyFileSync(file.replace(/\.dump$/, '.json'), copy.replace(/\.dump$/, '.json'));
  }

  const days = Number(process.env.BACKUP_KEEP_DAYS || 14);
  const months = Number(process.env.BACKUP_KEEP_MONTHS || 12);
  const removed = [...prune(dir, days, months), ...(copyDir ? prune(copyDir, days, months) : [])];
  const status = { ok: true, at: manifest.createdAt, file: manifest.file, bytes: manifest.bytes, sha256: manifest.sha256, journalRows: manifest.journalRows, seconds: Math.round((Date.now() - started) / 100) / 10, copied: Boolean(copyDir), removed };
  writeStatus(dir, 'last-backup.json', status);
  log(`backup ${manifest.file}: ${(manifest.bytes / 1048576).toFixed(1)} MB, rows ${JSON.stringify(manifest.journalRows)}, ${status.seconds} s${copyDir ? ', copied' : ''}${removed.length ? `, removed ${removed.length} old` : ''}`);
}

function newestBackup(dir) {
  const names = backupsIn(dir);
  if (names.length === 0) throw new Error(`no backups in ${dir}`);
  return path.join(dir, names[names.length - 1]);
}

function readManifest(file) {
  const manifestFile = file.replace(/\.dump$/, '.json');
  if (!fs.existsSync(manifestFile)) throw new Error(`the manifest ${path.basename(manifestFile)} is missing`);
  return JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
}

async function tablesOf(url) {
  const client = new pg.Client(clientConfig(url));
  await client.connect();
  try {
    return (await client.query(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'`)).rows.map((row) => row.name);
  } finally {
    await client.end();
  }
}

// The restored copy against its manifest: the same rows and checksums, every row readable, and the
// journal's storage starts on it.
async function checkRestored(url, manifest) {
  const client = new pg.Client(clientConfig(url));
  await client.connect();
  let restored;
  let unreadable = 0;
  try {
    restored = await census(client);
    for (const key of ['stateMd5', 'stateRevision', 'recordsMd5']) {
      if (String(restored[key]) !== String(manifest[key])) throw new Error(`the restored ${key} differs from the backup's (${restored[key]} vs ${manifest[key]})`);
    }
    if (JSON.stringify(restored.journalRows) !== JSON.stringify(manifest.journalRows)) throw new Error(`the restored rows differ: ${JSON.stringify(restored.journalRows)} vs ${JSON.stringify(manifest.journalRows)}`);
    // Every row parses, read in pages so a large journal does not need its whole size in memory.
    let after = ['', ''];
    for (;;) {
      const page = (await client.query(
        `SELECT collection, record_id, record_json FROM journal_records WHERE (collection, record_id) > ($1, $2) ORDER BY collection, record_id LIMIT 5000`,
        after
      )).rows;
      if (page.length === 0) break;
      for (const row of page) {
        try { JSON.parse(row.record_json); } catch { unreadable += 1; }
      }
      after = [page[page.length - 1].collection, page[page.length - 1].record_id];
    }
    JSON.parse((await client.query(`SELECT state_json FROM app_state WHERE state_key = 'journal'`)).rows[0].state_json);
  } finally {
    await client.end();
  }
  if (unreadable > 0) throw new Error(`${unreadable} restored journal rows are not readable`);

  // The journal itself on the copy, in a process of its own: it loads the state and every row.
  const output = await new Promise((resolve, reject) => {
    const script = `
      const store = await import(${JSON.stringify(pathToFileURL(path.join(backendRoot, 'dist/database/init.js')).href)});
      const { closePool } = await import(${JSON.stringify(pathToFileURL(path.join(backendRoot, 'dist/database/postgres.js')).href)});
      await store.initializeDatabase();
      const db = store.getDatabase();
      console.log('LOADED ' + JSON.stringify({ grades: db.grades.length, attendance: db.attendance.length, auditLog: db.auditLog.length, cadets: db.students.length, accounts: Object.keys(db.teachers).length }));
      await store.closeDatabase();
      await closePool();
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      cwd: backendRoot,
      env: { ...process.env, DATABASE_URL: url, JWT_SECRET: process.env.JWT_SECRET || 'restore-check-only-0123456789abcdef0123456789abcdef' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`the journal did not start on the restored copy: ${(err || out).trim().slice(-800)}`))));
  });
  const loaded = JSON.parse(output.match(/LOADED (.*)/)?.[1] || '{}');
  for (const name of ['grades', 'attendance', 'auditLog']) {
    if ((loaded[name] || 0) !== (manifest.journalRows[name] || 0)) throw new Error(`the journal loaded ${loaded[name]} ${name} from the copy, the backup has ${manifest.journalRows[name] || 0}`);
  }
  return { ...restored, loaded };
}

async function validateArchive(file) {
  const expected = readManifest(file);
  const actual = await sha256(file);
  if (actual !== expected.sha256) throw new Error(`${path.basename(file)} is damaged: its SHA-256 differs from the manifest`);
  await run('pg_restore', ['--list', file]);
  return expected;
}

async function restoreInto(file, url, validated) {
  const expected = validated || await validateArchive(file);
  // A truncated payload or SQL failure must roll back created objects too, so a newly empty
  // restore target can be retried instead of being left half restored.
  await run('pg_restore', ['--single-transaction', '--no-owner', '--no-privileges', '--exit-on-error', '--no-password', `--dbname=${databaseName(url)}`, file], connectionEnv(url));
  return checkRestored(url, expected);
}

async function verify() {
  const dir = process.env.BACKUP_DIR;
  const target = process.env.RESTORE_CHECK_DATABASE_URL;
  if (!target) throw new Error('RESTORE_CHECK_DATABASE_URL is not set');
  const live = connectionEnv(process.env.DATABASE_URL);
  const check = connectionEnv(target);
  if (check.PGDATABASE === live.PGDATABASE && check.PGHOST === live.PGHOST && check.PGPORT === live.PGPORT) {
    throw new Error('RESTORE_CHECK_DATABASE_URL names the live database; it must be a database kept for this check');
  }
  const file = option('file') || newestBackup(dir);
  const started = Date.now();
  // Reject broken input before changing the last verified copy.
  const expected = await validateArchive(file);
  // The check database is emptied first, but only when it is empty or holds an earlier check's copy:
  // a database with a journal and no mark of a check is never touched.
  const tables = await tablesOf(target);
  if (tables.length > 0 && !tables.includes('restore_check_mark')) {
    throw new Error(`${check.PGDATABASE} holds tables but no mark of a restore check; it is not emptied`);
  }
  const client = new pg.Client(clientConfig(target));
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
    // This database is owned by the verification job even if pg_restore or the census fails.
    // Mark it in the same transaction as the reset, so the next good run can safely retry.
    await client.query('CREATE TABLE restore_check_mark (checked_at timestamptz NOT NULL DEFAULT now(), file text NOT NULL)');
    await client.query('INSERT INTO restore_check_mark (file) VALUES ($1)', [path.basename(file)]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
  const result = await restoreInto(file, target, expected);
  const mark = new pg.Client(clientConfig(target));
  await mark.connect();
  try {
    await mark.query('UPDATE restore_check_mark SET checked_at = now(), file = $1', [path.basename(file)]);
  } finally {
    await mark.end();
  }
  const status = { ok: true, at: new Date().toISOString(), file: path.basename(file), journalRows: result.journalRows, loaded: result.loaded, seconds: Math.round((Date.now() - started) / 100) / 10 };
  writeStatus(dir, 'last-restore-check.json', status);
  log(`restore check of ${status.file}: identical to the backup (rows ${JSON.stringify(result.journalRows)}), the journal starts on it, ${status.seconds} s`);
}

async function restore() {
  const file = option('file') || newestBackup(process.env.BACKUP_DIR);
  const target = option('into');
  if (!target) throw new Error('--into <database URL> is required: an empty database to restore into');
  const tables = await tablesOf(target);
  if (tables.length > 0) throw new Error(`the database ${databaseName(target)} is not empty (${tables.length} tables); restore into a new, empty database`);
  const started = Date.now();
  const result = await restoreInto(file, target);
  log(`restored ${path.basename(file)} into ${databaseName(target)}: rows ${JSON.stringify(result.journalRows)}, revision ${result.stateRevision}; checked, ${Math.round((Date.now() - started) / 1000)} s`);
  log('Point DATABASE_URL at this database and start the backend.');
}

const commands = { backup, verify, restore };
if (!commands[command]) {
  console.error('Usage: node scripts/database-backup.mjs backup | verify [--file <dump>] | restore --file <dump> --into <database URL>');
  process.exit(2);
}
async function execute() {
  // The timer, an operator and an annual transfer can request a backup together. Serialize jobs
  // across processes, including restore drills, without blocking normal journal writes.
  const lock = command === 'restore' ? null : new pg.Client(clientConfig(process.env.DATABASE_URL));
  try {
    if (lock) {
      await lock.connect();
      await lock.query("SELECT pg_advisory_lock(hashtext(current_database()), hashtext('journal-backup-job'))");
    }
    await commands[command]();
  } finally { await lock?.end().catch(() => undefined); }
}
execute().catch((error) => {
  console.error(`[${new Date().toISOString()}] ${command} FAILED: ${error.message}`);
  const statusFile = command === 'backup' ? 'last-backup.json' : command === 'verify' ? 'last-restore-check.json' : null;
  if (statusFile) {
    try {
      // The failure is told, and the last success stays known.
      const previousFile = path.join(process.env.BACKUP_DIR || '', statusFile);
      const previous = fs.existsSync(previousFile) ? JSON.parse(fs.readFileSync(previousFile, 'utf8')) : {};
      const lastSuccess = previous.ok ? { at: previous.at, file: previous.file } : previous.lastSuccess || null;
      writeStatus(process.env.BACKUP_DIR, statusFile, { ok: false, at: new Date().toISOString(), error: error.message, lastSuccess });
    } catch { /* the folder itself may be the problem */ }
  }
  process.exit(1);
});
