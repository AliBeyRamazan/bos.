import assert from 'node:assert/strict';

const scenario = process.env.PROCESS_SCENARIO;
if (scenario.startsWith('env-')) {
  const env = await import('../../dist/config/env.js');
  console.log('PROCESS_RESULT:' + JSON.stringify({ trustProxy: env.TRUST_PROXY }));
} else if (scenario.startsWith('pg-') || scenario === 'pool-close-failed') {
  const pg = await import('../../dist/database/postgres.js');
  const pool = pg.initPool();
  assert.equal(pg.initPool(), pool);
  pool.emit('error', new Error('isolated idle disconnect'));
  const connection = await pg.getConnection(); connection.release();
  await pg.openDedicatedSession(1234);
  await pg.closePool(); await pg.closePool();
  console.log('PROCESS_RESULT:postgres-closed');
} else if (scenario.startsWith('worker-crash') || scenario === 'worker-send-failed') {
  const { hashPassword, checkPassword } = await import('../../dist/utils/passwords.js');
  let timer;
  try {
    const jobs = [assert.rejects(hashPassword('Test-Password', 4), /worker|hashing|unavailable/i)];
    if (scenario !== 'worker-send-failed') jobs.push(assert.rejects(checkPassword('Test-Password', 'invalid-hash'), /worker|hashing|unavailable/i));
    await Promise.race([
      Promise.all(jobs),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('HASH_PROMISE_STILL_PENDING')), 500); }),
    ]);
  } finally { clearTimeout(timer); }
  const hash = await hashPassword('Test-Password', 4);
  assert.equal(await checkPassword('Test-Password', hash), true);
  console.log('PROCESS_RESULT:worker-failure-recovered');
} else {
  const { hashPassword, checkPassword } = await import('../../dist/utils/passwords.js');
  const hash = await hashPassword('Sınaq-Parol-2026', 4);
  assert.equal(await checkPassword('Sınaq-Parol-2026', hash), true);
  assert.equal(await checkPassword('other', hash), false);
  await assert.rejects(hashPassword(null, 4), /Illegal arguments/);
  console.log('PROCESS_RESULT:password-jobs-finished');
}
