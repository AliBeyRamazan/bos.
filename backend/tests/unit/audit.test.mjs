import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

// The entry is written once the response has gone out.
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a change appears in the audit log with who, what and before → after', async () => {
  const admin = await login('admin');
  const updated = await call('/students/1', { method: 'PUT', token: admin, body: { phone: '+994 50 111 22 33' } });
  assert.equal(updated.status, 200, updated.text);
  await settle();

  const log = await call('/audit', { token: admin });
  assert.equal(log.status, 200, log.text);
  const entry = log.json.entries.find((item) => item.action === 'Kursant məlumatları dəyişdirildi');
  assert.ok(entry, JSON.stringify(log.json.entries.map((item) => item.action)));
  assert.equal(entry.actorName, 'Hüseynov Rəşad');
  assert.equal(entry.actorRole, 'admin');
  assert.match(entry.target, /Rzayev Tural \(AZ20001, 2\/1\)/);
  assert.deepEqual(entry.changes, [{ field: 'Telefon', before: '—', after: '+994 50 111 22 33' }]);
});

test('exam scores are logged per cadet with the previous score, scheme changes too', async () => {
  const admin = await login('admin');
  const scheme = await call('/exams/configs/s-ch', { method: 'PUT', token: admin, body: { midterms: [10, 15] } });
  assert.equal(scheme.status, 200, scheme.text);
  await settle();
  const save = (score) => call('/exams/results', {
    method: 'PUT',
    token: admin,
    body: { type: 'midterm', course: 2, team: 1, subject: 'Cinayət hüququ', sequence: 1, date: '2026-10-01', entries: [{ studentId: 1, score }] },
  });
  assert.equal((await save(7)).status, 200);
  await settle();
  assert.equal((await save(9)).status, 200);
  await settle();

  const entries = (await call(`/audit?category=${encodeURIComponent('İmtahanlar')}`, { token: admin })).json.entries;
  assert.equal(entries.length, 3);
  assert.equal(entries[2].action, 'Qiymətləndirmə sxemi dəyişdirildi');
  assert.equal(entries[2].target, 'Cinayət hüququ');
  assert.ok(entries[2].changes.some((change) => change.field === 'Aralıq imtahanlar' && change.after === '10, 15'), JSON.stringify(entries[2].changes));
  assert.match(entries[0].target, /Cinayət hüququ · 1-ci aralıq imtahan · 2\/1/);
  assert.deepEqual(entries[0].changes, [{ field: 'Rzayev Tural (AZ20001, 2/1)', before: '7', after: '9' }]);
  assert.deepEqual(entries[1].changes, [{ field: 'Rzayev Tural (AZ20001, 2/1)', before: '—', after: '7' }]);
});

test('logins are logged, failed attempts too, and passwords never are', async () => {
  const wrong = await call('/auth/login', { method: 'POST', body: { userNumber: 'raliyev', password: 'Sehv-Parol-987' } });
  assert.equal(wrong.status, 401);
  const admin = await login('admin');
  await settle();

  const entries = (await call(`/audit?category=${encodeURIComponent('Giriş')}`, { token: admin })).json.entries;
  assert.ok(entries.some((item) => item.action === 'Uğursuz giriş cəhdi' && item.actorName === 'Əliyev Rauf'));
  assert.ok(entries.some((item) => item.action === 'Sistemə daxil oldu' && item.actorUsername === 'admin'));
  assert.ok(!JSON.stringify(db().auditLog).includes('Sehv-Parol-987'));
  assert.ok(!JSON.stringify(db().auditLog).includes('Parol123'));
});

test('only leadership sees the audit log', async () => {
  assert.equal((await call('/audit', { token: await login('inspektor2') })).status, 403);
  assert.equal((await call('/audit', { token: await login('raliyev') })).status, 403);
  assert.equal((await call('/audit')).status, 401);
});

test('a lesson save is logged cadet by cadet with what it replaced; a save that changes nothing is not', async () => {
  db().schedule.push({ id: 'sem-a', course: 2, team: 1, date: '2026-10-13', startTime: '09:00', endTime: '', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', topic: '', room: '101', lessonKind: 'seminar' });
  const rauf = await login('raliyev');
  const body = { subject: 'Cinayət hüququ', date: '2026-10-13', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade: 8 }, { studentId: 2, status: 'qayıb', grade: null }] };
  assert.equal((await call('/journal/lesson', { method: 'POST', token: rauf, body })).status, 200);
  await settle();
  assert.equal((await call('/journal/lesson', { method: 'POST', token: rauf, body })).status, 200);
  await settle();
  const entries = db().auditLog.filter((item) => item.category === 'Jurnal');
  assert.equal(entries.length, 1, 'the repeated save is not an event');
  assert.match(entries[0].target, /Cinayət hüququ · Seminar · 2026-10-13 · 2\/1/);
  assert.deepEqual(entries[0].changes.map((change) => [change.before, change.after]), [['—', 'iştirak edir · 8'], ['—', 'qayıb']]);
  assert.equal(entries[0].importance, 'normal');
});

test('when the log is full the least important oldest entries go first', async () => {
  const { trimAuditLog, AUDIT_LIMIT } = await import('../../dist/services/auditLog.js');
  const entry = (id, importance) => ({ id: String(id), importance, category: 'x', action: 'x', method: 'POST', changes: [] });
  const log = [entry('deleted-grade', 'high'), ...Array.from({ length: AUDIT_LIMIT }, (_, index) => entry(index, index % 2 ? 'low' : 'normal'))];
  const trimmed = trimAuditLog(log);
  assert.ok(trimmed.length < AUDIT_LIMIT);
  assert.equal(trimmed[0].id, 'deleted-grade', 'the old deletion stays');
  assert.ok(trimmed.filter((item) => item.importance === 'low').length < log.filter((item) => item.importance === 'low').length);
  assert.equal(trimmed.filter((item) => item.importance === 'normal').length, AUDIT_LIMIT / 2, 'normal entries stay while low ones can go');
});
