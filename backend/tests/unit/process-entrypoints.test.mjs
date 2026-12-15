import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import bcrypt from 'bcryptjs';

const root = new URL('../../', import.meta.url);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function run(script, { args = [], env = {}, scenario = 'default', ready } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-process-'));
  const stateFile = path.join(temp, 'state.json'); const marksFile = path.join(temp, 'marks.json');
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(JWT_|PG|DATABASE_URL|NEW_ADMIN_PASSWORD|PORT$|HOST$|BACKEND_INSTANCE_COUNT|TRUST_PROXY)/.test(key)));
  const child = spawn(process.execPath, ['--import', './tests/unit/register-process-fixture.mjs', script, ...args], {
    cwd: root, env: { ...clean, JWT_SECRET: 'process-test-secret-0123456789abcdef0123456789', DATABASE_URL: 'postgres://test@127.0.0.1:9/isolated', PROCESS_SCENARIO: scenario, PROCESS_STATE_FILE: stateFile, PROCESS_MARKS_FILE: marksFile, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = ''; child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; });
  const ended = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code) => resolve(code)); });
  const timeout = setTimeout(() => child.kill('SIGKILL'), 12_000);
  try {
    if (ready) await ready(child, () => output);
    const code = await ended;
    return { code, output, state: fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile)) : null, marks: fs.existsSync(marksFile) ? JSON.parse(fs.readFileSync(marksFile)) : [] };
  } finally {
    clearTimeout(timeout); if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

test('administrator CLI checks arguments and a missing password, and rejects a duplicate login', async () => {
  const args = ['--login', 'AZ99991', '--name', 'Sınaq', '--surname', 'Admin'];
  const missing = await run('dist/database/createAdmin.js');
  assert.equal(missing.code, 2); assert.match(missing.output, /Usage:/);
  const empty = await run('dist/database/createAdmin.js', { args, env: { NEW_ADMIN_PASSWORD: '' } });
  assert.equal(empty.code, 2); assert.equal(Object.keys(empty.state.teachers).length, 0);
  const duplicate = await run('dist/database/createAdmin.js', { args, scenario: 'admin-duplicate', env: { NEW_ADMIN_PASSWORD: 'Sınaq-Parol-2026' } });
  assert.equal(duplicate.code, 1); assert.match(duplicate.output, /already in use/);
  assert.equal(Object.keys(duplicate.state.teachers).length, 1);
});

for (const scenario of ['default', 'prompt']) {
  test(`administrator CLI creates a hashed technical administrator via ${scenario === 'prompt' ? 'hidden prompt' : 'environment password'}`, async () => {
    const result = await run('dist/database/createAdmin.js', { scenario, args: ['--login', 'AZ99991', '--name', 'Sınaq', '--surname', 'Admin'], env: scenario === 'prompt' ? {} : { NEW_ADMIN_PASSWORD: 'Sınaq-Parol-2026' } });
    assert.equal(result.code, 0, result.output);
    const [admin] = Object.values(result.state.teachers);
    assert.equal(admin.username, 'AZ99991'); assert.equal(admin.isAdmin, true); assert.equal(admin.systemAdmin, true);
    assert.equal(await bcrypt.compare('Sınaq-Parol-2026', admin.password), true);
    assert.ok(result.state.auditLog.some((entry) => JSON.stringify(entry).includes('server konsolundan')));
    assert.ok(!result.output.includes('Sınaq-Parol-2026')); assert.ok(!result.output.includes('typed-characters'));
    if (scenario === 'prompt') assert.ok(result.marks.includes('prompt-closed'));
  });
}

test('database CLI releases the connection on successful diagnostics and query failure', async () => {
  for (const scenario of ['default', 'db-empty', 'db-query-failed', 'db-connect-failed']) {
    const result = await run('dist/database/testDatabaseConnection.js', { scenario });
    const failed = scenario.endsWith('failed');
    assert.equal(result.code, failed ? 1 : 0, result.output);
    assert.ok(result.marks.includes('pool-closed'));
    if (scenario !== 'db-connect-failed') assert.ok(result.marks.includes('released'));
    if (!failed) assert.match(result.output, /PostgreSQL connection test/);
    if (scenario === 'db-empty') assert.match(result.output, /none yet/);
  }
});

test('server refuses multiple instances and terminates on application lock loss', async () => {
  const multiple = await run('dist/server.js', { env: { BACKEND_INSTANCE_COUNT: '2' } });
  assert.equal(multiple.code, 1); assert.match(multiple.output, /exactly one backend/);
  const lost = await run('dist/server.js', { scenario: 'lock-lost', env: { PORT: '0' } });
  assert.equal(lost.code, 1); assert.match(lost.output, /application lock lost/);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`server serves health and releases its pool on ${signal}`, async () => {
    const listener = net.createServer();
    await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
    const port = listener.address().port;
    await new Promise((resolve) => listener.close(resolve));
    const result = await run('dist/server.js', { scenario: 'server', env: { PORT: String(port), HOST: '127.0.0.1' }, ready: async (child, output) => {
      for (let attempt = 0; attempt < 300 && !output().includes('Server is running'); attempt++) {
        assert.equal(child.exitCode, null, output()); await pause(25);
      }
      assert.match(output(), /Server is running/, 'server did not become ready');
      const reply = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(reply.status, 200);
      await reply.json();
      child.kill(signal);
    } });
    assert.equal(result.code, 0, result.output); assert.ok(result.marks.includes('pool-closed'));
  });
}

test('configuration rejects a missing signing secret and parses explicit proxy settings', async () => {
  const missing = await run('tests/unit/process-exercises.mjs', { scenario: 'env-missing', env: { JWT_SECRET: '' } });
  assert.equal(missing.code, 1); assert.match(missing.output, /Missing required env: JWT_SECRET/);
  for (const [value, expected] of [['', 'loopback'], ['false', false], ['true', true], ['2', 2], ['10.0.0.1', '10.0.0.1']]) {
    const result = await run('tests/unit/process-exercises.mjs', { scenario: 'env-proxy', env: { TRUST_PROXY: value } });
    assert.equal(result.code, 0, result.output);
    const data = JSON.parse(result.output.split('PROCESS_RESULT:')[1].split('\n')[0]);
    assert.equal(data.trustProxy, expected);
  }
});

test('PostgreSQL pool keeps diagnostics, closes after an end failure and rejects missing configuration', async () => {
  for (const scenario of ['pg-pool', 'pool-close-failed']) {
    const result = await run('tests/unit/process-exercises.mjs', { scenario });
    assert.equal(result.code, 0, result.output); assert.equal(result.marks.filter((mark) => mark?.pool).length, 1);
    assert.ok(result.marks.some((mark) => mark?.dedicated?.query_timeout === 1234));
    assert.match(result.output, /idle connection lost/);
  }
  const missing = await run('tests/unit/process-exercises.mjs', { scenario: 'pg-missing', env: { DATABASE_URL: '' } });
  assert.equal(missing.code, 1); assert.match(missing.output, /Missing PostgreSQL config/);
});

test('password jobs finish with no server socket, propagate invalid arguments and fall back when workers are unavailable', async () => {
  for (const scenario of ['worker-normal', 'worker-fallback']) {
    const result = await run('tests/unit/process-exercises.mjs', { scenario });
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /password-jobs-finished/);
  }
});

test('worker crashes reject pending hashes and later requests recover through the fallback', async () => {
  for (const scenario of ['worker-crash-error', 'worker-crash-exit', 'worker-send-failed']) {
    const result = await run('tests/unit/process-exercises.mjs', { scenario });
    assert.equal(result.code, 0, result.output); assert.match(result.output, /worker-failure-recovered/);
  }
});

test('a partially constructed password pool is cleaned up and falls back', async () => {
  const result = await run('tests/unit/process-exercises.mjs', { scenario: 'worker-partial-start' });
  assert.equal(result.code, 0, result.output); assert.match(result.output, /password-jobs-finished/);
  assert.ok(result.marks.includes('partial-worker-terminated'));
});

test('database initialization CLI runs its real storage adapter against isolated SQL connections and reports failures', async () => {
  for (const scenario of ['init-cli', 'init-cli-legacy', 'init-cli-failed']) {
    const result = await run('dist/database/init.js', { scenario });
    assert.equal(result.code, scenario === 'init-cli-failed' ? 1 : 0, result.output);
    assert.match(result.output, scenario === 'init-cli-failed' ? /Failed to initialize/ : /database initialized successfully/);
  }
});
