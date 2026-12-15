import assert from 'node:assert/strict';
import { register } from 'node:module';
import { after, beforeEach, test } from 'node:test';
register('./fault-db-hooks.mjs', import.meta.url);
const { setBeforeWrite, setDatabaseFault } = await import('./fault-database.mjs');
const { db, startApp, stopApp } = await import('./helpers.mjs');
const students = await import('../../dist/services/students.js');
const clubs = await import('../../dist/services/clubs.js');
const { updateSettings } = await import('../../dist/services/settingsService.js');
const { getAdminOverview } = await import('../../dist/services/adminOverview.js');
const { promoteCourses } = await import('../../dist/services/promotion.js');
const { createAttendance } = await import('../../dist/services/attendance.js');
const { auditTrail } = await import('../../dist/services/auditLog.js');
beforeEach(() => { setBeforeWrite(null); setDatabaseFault(null); return startApp(); }); after(stopApp);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, setHeader() {} });
const req = (body = {}, params = {}, actor = 'admin-1') => ({ teacher: db().teachers[actor], body, params, query: {}, method: 'POST', headers: {}, socket: {} });

test('student services preserve fallback platoons and enforce missing-note and restricted-field guards', async () => {
  db().courseLifecycle.teamsByCourse = {}; db().students = [];
  const meta = response(); await students.getStudentsMeta(req(), meta); assert.equal(meta.statusCode, 200);
  assert.ok(meta.body.teamsByCourse.every((row) => row.teams.includes(1)));
  await startApp();
  for (const [handler, request, expected] of [
    [students.listStudentNotes, req({}, { id: '999' }), 404],
    [students.updateStudent, req({ kafedra: 'Other' }, { id: '1' }), 403],
    [students.bulkDeleteStudents, req({ ids: [999] }, {}, 't-rauf'), 403],
  ]) {
    const before = structuredClone(db()); const res = response(); await handler(request, res); assert.equal(res.statusCode, expected); assert.deepEqual(db(), before);
  }
});

test('student editing and graduate restoration report records removed by an earlier writer', async () => {
  setBeforeWrite((state) => { state.students = state.students.filter((student) => student.id !== 1); });
  const edited = response(); await students.updateStudent(req({ name: 'Changed' }, { id: '1' }), edited); assert.equal(edited.statusCode, 404);
  db().archivedStudents = [{ id: 99, archiveId: 'archive-gone', name: 'Archived', surname: 'Cadet', course: 2, team: 1, studentNumber: 'AZ20999' }];
  setBeforeWrite((state) => { state.archivedStudents = []; });
  const restored = response(); await students.restoreArchivedStudent(req({ course: 2, team: 1 }, { id: 'archive-gone' }), restored);
  assert.equal(restored.statusCode, 404); assert.ok(!db().students.some((student) => student.id === 99));
});

test('club input validates its capacity, entry score and membership existence at the service boundary', async () => {
  const invalid = response(); await clubs.createClub(req({ name: 'Test club', capacity: 0 }), invalid); assert.equal(invalid.statusCode, 400);
  db().clubs = [{ id: 'club', name: 'Test club', capacity: 10, courses: [], members: [] }];
  const score = response(); await clubs.addClubMember(req({ studentId: 1, entryScore: 10.55 }, { id: 'club' }), score); assert.equal(score.statusCode, 400);
  const missing = response(); await clubs.removeClubMember(req({}, { id: 'club', studentId: '1' }), missing); assert.equal(missing.statusCode, 404); assert.equal(db().clubs[0].members.length, 0);
});

test('settings reject impossible promotion dates and administrative overview shows recent security events', async () => {
  const before = structuredClone(db()); const res = response(); await updateSettings(req({ lifecycle: { promotionMonth: 2, promotionDay: 30 } }), res);
  assert.equal(res.statusCode, 400); assert.deepEqual(db(), before);
  db().auditLog = [{ at: new Date().toISOString(), path: '/api/security', action: 'Test event', target: 'Account' }];
  const overview = response(); getAdminOverview(req(), overview); assert.equal(overview.body.security[0].action, 'Test event');
});

test('promotion rechecks the year and inspector list under its write', async () => {
  const year = new Date().getFullYear();
  for (const changed of ['year', 'inspector']) {
    await startApp(); db().courseLifecycle.lastPromotionYear = year - 1;
    setBeforeWrite((state) => { if (changed === 'year') state.courseLifecycle.lastPromotionYear = year; else state.teachers.newInspector = { id: 'newInspector', isInspector: true, name: 'New', assignedCourses: [] }; });
    const res = response(); await promoteCourses(req({ year, backup: false, inspectors: { 'insp-2': 'follow', 'insp-3': 'stay' } }), res);
    assert.equal(res.statusCode, 409, JSON.stringify(res.body)); assert.equal(db().students[0].course, 2);
  }
});

test('attendance creation repairs a legacy collection removed before the write', async () => {
  setBeforeWrite((state) => { state.attendance = undefined; });
  const res = response(); await createAttendance(req({ studentId: 2, subject: 'Cinayət hüququ', date: '2026-10-05', status: 'iştirak edir', lessonType: 'Seminar' }, {}, 't-rauf'), res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body)); assert.equal(db().attendance.length, 1); assert.equal(db().attendance[0].studentId, 2);
});

test('audit middleware tolerates unavailable storage during preparation and after a response finishes', (context) => {
  const errors = []; context.mock.method(console, 'error', (...args) => errors.push(args[0]));
  const request = { ...req({ studentId: 1, subject: 'Cinayət hüququ', grade: 8 }), originalUrl: '/api/grades', url: '/api/grades' };
  let next = 0; let finish; const res = { ...response(), on(event, callback) { finish = callback; } };
  setDatabaseFault(new Error('storage unavailable')); auditTrail(request, res, () => next++); setDatabaseFault(null);
  assert.equal(next, 1); assert.ok(errors.includes('Audit prepare error:'));
  auditTrail(request, res, () => next++); setDatabaseFault(new Error('storage unavailable'));
  try { finish(); } finally { setDatabaseFault(null); }
  assert.equal(next, 2); assert.ok(errors.includes('Audit entry error:')); assert.equal(db().auditLog.length, 0);
});
