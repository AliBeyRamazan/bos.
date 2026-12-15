import assert from 'node:assert/strict';
import { register } from 'node:module';
import { after, beforeEach, test } from 'node:test';
register('./fault-db-hooks.mjs', import.meta.url);
const { setBeforeWrite } = await import('./fault-database.mjs');
const { G, call, db, login, startApp, stopApp } = await import('./helpers.mjs');
beforeEach(() => { setBeforeWrite(null); return startApp(); });
after(stopApp);
const ID = 'dddddddd-0000-4000-8000-000000000001';
const mark = () => ({ id: ID, studentId: 2, status: 'iştirak edir', subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1', lessonType: 'Seminar', createdById: 't-rauf', createdByUsername: 'raliyev' });

test('a queued grade edit does not recreate a record deleted by an earlier writer', async () => {
  const token = await login('raliyev');
  setBeforeWrite((state) => { state.grades = state.grades.filter((grade) => grade.id !== G['g-1']); });
  const reply = await call(`/grades/${G['g-1']}`, { method: 'PUT', token, body: { grade: 9 } });
  assert.equal(reply.status, 404, reply.text);
  assert.ok(!db().grades.some((grade) => grade.id === G['g-1']));
});

test('an attendance upsert refuses a row removed after lookup without recreating it', async () => {
  const token = await login('raliyev');
  db().attendance = [mark()];
  setBeforeWrite((state) => { state.attendance = []; });
  const reply = await call('/attendance', { method: 'POST', token, body: { studentId: 2, subject: 'Cinayət hüququ', date: '2026-10-05', lessonType: 'Seminar', status: 'iştirak edir' } });
  assert.equal(reply.status, 404, reply.text);
  assert.deepEqual(db().attendance, []);
});

test('queued attendance edits handle an already removed row and a legacy absent collection', async () => {
  const token = await login('raliyev');
  for (const absentCollection of [false, true]) {
    db().attendance = [mark()];
    setBeforeWrite((state) => { state.attendance = absentCollection ? undefined : []; });
    const reply = await call(`/attendance/${ID}`, { method: 'PUT', token, body: { status: 'xəstə' } });
    assert.equal(reply.status, 404, reply.text);
    assert.deepEqual(db().attendance, []);
  }
});

test('an attendance delete remains safe when an earlier writer already removed its whole collection', async () => {
  const token = await login('raliyev'); db().attendance = [mark()];
  setBeforeWrite((state) => { state.attendance = undefined; });
  const reply = await call(`/attendance/${ID}`, { method: 'DELETE', token });
  assert.equal(reply.status, 200, reply.text); assert.deepEqual(db().attendance, []);
});

test('catalog rechecks the plan under its write and refuses a conflicting change before adding rows', async () => {
  const token = await login('admin'); const before = db().subjects.length;
  setBeforeWrite((state) => { state.kafedras.push({ id: 'parallel-kafedra', name: 'Paralel kafedra' }); });
  const reply = await call('/admin/catalog/import', { method: 'POST', token, body: { kafedras: ['Paralel kafedra'], subjects: [{ name: 'Yeni fənn', kafedra: 'Paralel kafedra' }], teams: [] } });
  assert.equal(reply.status, 409, reply.text);
  assert.equal(db().subjects.length, before);
  assert.equal(db().kafedras.filter((item) => item.name === 'Paralel kafedra').length, 1);
});
