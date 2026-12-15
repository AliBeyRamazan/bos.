import assert from 'node:assert/strict';
import { register } from 'node:module';
import { after, beforeEach, test } from 'node:test';
register('./fault-db-hooks.mjs', import.meta.url);
const { setBeforeWrite } = await import('./fault-database.mjs');
const { db, startApp, stopApp } = await import('./helpers.mjs');
const requests = await import('../../dist/services/requests.js');
beforeEach(() => { setBeforeWrite(null); return startApp(); }); after(stopApp);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, send() { return this; } });
const subject = 'Cinayət hüququ';
const item = (extra = {}) => ({ id: 1, course: '2-ci kurs', team: 'Taqım 1', subject, date: '2026-10-05', status: 'Gozlemede', requestType: 'grade-edit', teacherName: 'Rauf Əliyev', createdById: 't-rauf', createdByUsername: 'raliyev', ...extra });
const req = (actor = 'admin-1', body = { status: 'Tesdiqlendi' }) => ({ teacher: db().teachers[actor] || { id: actor }, params: { id: '1' }, body, query: {} });

// Exercise the service boundary directly as well as HTTP validation: neither a different
// teacher's lesson nor a request without an exact day may be handed over by another caller.
test('a handover of another teacher\'s lesson is refused without changing any records', async () => {
  const lesson = db().schedule.find((row) => row.id === 'l-6');
  assert.ok(lesson);
  const before = structuredClone(db());
  const res = response();
  await requests.createRequest(req('t-rauf', { ...lesson, requestType: 'replacement-teacher', lessonId: lesson.id, targetTeacherId: 't-elvin' }), res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'Bu dərs sizə aid deyil');
  assert.deepEqual(db(), before);
});

test('a handover without an exact day is refused even for the teacher\'s own subject', async () => {
  const lesson = db().schedule.find((row) => row.id === 'l-1');
  assert.ok(lesson);
  const before = structuredClone(db());
  const res = response();
  await requests.createRequest(req('t-rauf', { ...lesson, date: '', requestType: 'replacement-teacher', lessonId: lesson.id, targetTeacherId: 't-elvin' }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Əvəzetmə yalnız konkret tarixli dərs üçün ola bilər');
  assert.deepEqual(db(), before);
});

test('request deletion enforces viewer existence, inspector scope, authorship and pending status', async () => {
  db().requests = [item()];
  for (const actor of ['removed', 'insp-3', 't-elvin']) {
    const res = response(); await requests.deleteRequest(req(actor), res); assert.equal(res.statusCode, 403); assert.equal(db().requests.length, 1);
  }
  db().requests[0].status = 'Tesdiqlendi'; const answered = response(); await requests.deleteRequest(req('t-rauf'), answered);
  assert.equal(answered.statusCode, 403); assert.equal(db().requests.length, 1);
  db().teachers['t-rauf'].kafedra = ''; const noDepartment = response(); requests.listReplacementTeachers(req('t-rauf'), noDepartment); assert.equal(noDepartment.statusCode, 400);
});

test('a request answered or removed by an earlier writer is never answered again or recreated', async () => {
  for (const removed of [false, true]) {
    db().requests = [item()]; setBeforeWrite((state) => { if (removed) state.requests = []; else state.requests[0].status = 'Reddedildi'; });
    const res = response(); await requests.updateRequest(req(), res); assert.equal(res.statusCode, removed ? 404 : 409);
    assert.equal(db().requests.length, removed ? 0 : 1);
  }
  db().requests = [item()]; setBeforeWrite((state) => { state.requests = []; }); const res = response(); await requests.deleteRequest(req(), res); assert.equal(res.statusCode, 404);
});

test('an old free-work unlock request leaves regular grades locked and clears locks within the free-work note', async () => {
  db().grades[0].lockedAt = '2026-10-05T10:00:00Z';
  db().grades.push({ ...db().grades[0], id: 'free-work-legacy', note: { entryType: 'free-work', lockedAt: '2026-10-05T10:00:00Z', submittedAt: '2026-10-05T10:00:00Z' } });
  db().requests = [item({ date: 'Serbest isler' })];
  const res = response(); await requests.updateRequest(req(), res); assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.unlockedGradeCount, 1); assert.ok(db().grades[0].lockedAt);
  assert.equal(db().grades.at(-1).note.lockedAt, undefined);
});

test('an older approved handover uses linked teacher IDs when its display name is an abbreviation', async () => {
  db().schedule[0].teacher = 'Əliyev R.'; db().schedule[0].teacherIds = ['t-rauf'];
  db().requests = [item({ requestType: 'replacement-teacher', lessonId: 'l-1', targetTeacherId: 't-elvin', targetTeacherName: 'Elvin Məmmədov' })];
  const res = response(); await requests.updateRequest(req(), res); assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(db().schedule[0].teacherIds, ['t-elvin']); assert.match(db().schedule[0].teacher, /Elvin Məmmədov/); assert.equal(res.body.reassignedLessonCount, 1);
});

test('rejecting an old annotated handover restores the original teacher even without the newer request tag or teacher IDs', async () => {
  db().schedule[0].teacher = 'Elvin Məmmədov (Rauf Əliyev əvəzinə)'; db().schedule[0].replacedTeacher = 'Rauf Əliyev';
  db().requests = [item({ requestType: 'replacement-teacher', lessonId: 'l-1', targetTeacherId: 't-elvin', targetTeacherName: 'Elvin Məmmədov', pendingApplied: true })];
  const res = response(); await requests.updateRequest(req('admin-1', { status: 'Reddedildi' }), res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body)); assert.equal(db().schedule[0].teacher, 'Rauf Əliyev');
});

test('a legacy correction of a lecture without a timetable row finds its attendance cell', async () => {
  db().schedule = []; db().grades = []; db().attendance = [{ id: 'lecture', studentId: 1, courseId: '2', teamId: '1', subject, date: '2026-10-05', lessonType: 'Mühazirə', status: 'iştirak edir', lockedAt: '2026-10-05T10:00:00Z', createdById: 't-rauf' }];
  db().requests = [item({ studentId: 1, changeField: 'attendance', proposedValue: 'xəstə' })];
  const res = response(); await requests.updateRequest(req(), res); assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(db().attendance[0].status, 'xəstə'); assert.equal(db().attendance[0].lessonType, 'Mühazirə');
});
