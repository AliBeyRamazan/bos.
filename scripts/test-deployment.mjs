// HTTPS, real PostgreSQL, browser roles, concurrent journal saves, restarts and recovery drills.
// This owns a disposable Compose project and cannot point at a configured academy database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import https from 'node:https';
import { randomBytes, createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-deployment-test-'));
const project = `journal-acceptance-${process.pid}-${randomBytes(3).toString('hex')}`;
const reportDir = path.join(root, 'release/out/deployment-acceptance');
fs.mkdirSync(reportDir, { recursive: true });
const env = { ...process.env, JOURNAL_API_RATE_LIMIT_MAX: '100000' };
// Only this disposable project's rate limit is raised for the synthetic write burst.
const cli = ['scripts/deployment.mjs'];
const composeArgs = ['compose', '--env-file', path.join(temp, 'deployment.env'), '-f', path.join(root, 'deploy/docker/compose.yaml')];
const report = { at: new Date().toISOString(), ok: false, checks: [], metrics: {}, limits: ['Synthetic local users; human acceptance is separate.', 'The localhost certificate is trusted explicitly for this test.', 'No host reboot or external academy infrastructure is tested.'] };
const teacherCount = 93;
const cadetsPerTeacher = 20;
const journalCount = teacherCount * cadetsPerTeacher;
const step = (name) => { report.checks.push(name); console.log(`PASS: ${name}`); };
const run = (bin, args, { acceptFailure = false, ...options } = {}) => {
  const result = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, ...options });
  if (!acceptFailure && (result.error || result.status !== 0)) throw new Error(`${bin} failed: ${(result.stderr || result.stdout || result.error?.message || '').slice(-2500)}`);
  return result;
};
const compose = (...args) => run('docker', [...composeArgs, ...args]);
const parallelCompose = (...args) => new Promise((resolve, reject) => {
  const child = spawn('docker', [...composeArgs, ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output = (output + chunk).slice(-4000); });
  child.on('error', reject);
  child.on('exit', (code) => { if (code === 0) resolve(); else reject(new Error(`Parallel backup failed: ${output}`)); });
});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let browser;
let port;
let ca;

async function request(route, token, body, method = body === undefined ? 'GET' : 'POST') {
  const started = performance.now();
  const encoded = body === undefined ? undefined : JSON.stringify(body);
  return await new Promise((resolve, reject) => {
    const req = https.request({ hostname: '127.0.0.1', port, path: route, ca, method, timeout: 30_000, headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(encoded ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(encoded) } : {}),
    } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => { let json; try { json = JSON.parse(text); } catch { /* static page */ }
        resolve({ status: res.statusCode, headers: res.headers, json, text, ms: performance.now() - started }); });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('HTTPS request timed out')));
    if (encoded) req.write(encoded);
    req.end();
  });
}
const api = (route, token, body, method) => request(`/api${route}`, token, body, method);
async function ready() {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await api('/health')).status === 200) return; } catch { /* restarting */ }
    await delay(500);
  }
  throw new Error('HTTPS backend did not recover');
}
async function login(username, password) {
  const answer = await api('/auth/login', null, { userNumber: username, password });
  assert.equal(answer.status, 200, answer.text);
  return answer.json.token;
}
async function create(route, token, body) {
  const answer = await api(route, token, body);
  assert.equal(answer.status, 201, answer.text);
  return answer.json;
}
const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

try {
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  run(process.execPath, [...cli, 'init', '--state-dir', temp, '--project', project, '--port', String(port)]);
  run(process.execPath, [...cli, 'up', '--state-dir', temp, ...(process.env.DEPLOY_TEST_SKIP_BUILD === '1' ? ['--no-build'] : [])]);
  ca = fs.readFileSync(path.join(temp, 'tls/certificate.pem'));
  await ready();
  const index = await request('/');
  assert.equal(index.status, 200);
  assert.match(index.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(index.headers['strict-transport-security'], /max-age=/);
  assert.equal(index.headers['x-frame-options'], 'DENY');
  assert.equal((await api('/health/db')).status, 401);
  assert.equal((await api('/auth/login', null, { userNumber: 'AZ00001', password: 'admin123' })).status, 401);
  step('Production bundle over verified localhost TLS; security headers; demo credentials rejected');
  const password = fs.readFileSync(path.join(temp, 'secrets/initial-admin-password'), 'utf8').trim();
  const admin = await login('AZ90000', password);
  const dbHealth = await api('/health/db', admin);
  assert.equal(dbHealth.json.database, 'postgresql');
  const role = compose('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-Atc', "SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname='jurnal_app'");
  assert.equal(role.stdout.trim(), 'f');
  step('Real PostgreSQL and a non-superuser application role');

  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const teachers = [];
  const actorPassword = randomBytes(16).toString('hex');
  for (let i = 0; i < teacherCount; i += 1) {
    const course = 1 + Math.floor(i / 25);
    const team = 1 + i % 25;
    const teacher = await create('/admin/teachers', admin, { username: `AZ${91000 + i}`, password: actorPassword, name: `Sınaq${i + 1}`, surname: 'Müəllim', title: 'Müəllim', kafedra: 'General' });
    const imported = await api('/students/import', admin, { course, team, students: Array.from({ length: cadetsPerTeacher }, (_, j) => ({ name: `Kursant${j + 1}`, surname: `Sınaq${i + 1}`, studentNumber: `AZ${80000 + i * cadetsPerTeacher + j}` })) });
    assert.ok([200, 201].includes(imported.status), imported.text);
    const lesson = await create('/schedule', admin, { course, team, date: day, startTime: '08:00', endTime: '09:20', teacher: 'Hesab seçilib', teacherIds: [teacher.id], subject: `Sınaq fənni ${i + 1}`, lessonKind: 'seminar' });
    teachers.push({ ...teacher, lesson });
  }
  await create('/admin/teachers', admin, { username: 'AZ92000', password: actorPassword, name: 'Sınaq', surname: 'İnspektor', title: 'İnspektor', kafedra: 'General', role: 'inspector', assignedCourses: [{ course: 1, team: 0 }] });
  const outside = await create('/students', admin, { name: 'Başqa', surname: 'Kurs', studentNumber: 'AZ89999', course: 5, team: 1 });
  const inspector = await login('AZ92000', actorPassword);
  for (const teacher of teachers) {
    teacher.token = await login(teacher.username, actorPassword);
    const schedule = await api('/schedule', teacher.token);
    assert.deepEqual(schedule.json.map((row) => row.id), [teacher.lesson.id]);
    teacher.students = (await api('/students', teacher.token)).json;
    assert.equal(teacher.students.length, cadetsPerTeacher);
    assert.ok(teacher.students.every((cadet) => cadet.team === teacher.lesson.team && cadet.course === teacher.lesson.course));
  }
  assert.equal((await api('/admin/teachers', teachers[0].token)).status, 403);
  assert.equal((await api(`/students/${outside.id}`, inspector, { name: 'Dəyişiklik' }, 'PUT')).status, 403);
  step('Teacher and inspector scopes on real accounts: own platoons only');
  for (const id of ['__proto__', 'constructor', 'toString']) {
    const bad = await api('/schedule', admin, { course: 1, team: 1, date: day, startTime: '11:00', endTime: '12:20', subject: teachers[0].lesson.subject, teacher: 'Müəllim seçilib', teacherIds: [id] });
    assert.equal(bad.status, 400, 'an inherited JavaScript property is not an account');
  }
  assert.equal((await api('/schedule', admin)).json.length, teacherCount);
  step('Invalid account IDs are refused without creating phantom lessons');

  const timings = [];
  const started = performance.now();
  await Promise.all(teachers.map(async (teacher) => {
    teacher.journal = { subject: teacher.lesson.subject, date: day, lessonKind: 'seminar', entries: teacher.students.map((student) => ({ studentId: student.id, grade: 8, status: 'iştirak edir' })) };
    const saved = await api('/journal/lesson', teacher.token, teacher.journal);
    assert.equal(saved.status, 200, saved.text);
    timings.push(saved.ms);
  }));
  timings.sort((a, b) => a - b);
  report.metrics = { concurrentTeachers: teachers.length, cadets: journalCount, journalRecords: journalCount * 2, saveRequests: timings.length, seconds: +((performance.now() - started) / 1000).toFixed(2), medianMs: Math.round(timings[Math.floor(timings.length / 2)]), p95Ms: Math.round(timings[Math.floor(timings.length * .95)]), maxMs: Math.round(timings.at(-1)) };
  assert.equal((await api('/grades', admin)).json.length, journalCount);
  assert.equal((await api('/attendance', admin)).json.length, journalCount);
  assert.equal((await api('/journal/lesson', teachers[0].token, teachers[0].journal)).status, 200, 'identical save is idempotent');
  const changed = structuredClone(teachers[0].journal);
  changed.entries[0].grade = 9;
  assert.equal((await api('/journal/lesson', teachers[0].token, changed)).status, 423, 'submitted marks are locked');
  step('93 teachers save 3,720 journal records concurrently; every record persists and submitted marks stay locked');

  const teacher = teachers[0];
  const renamed = await api(`/admin/teachers/${teacher.id}`, admin, { name: 'Yeni', surname: 'Soyadlı' }, 'PUT');
  assert.equal(renamed.status, 200, renamed.text);
  assert.deepEqual((await api('/schedule', teacher.token)).json[0].teacherIds, [teacher.id]);
  await create('/admin/teachers', admin, { username: 'AZ93000', password: actorPassword, name: teacher.name, surname: teacher.surname, title: 'Müəllim', kafedra: 'General' });
  assert.deepEqual((await api('/schedule', await login('AZ93000', actorPassword))).json, []);
  step('Renaming keeps lesson IDs; reusing the old name grants no access');

  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '/usr/bin/chromium', headless: true });
  for (const [roleName, username, pass] of [['administrator', 'AZ90000', password], ['inspector', 'AZ92000', actorPassword], ['teacher', teachers[0].username, actorPassword]]) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`https://127.0.0.1:${port}/?freshLogin=1`);
    await page.getByTestId('login-user').fill(username);
    await page.getByTestId('login-password').fill(pass);
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: path.join(reportDir, `${roleName}.png`) });
    assert.deepEqual(errors, [], `${roleName} browser runtime errors`);
    await context.close();
  }
  await browser.close(); browser = null;
  step('Production browser login for administrator, inspector and teacher, without runtime errors');

  compose('restart', 'app');
  await ready();
  assert.equal((await api('/grades', admin)).json.length, journalCount);
  assert.deepEqual((await api('/schedule', teacher.token)).json[0].teacherIds, [teacher.id]);
  const id = compose('ps', '-q', 'app').stdout.trim();
  const restartsBefore = Number(run('docker', ['inspect', '--format', '{{.RestartCount}}', id]).stdout.trim());
  // docker kill is an operator stop and suppresses unless-stopped. Crash the application from
  // inside its container instead, then prove the restart policy (not this test) brought it back.
  run('docker', [...composeArgs, 'exec', '-T', 'app', 'node', '-e', "const fs=require('node:fs');const pid=fs.readdirSync('/proc').find(p=>{try{return fs.readFileSync('/proc/'+p+'/cmdline','utf8').split('\\0')[1]==='dist/server.js'}catch{return false}});if(!pid)process.exit(1);process.kill(Number(pid),'SIGKILL')"], { acceptFailure: true });
  await ready();
  assert.ok(Number(run('docker', ['inspect', '--format', '{{.RestartCount}}', id]).stdout.trim()) > restartsBefore, 'Docker automatically restarted the failed process');
  assert.equal((await api('/attendance', admin)).json.length, journalCount);
  compose('restart', 'db');
  await ready();
  assert.equal((await api('/grades', admin)).json.length, journalCount);
  step('Backend restart, forced process crash and PostgreSQL restart preserve journal records and ID bindings');

  compose('stop', 'ops');
  await Promise.all([0, 1].map(() => parallelCompose('run', '--rm', '--no-deps', 'ops', 'operations/operations.mjs', '--backup')));
  compose('run', '--rm', '--no-deps', 'ops', 'operations/operations.mjs', '--verify');
  const backups = path.join(temp, 'backups');
  assert.ok(fs.readdirSync(backups).filter((name) => name.endsWith('.dump')).length >= 3, 'scheduled and overlapping manual copies get distinct archives');
  const latest = JSON.parse(fs.readFileSync(path.join(backups, 'last-backup.json'), 'utf8'));
  assert.equal(hash(path.join(backups, latest.file)), hash(path.join(temp, 'backup-copy', latest.file)));
  assert.equal(JSON.parse(fs.readFileSync(path.join(backups, 'last-restore-check.json'), 'utf8')).ok, true);
  step('Concurrent pg_dump jobs serialize, produce distinct archives, copy by SHA-256 and restore into a separate database');
  const failed = run('docker', [...composeArgs, 'run', '--rm', '--no-deps', '-e', 'OPS_API_URL=http://127.0.0.1:1', 'ops', 'operations/operations.mjs', '--once'], { acceptFailure: true });
  assert.equal(failed.status, 1);
  assert.ok((await api('/health/backup', admin)).json.problems.some((problem) => problem.text.includes('serveri cavab vermir')));
  compose('run', '--rm', '--no-deps', 'ops', 'operations/operations.mjs', '--once');
  assert.deepEqual((await api('/health/backup', admin)).json.problems, []);
  const events = fs.readFileSync(path.join(backups, 'operations-events.jsonl'), 'utf8');
  assert.match(events, /"kind":"alert"/);
  assert.match(events, /"kind":"recovered"/);
  step('A simulated outage raises an administrator alert; recovery clears it and remains in the event log');
  report.ok = true;
  console.log(JSON.stringify(report.metrics));
} catch (error) {
  report.error = error.message;
  console.error(error.message);
  try { console.error(compose('logs', '--tail', '15', 'app', 'ops').stdout); } catch { /* original failure */ }
  process.exitCode = 1;
} finally {
  await browser?.close();
  fs.writeFileSync(path.join(reportDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  // Only the unique project this script made can lose its disposable volume.
  if (/^journal-acceptance-\d+-[a-f0-9]+$/.test(project)) {
    run('docker', [...composeArgs, 'down', '--volumes', '--remove-orphans'], { acceptFailure: true });
  }
  fs.rmSync(temp, { recursive: true, force: true });
}
