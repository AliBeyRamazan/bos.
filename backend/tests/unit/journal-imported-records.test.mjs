import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { G, call, db, login, startApp, stopApp } from './helpers.mjs';
import { canonicalSubject, record as recordJournal } from '../../dist/services/journal.js';
import { canModifyRecord, getViewerAccess, isScheduleItemAssignedToTeacher } from '../../dist/security/accessControl.js';
beforeEach(() => startApp()); after(stopApp);
const subject = 'Cinayət hüququ';
const mark = () => ({ id: 'eeeeeeee-0000-4000-8000-000000000001', studentId: 1, subject, date: '2026-10-05', courseId: '2', teamId: '1', status: 'iştirak edir', lessonType: 'Seminar', createdById: 't-rauf' });

test('saving an imported unlocked grade updates its existing cell, stamps the author and locks it', async () => {
  const reply = await call('/grades', { method: 'POST', token: await login('raliyev'), body: { studentId: 1, subject, date: '2026-10-05', grade: 9 } });
  assert.equal(reply.status, 200, reply.text); assert.equal(reply.json.id, G['g-1']);
  const stored = db().grades.find((row) => row.id === G['g-1']);
  assert.equal(stored.grade, 9); assert.equal(stored.updatedById, 't-rauf'); assert.ok(stored.lockedAt && stored.submittedAt);
  assert.equal(db().grades.length, 4);
});

test('grade edits reject invalid notes, changes of entry type and fractional lesson grades without changing data', async () => {
  const token = await login('raliyev'); const before = structuredClone(db().grades);
  for (const body of [{ note: { entryType: 'bad' } }, { note: { entryType: 'free-work' } }, { grade: 8.5 }]) {
    const reply = await call(`/grades/${G['g-1']}`, { method: 'PUT', token, body: { grade: 8, ...body } });
    assert.equal(reply.status, 400, reply.text); assert.deepEqual(db().grades, before);
  }
});

test('a grade cannot move to an occupied kind, an unscheduled practice or a cell marked absent', async () => {
  const token = await login('raliyev'); const grade = db().grades.find((row) => row.id === G['g-1']); grade.note = { lessonType: 'Seminar' };
  const second = { ...grade, id: 'eeeeeeee-0000-4000-8000-000000000002', note: { lessonType: 'Təcrübə' } }; db().grades.push(second);
  const edit = (body) => call(`/grades/${G['g-1']}`, { method: 'PUT', token, body: { grade: 8, ...body } });
  assert.equal((await edit({ note: { lessonType: 'Təcrübə' } })).status, 409);
  db().grades.pop(); db().schedule[0].lessonKind = 'seminar';
  assert.equal((await edit({ note: { lessonType: 'Təcrübə' } })).status, 403);
  db().attendance.push({ ...mark(), status: 'qayıb' });
  assert.equal((await edit({ grade: 9 })).status, 409); assert.equal(grade.grade, 8);
});

test('an owned unlocked imported grade can be deleted', async () => {
  const reply = await call(`/grades/${G['g-1']}`, { method: 'DELETE', token: await login('raliyev') });
  assert.equal(reply.status, 200, reply.text); assert.equal(db().grades.length, 3);
  assert.ok(!db().grades.some((row) => row.id === G['g-1']));
});

test('saving a whole lesson updates imported marks and grades in place and can remove an unlocked grade', async () => {
  let token = await login('raliyev'); db().attendance = [mark()];
  const save = (grade) => call('/journal/lesson', { method: 'POST', token, body: { subject, date: '2026-10-05', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade }] } });
  const updated = await save(9); assert.equal(updated.status, 200, updated.text);
  assert.equal(db().attendance[0].id, mark().id); assert.ok(db().attendance[0].lockedAt);
  assert.equal(db().grades.find((row) => row.id === G['g-1']).grade, 9);
  // An older import carries no lock; clearing that grade is an atomic lesson save too.
  await startApp(); db().attendance = [mark()]; token = await login('raliyev');
  const cleared = await save(null); assert.equal(cleared.status, 200, cleared.text);
  assert.ok(!db().grades.some((row) => row.id === G['g-1'])); assert.ok(db().attendance[0].lockedAt);
});

test('shared journal helpers preserve canonical spelling and explicit ownership for legacy rows', async () => {
  const admin = getViewerAccess(db(), 'admin-1');
  const teacher = getViewerAccess(db(), 't-rauf');
  assert.equal(canonicalSubject(db(), admin, 2, 1, '  cinayət hüququ  '), subject);
  assert.equal(canModifyRecord(db(), { teacher: 'raliyev' }, 't-rauf', 'raliyev'), true);
  assert.equal(isScheduleItemAssignedToTeacher(db(), db().schedule[0], 't-rauf'), true);
  assert.equal(isScheduleItemAssignedToTeacher(db(), db().schedule[0], undefined), false);
  for (const score of [-1, 11, 0.5, NaN]) {
    const res = await recordJournal(db(), teacher, db().teachers['t-rauf'], {
      kind: 'grade',
      studentId: 1,
      subject,
      date: '2026-10-05',
      grade: score,
      note: { entryType: 'free-work' },
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
  }
});

test('a whole-lesson save keeps an already locked attendance value while updating an unlocked imported grade', async () => {
  const lockedAt = '2026-10-05T10:00:00Z'; db().attendance = [{ ...mark(), lockedAt }];
  const token = await login('raliyev'); const base = { subject, date: '2026-10-05', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'iştirak edir', grade: 9 }] };
  for (const body of [{ ...base, entries: [{ studentId: 1, status: 'iştirak edir', grade: 11 }] }, { ...base, date: '' }]) {
    const invalid = await call('/journal/lesson', { method: 'POST', token, body }); assert.equal(invalid.status, 400);
  }
  const saved = await call('/journal/lesson', { method: 'POST', token, body: base });
  assert.equal(saved.status, 200, saved.text); assert.equal(db().attendance[0].lockedAt, lockedAt); assert.equal(db().grades.find((row) => row.id === G['g-1']).grade, 9);
});
