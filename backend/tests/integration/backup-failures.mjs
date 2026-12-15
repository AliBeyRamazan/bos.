// Fault checks against this runner's disposable databases only. Never uses the configured academy DB.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

export async function testBackupFailures({ env, root, temp, protectedUrl, emptyUrl }) {
  const checks = [];
  const passed = (name) => { checks.push(name); console.log(`[backup-fault] ${name}`); };
  const query = async (url, sql) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try { return (await client.query(sql)).rows; } finally { await client.end(); }
  };
  const fingerprint = async (url) => JSON.stringify(await query(url, `SELECT
    (SELECT md5(state_json) FROM app_state WHERE state_key='journal') AS state,
    (SELECT md5(string_agg(record_json, '' ORDER BY collection,record_id)) FROM journal_records) AS records`));
  const liveBefore = await fingerprint(env.DATABASE_URL);
  const run = (command, args = [], changes = {}) => spawnSync(process.execPath, ['scripts/database-backup.mjs', command, ...args], {
    cwd: root, env: { ...env, ...changes }, encoding: 'utf8', timeout: 30_000,
  });
  const success = (command, args = [], changes = {}) => {
    const result = run(command, args, changes);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  };
  const failure = (command, args, changes, pattern) => {
    const result = run(command, args, changes);
    assert.equal(result.status, 1, `Expected safe failure: ${result.stdout} ${result.stderr}`);
    assert.match(result.stderr, pattern);
  };
  const status = (name) => JSON.parse(fs.readFileSync(path.join(env.BACKUP_DIR, name), 'utf8'));
  const backup = status('last-backup.json');
  const lastCheck = status('last-restore-check.json');
  const file = path.join(env.BACKUP_DIR, backup.file);
  const bytes = fs.readFileSync(file);
  const manifest = JSON.parse(fs.readFileSync(file.replace(/\.dump$/, '.json'), 'utf8'));
  const sha256 = (value) => createHash('sha256').update(value).digest('hex');
  const candidate = (name, contents, metadata = manifest) => {
    const target = path.join(temp, `${name}.dump`);
    fs.writeFileSync(target, contents);
    if (metadata !== null) fs.writeFileSync(target.replace(/\.dump$/, '.json'), JSON.stringify(metadata));
    return target;
  };

  await query(env.RESTORE_CHECK_DATABASE_URL, 'CREATE TABLE verification_guard (value int); INSERT INTO verification_guard VALUES (17)');
  for (const [name, source, pattern] of [
    ['changed-archive', candidate('changed', Buffer.concat([bytes, Buffer.from('changed')])), /SHA-256/],
    ['missing-manifest', candidate('missing', bytes, null), /manifest .*missing/],
    ['invalid-manifest', candidate('invalid', bytes), /JSON/],
  ]) {
    if (name === 'invalid-manifest') fs.writeFileSync(source.replace(/\.dump$/, '.json'), '{invalid JSON');
    failure('verify', ['--file', source], {}, pattern);
    const guard = await query(env.RESTORE_CHECK_DATABASE_URL, "SELECT to_regclass('public.verification_guard') AS name");
    assert.ok(guard[0].name, `${name} must be rejected before erasing the previous verified copy`);
    assert.equal((await query(env.RESTORE_CHECK_DATABASE_URL, 'SELECT value FROM verification_guard'))[0].value, 17);
    assert.equal(await fingerprint(env.DATABASE_URL), liveBefore);
    assert.equal(status('last-restore-check.json').ok, false);
    assert.equal(status('last-restore-check.json').lastSuccess.at, lastCheck.at);
    passed(`${name}: previous verified data and last success retained`);
  }
  success('verify', ['--file', file]);

  const unreadable = Buffer.from('This is not a PostgreSQL archive');
  const broken = candidate('unreadable', unreadable, { ...manifest, sha256: sha256(unreadable) });
  failure('verify', ['--file', broken], {}, /pg_restore failed/);
  success('verify', ['--file', file]);
  assert.equal(status('last-restore-check.json').ok, true);
  passed('pg_restore failure: a good archive can be verified again without manual database repair');

  const wrongCounts = candidate('wrong-counts', bytes, { ...manifest, journalRows: { ...manifest.journalRows, grades: Number(manifest.journalRows.grades || 0) + 1 } });
  failure('verify', ['--file', wrongCounts], {}, /restored rows differ/);
  success('verify', ['--file', file]);
  passed('census mismatch: the next correct verification recovers automatically');

  failure('verify', ['--file', file], { RESTORE_CHECK_DATABASE_URL: env.DATABASE_URL }, /names the live database/);
  assert.equal(await fingerprint(env.DATABASE_URL), liveBefore);
  passed('live database cannot be used as the restore-check target');

  await query(protectedUrl, 'CREATE TABLE protected_records (value int); INSERT INTO protected_records VALUES (23)');
  failure('verify', ['--file', file], { RESTORE_CHECK_DATABASE_URL: protectedUrl }, /no mark of a restore check/);
  assert.equal((await query(protectedUrl, 'SELECT value FROM protected_records'))[0].value, 23);
  passed('an unmarked database with existing records is never cleared');

  failure('restore', ['--file', file, '--into', env.DATABASE_URL], {}, /is not empty/);
  assert.equal(await fingerprint(env.DATABASE_URL), liveBefore);
  passed('manual restore refuses an occupied database');

  // A custom-format archive whose table-of-contents is readable but whose payload is truncated.
  const truncated = bytes.subarray(0, Math.floor(bytes.length * .8));
  const partial = candidate('truncated', truncated, { ...manifest, sha256: sha256(truncated) });
  failure('restore', ['--file', partial, '--into', emptyUrl], {}, /pg_restore failed/);
  const tables = await query(emptyUrl, "SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
  assert.deepEqual(tables, [], 'a failed restore into an empty database must roll back every created table');
  success('restore', ['--file', file, '--into', emptyUrl]);
  assert.equal(await fingerprint(emptyUrl), liveBefore);
  passed('interrupted manual restore is atomic and can be retried into the same empty database');

  const blockedCopy = path.join(temp, 'copy-is-a-file');
  fs.writeFileSync(blockedCopy, 'not a directory');
  failure('backup', [], { BACKUP_COPY_DIR: blockedCopy }, /FAILED/);
  assert.equal(status('last-backup.json').ok, false);
  assert.equal(status('last-backup.json').lastSuccess.at, backup.at);
  const copyDir = path.join(temp, 'recovered-copy');
  success('backup', [], { BACKUP_COPY_DIR: copyDir });
  const recovered = status('last-backup.json');
  assert.equal(recovered.ok, true);
  assert.equal(recovered.copied, true);
  assert.equal(sha256(fs.readFileSync(path.join(copyDir, recovered.file))), recovered.sha256);
  assert.equal(await fingerprint(env.DATABASE_URL), liveBefore);
  passed('copy-disk failure is reported with the last success; fixing the path recovers verified copying');
  return checks;
}
