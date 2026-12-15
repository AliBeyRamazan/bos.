// A repeatable integration check on a disposable PostgreSQL container. Never connects to a
// configured application database. Requires Docker; removes its own container and temp files.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testBackupFailures } from './backup-failures.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-postgres-it-'));
const container = `journal-it-${process.pid}-${randomBytes(4).toString('hex')}`;
const password = randomBytes(24).toString('hex');
const adminPassword = randomBytes(24).toString('hex');
const logFile = path.join(temp, 'server.log');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let server;
let created = false;
let env;
let base;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message || result.stderr || result.stdout}`);
  return result.stdout || '';
}
const docker = (args) => run('docker', args);
const sql = (statement) => docker(['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', statement]);

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(0, '127.0.0.1', resolve); });
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;
  if (child.exitCode !== null) return;
  const stopped = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  const force = setTimeout(() => child.kill('SIGKILL'), 8000);
  try { await stopped; } finally { clearTimeout(force); }
}

async function startServer() {
  const fd = fs.openSync(logFile, 'a');
  server = spawn(process.execPath, ['dist/server.js'], { cwd: root, env, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd);
  for (let i = 0; i < 100; i += 1) {
    if (server.exitCode !== null) throw new Error(fs.readFileSync(logFile, 'utf8').slice(-3000));
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* starting */ }
    await delay(100);
  }
  throw new Error('Test server did not become ready');
}

async function api(route, token, body) {
  const response = await fetch(`${base}/api${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json; try { json = JSON.parse(text); } catch { /* assertion includes the response */ }
  return { status: response.status, json, text };
}

function createAdmin() {
  run(process.execPath, ['dist/database/createAdmin.js', '--login', 'AZ99999', '--name', 'Sınaq', '--surname', 'Administrator'], { env: { ...env, NEW_ADMIN_PASSWORD: adminPassword } });
}
async function login() {
  const answer = await api('/auth/login', null, { userNumber: 'AZ99999', password: adminPassword });
  assert.equal(answer.status, 200, answer.text);
  return answer.json.token;
}

// Host-side wrappers stream the archive to/from the container's own matching pg_dump/pg_restore.
// An optional delay makes the promotion overlap deterministic while still taking real backups.
function pgTools() {
  const directory = path.join(temp, 'pg-bin');
  fs.mkdirSync(directory);
  const script = path.join(directory, 'tool.mjs');
  fs.writeFileSync(script, `import fs from 'node:fs'; import {spawnSync} from 'node:child_process';
const tool=process.argv[2];let args=process.argv.slice(3), input='ignore',output='pipe',fd;
const file=args.find(a=>a.startsWith('--file='));
if(tool==='pg_dump'&&file){args=args.filter(a=>a!==file);fd=fs.openSync(file.slice(7),'w',0o600);output=fd;}
if(tool==='pg_restore'&&args.length&&fs.existsSync(args.at(-1))){fd=fs.openSync(args.pop(),'r');input=fd;}
if(file&&process.env.IT_BACKUP_DELAY)await new Promise(r=>setTimeout(r,Number(process.env.IT_BACKUP_DELAY)));
const r=spawnSync('docker',['exec','-i','-e','PGHOST=127.0.0.1','-e','PGPORT=5432',...['PGUSER','PGPASSWORD','PGDATABASE'].flatMap(k=>['-e',k+'='+process.env[k]]),${JSON.stringify(container)},tool,...args],{stdio:[input,output,'pipe']});
if(fd!==undefined)fs.closeSync(fd);if(r.stdout)process.stdout.write(r.stdout);if(r.stderr)process.stderr.write(r.stderr);process.exit(r.status??1);
`);
  for (const tool of ['pg_dump', 'pg_restore']) {
    fs.writeFileSync(path.join(directory, tool), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} ${tool} "$@"\n`, { mode: 0o700 });
  }
  return directory;
}

try {
  run('docker', ['info', '--format', '{{.ServerVersion}}']);
  docker(['run', '--detach', '--name', container, '--publish', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql', '-e', `POSTGRES_PASSWORD=${password}`, process.env.PG_TEST_IMAGE || 'postgres:18-alpine']);
  created = true;
  let ready = false;
  for (let i = 0; i < 100; i += 1) {
    // The image's temporary init server listens on a Unix socket only. Wait for the final TCP
    // server, otherwise a successful probe races with the init server shutting down.
    const probe = spawnSync('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], { stdio: 'ignore' });
    if (probe.status === 0) { ready = true; break; }
    await delay(100);
  }
  assert.ok(ready, 'test PostgreSQL becomes ready');
  sql(`CREATE ROLE journal_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${password}'`);
  for (const name of ['journal_it', 'journal_restore', 'journal_promotion', 'journal_protected', 'journal_manual_restore']) sql(`CREATE DATABASE ${name} OWNER journal_app`);
  const dbPort = docker(['port', container, '5432/tcp']).trim().split(':').at(-1);
  const port = await freePort();
  const url = (name) => `postgres://journal_app:${password}@127.0.0.1:${dbPort}/${name}`;
  base = `http://127.0.0.1:${port}`;
  env = { ...process.env, DATABASE_URL: url('journal_it'), JWT_SECRET: randomBytes(48).toString('hex'), HOST: '127.0.0.1', PORT: String(port), TZ: 'Asia/Baku', BACKEND_INSTANCE_COUNT: '1', API_RATE_LIMIT_MAX: '100000', BACKUP_DIR: '', BACKUP_COPY_DIR: '', REPORT_CACHE: 'off', IT_BASE_URL: base, IT_ADMIN_USER: 'AZ99999', IT_ADMIN_PASS: adminPassword, IT_STATE_FILE: path.join(temp, 'state.json') };
  createAdmin();
  await startServer();
  for (const phase of ['prepare', 'verify', 'final']) {
    if (phase === 'verify' || phase === 'final') { await stopServer(); await startServer(); }
    process.stdout.write(run(process.execPath, ['tests/integration/persistence.it.mjs', phase]));
  }
  const token = await login();
  const duplicates = await Promise.all(['AZ99101', 'AZ99102'].map((username) => api('/admin/teachers', token, { username, password: adminPassword, name: 'Eyni', surname: 'Sınaqlı', title: 'Müəllim', kafedra: 'General' })));
  assert.deepEqual(duplicates.map((answer) => answer.status).sort(), [201, 400], 'concurrent names remain unique on PostgreSQL');
  const second = spawnSync(process.execPath, ['dist/server.js'], { cwd: root, env: { ...env, PORT: String(await freePort()) }, encoding: 'utf8', timeout: 15000 });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /application lock/);
  console.log('PostgreSQL: concurrent account names and second-instance lock passed');
  await stopServer();
  const tools = pgTools();
  env = { ...env, PG_BIN: tools, BACKUP_DIR: path.join(temp, 'backups'), RESTORE_CHECK_DATABASE_URL: url('journal_restore') };
  process.stdout.write(run(process.execPath, ['scripts/database-backup.mjs', 'backup']));
  process.stdout.write(run(process.execPath, ['scripts/database-backup.mjs', 'verify']));
  await testBackupFailures({ env, root, temp, protectedUrl: url('journal_protected'), emptyUrl: url('journal_manual_restore') });

  await startServer();
  process.stdout.write(run(process.execPath, ['tests/integration/persistence.it.mjs', 'cleanup']));
  await stopServer();

  env = { ...env, DATABASE_URL: url('journal_promotion'), BACKUP_DIR: path.join(temp, 'promotion-backups'), IT_BACKUP_DELAY: '2500' };
  createAdmin();
  await startServer();
  const promoter = await login();
  const cadet = await api('/students', promoter, { name: 'Sınaq', surname: 'Kursant', studentNumber: 'AZ99201', course: 1, team: 1 });
  assert.equal(cadet.status, 201, cadet.text);
  const year = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Baku', year: 'numeric' }).format(new Date()));
  const first = api('/students/promote', promoter, { year, inspectors: {} });
  await delay(1100);
  const later = api('/students/promote', promoter, { year, inspectors: {} });
  const promoted = await Promise.all([first, later]);
  assert.deepEqual(promoted.map((answer) => answer.status).sort(), [200, 409]);
  assert.equal(promoted.find((answer) => answer.status === 200).json.backup.ok, true);
  const students = await api('/students', promoter);
  assert.equal(students.json.find((student) => student.id === cadet.json.id).course, 2);
  assert.equal((await api('/students/promote', promoter, { year, inspectors: {} })).status, 409);
  console.log('PostgreSQL: overlapping transfers with real pg_dump move a cadet once, 1 → 2');
  console.log('PostgreSQL integration, restart, concurrency, backup and restore: passed');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  if (fs.existsSync(logFile)) console.error(fs.readFileSync(logFile, 'utf8').slice(-3500));
  process.exitCode = 1;
} finally {
  await stopServer();
  if (created) spawnSync('docker', ['rm', '--force', container], { stdio: 'ignore' });
  fs.rmSync(temp, { recursive: true, force: true });
}
