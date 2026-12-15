import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { G, call, db, login, startApp, stopApp } from './helpers.mjs';
import { canViewAttendance } from '../../dist/services/journal.js';
import { getViewerAccess } from '../../dist/security/accessControl.js';

const ID = 'cccccccc-0000-4000-8000-000000000001';
const otherID = 'cccccccc-0000-4000-8000-000000000002';
const mark = (extra = {}) => ({ id: ID, studentId: 2, status: 'iştirak edir', subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1', lessonType: 'Seminar', createdById: 't-rauf', createdByUsername: 'raliyev', ...extra });
beforeEach(() => startApp());
after(stopApp);

test('an imported unlocked attendance mark can be updated once and is locked by that save', async () => {
  db().attendance.push(mark());
  const token = await login('raliyev');
  const saved = await call(`/attendance/${ID}`, { method: 'PUT', token, body: { status: 'xəstə', lessonType: 'Seminar' } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.status, 'xəstə');
  const stored = db().attendance[0];
  assert.equal(stored.updatedById, 't-rauf');
  assert.ok(stored.lockedAt && stored.submittedAt);
  assert.equal((await call(`/attendance/${ID}`, { method: 'DELETE', token })).status, 423);
  assert.equal((await call(`/attendance/${ID}`, { method: 'PUT', token, body: { status: 'iştirak edir' } })).status, 423);
});

test('deleting an owned unlocked mark removes it; a repeated delete is 404 and leaves others intact', async () => {
  db().attendance.push(mark(), mark({ id: otherID, studentId: 3, teamId: '2' }));
  const token = await login('raliyev');
  const reply = await call(`/attendance/${ID}`, { method: 'DELETE', token });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(db().attendance.map((item) => item.id), [otherID]);
  assert.equal((await call(`/attendance/${ID}`, { method: 'DELETE', token })).status, 404);
});

test('attendance edits reject another author, an out-of-scope lesson and managers with no writes', async () => {
  for (const extra of [{ createdById: 't-elvin', createdByUsername: 'emammadov' }, { subject: '' }, { courseId: '3', teamId: '1', date: '2026-01-01' }]) {
    db().attendance = [mark(extra)]; const before = structuredClone(db().attendance);
    const token = await login('raliyev');
    assert.equal((await call(`/attendance/${ID}`, { method: 'PUT', token, body: { status: 'xəstə' } })).status, 403);
    assert.equal((await call(`/attendance/${ID}`, { method: 'DELETE', token })).status, 403);
    assert.deepEqual(db().attendance, before);
  }
  db().attendance = [mark()];
  for (const username of ['admin', 'inspektor2']) {
    const token = await login(username);
    assert.equal((await call(`/attendance/${ID}`, { method: 'PUT', token, body: { status: 'xəstə' } })).status, 403);
    assert.equal((await call(`/attendance/${ID}`, { method: 'DELETE', token })).status, 403);
  }
});

test('attendance lesson kind cannot collide with an existing cell, while a free scheduled kind can be saved', async () => {
  db().attendance.push(mark(), mark({ id: otherID, lessonType: 'Təcrübə' }));
  const token = await login('raliyev');
  const collision = await call(`/attendance/${ID}`, { method: 'PUT', token, body: { status: 'iştirak edir', lessonType: 'Təcrübə' } });
  assert.equal(collision.status, 409, collision.text);
  assert.equal(db().attendance[0].lessonType, 'Seminar');
  db().attendance.splice(1);
  const saved = await call(`/attendance/${ID}`, { method: 'PUT', token, body: { status: 'iştirak edir', lessonType: 'Təcrübə' } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(db().attendance[0].lessonType, 'Təcrübə');
});

test('a new absence cannot erase the meaning of a grade already in that cell', async () => {
  db().attendance.push(mark({ studentId: 1 }));
  const token = await login('raliyev');
  const reply = await call(`/attendance/${ID}`, { method: 'PUT', token, body: { status: 'qayıb' } });
  assert.equal(reply.status, 409, reply.text);
  assert.equal(db().grades.find((grade) => grade.id === G['g-1']).grade, 8);
  assert.equal(db().attendance[0].status, 'iştirak edir');
});

test('attendance listing combines all filters and never leaks another course through student history', async () => {
  db().attendance.push(mark(), mark({ id: otherID, studentId: 3, teamId: '2', date: '2026-10-06' }), mark({ id: 'old-course', studentId: 4, courseId: '2' }));
  const token = await login('inspektor2');
  const query = '/attendance?studentId=2&course=2&team=1&subject=' + encodeURIComponent('cinayət hüququ') + '&date=2026-10-05';
  const reply = await call(query, { token });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(reply.json.map((row) => row.id), [ID]);
  const byCourse = await call('/attendance?course=2', { token });
  assert.deepEqual(new Set(byCourse.json.map((row) => row.id)), new Set([ID, otherID, 'old-course']));
  const ownHistory = await call('/attendance?course=3', { token: await login('inspektor3') });
  assert.ok(Array.isArray(ownHistory.json));
});

test('attendance visibility follows record course, current cadet assignment, teacher ownership and subject', () => {
  const admin = getViewerAccess(db(), 'admin-1'), inspector = getViewerAccess(db(), 'insp-3'), teacher = getViewerAccess(db(), 't-rauf');
  assert.equal(canViewAttendance(admin, {}, null), true);
  assert.equal(canViewAttendance(inspector, mark({ courseId: '2' }), db().students.find((item) => item.id === 4)), true);
  assert.equal(canViewAttendance(inspector, mark(), null), false);
  assert.equal(canViewAttendance(teacher, mark({ subject: '' }), null), false);
  assert.equal(canViewAttendance(teacher, mark({ date: '2025-01-01' }), null), true);
  assert.equal(canViewAttendance(teacher, mark({ date: '2025-01-01', createdById: 'other' }), null), false);
});

test('resubmitting an unlocked imported mark reuses its ID and locks it without adding a duplicate', async () => {
  db().attendance.push(mark());
  const reply = await call('/attendance', { method: 'POST', token: await login('raliyev'), body: { studentId: 2, status: 'xəstə', subject: 'Cinayət hüququ', date: '2026-10-05', lessonType: 'Seminar' } });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.id, ID);
  assert.equal(db().attendance.length, 1);
  assert.equal(db().attendance[0].status, 'xəstə');
  assert.ok(db().attendance[0].lockedAt);
});
