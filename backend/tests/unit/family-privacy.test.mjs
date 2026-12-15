import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
import { familyLabel, guardianLabel, isIncomplete, isUnderGuardianship, needsSocialAttention } from '../../dist/services/family.js';

beforeEach(async () => { await startApp(); });
after(stopApp);

test('social-attention rules distinguish incomplete families, guardians and absent information', () => {
  for (const value of [undefined, null, {}, { status: 'tam' }]) {
    assert.equal(needsSocialAttention(value), false);
    assert.equal(isUnderGuardianship(value), false);
  }
  for (const status of ['ata-yoxdur', 'ana-yoxdur', 'ayri', 'valideynsiz']) {
    assert.equal(isIncomplete({ status }), true);
    assert.equal(needsSocialAttention({ status }), true);
    assert.ok(familyLabel({ status }));
  }
  assert.equal(needsSocialAttention({ status: 'tam', guardian: 'nene' }), true);
  assert.equal(guardianLabel({ guardian: 'nene' }), 'nənəsinin himayəsində');
  assert.equal(familyLabel({ status: 'unknown-old-value' }), '');
  assert.equal(guardianLabel({ guardian: 'unknown-old-value' }), 'qohumunun himayəsində');
});

test('teachers neither read family details nor change them; an inspector reads only their course', async () => {
  db().students[0].family = { status: 'ata-yoxdur', guardian: 'nene', note: 'Məxfi ailə qeydi' };
  const token = await login('raliyev');
  const list = await call('/students', { token });
  assert.ok(list.json.every((student) => !('family' in student)));
  assert.ok(!list.text.includes('Məxfi ailə qeydi'));
  const before = structuredClone(db().students[0].family);
  assert.equal((await call('/students/1/family', { token, method: 'PUT', body: { familyStatus: 'tam' } })).status, 403);
  assert.deepEqual(db().students[0].family, before);
  const inspector = await login('inspektor2');
  assert.equal((await call('/students/1/family', { token: inspector, method: 'PUT', body: { familyStatus: 'ayri', guardian: 'xala', familyNote: ' Yeni qeyd ' } })).status, 200);
  assert.equal(db().students[0].family.note, 'Yeni qeyd');
  assert.equal((await call('/students/4/family', { token: inspector, method: 'PUT', body: { familyStatus: 'tam' } })).status, 403);
});

test('invalid family values leave the old data intact; an explicit empty form removes it', async () => {
  const token = await login('admin');
  db().students[0].family = { status: 'ayri', guardian: 'xala', note: 'Əvvəlki qeyd' };
  const before = structuredClone(db().students[0].family);
  for (const body of [{ familyStatus: 'unknown' }, { guardian: 'unknown' }, { familyNote: 'x'.repeat(301) }]) {
    assert.equal((await call('/students/1/family', { token, method: 'PUT', body })).status, 400);
    assert.deepEqual(db().students[0].family, before);
  }
  assert.equal((await call('/students/1/family', { token, method: 'PUT', body: { familyStatus: '', guardian: '', familyNote: '' } })).status, 200);
  assert.equal(db().students[0].family, undefined);
});
