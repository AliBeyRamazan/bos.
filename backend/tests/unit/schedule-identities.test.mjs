import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, seedState, startApp, stopApp } from './helpers.mjs';
import { linkScheduleTeachers, teachersOfScheduleRow } from '../../dist/services/scheduleTeachers.js';

beforeEach(async () => { await startApp(); });
after(stopApp);

test('migration stores co-teacher IDs once and a reused name never inherits linked lessons', async () => {
  assert.deepEqual(db().schedule.find((row) => row.id === 'l-5').teacherIds.sort(), ['t-elvin', 't-rauf']);
  assert.equal(linkScheduleTeachers(db()), false, 'migration is idempotent');
  const admin = await login('admin');
  assert.equal((await call('/admin/teachers/t-rauf', { method: 'PUT', token: admin, body: { name: 'Yeni', surname: 'Soyadlı' } })).status, 200);
  const reused = await call('/admin/teachers', { method: 'POST', token: admin,
    body: { username: 'AZ99120', password: 'Yeni-2026', name: 'Rauf', surname: 'Əliyev', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası' } });
  assert.equal(reused.status, 201, reused.text);
  // Even an old or imported display label cannot override an existing ID.
  db().schedule.find((row) => row.id === 'l-1').teacher = 'Rauf Əliyev';
  linkScheduleTeachers(db());
  assert.deepEqual((await call('/schedule', { token: await login('AZ99120', 'Yeni-2026') })).json, []);
  const own = (await call('/schedule', { token: await login('raliyev') })).json;
  assert.deepEqual(own.map((row) => row.id).sort(), ['l-1', 'l-2', 'l-5']);
});

test('an explicit account ID determines ownership even if the submitted display name is different', async () => {
  const admin = await login('admin');
  const created = await call('/schedule', { method: 'POST', token: admin, body: {
    course: 2, team: 1, date: '2026-10-08', startTime: '11:00', endTime: '12:20', subject: 'Cinayət hüququ', teacher: 'Elvin Məmmədov', teacherIds: ['t-rauf'],
  } });
  assert.equal(created.status, 201, created.text);
  assert.deepEqual(created.json.teacherIds, ['t-rauf']);
  assert.equal(created.json.teacher, 'Rauf Əliyev');
  const elvin = (await call('/schedule', { token: await login('emammadov') })).json;
  assert.ok(!elvin.some((row) => row.id === created.json.id));
  const before = structuredClone(db().schedule.find((row) => row.id === created.json.id));
  const invalid = await call(`/schedule/${created.json.id}`, { method: 'PUT', token: admin, body: { teacherIds: ['absent'], room: '999' } });
  assert.equal(invalid.status, 400, invalid.text);
  assert.deepEqual(db().schedule.find((row) => row.id === created.json.id), before, 'invalid identity cannot partially edit a lesson');
  assert.equal((await call(`/schedule/${created.json.id}`, { method: 'PUT', token: await login('emammadov'), body: { teacherIds: ['t-elvin'] } })).status, 403);
});

test('unresolved co-teachers link after account import without rebinding the already linked person', async () => {
  const row = { id: 'later', course: 2, team: 1, date: '2026-10-08', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev / Yeni Müəllim' };
  db().schedule.push(row);
  linkScheduleTeachers(db());
  assert.deepEqual(row.teacherIds, ['t-rauf']);
  assert.equal(row.unresolvedTeacherNames.length, 1);
  const admin = await login('admin');
  const created = await call('/admin/teachers', { method: 'POST', token: admin, body: {
    username: 'AZ99121', password: 'Yeni-2026', name: 'Yeni', surname: 'Müəllim', title: 'Müəllim', kafedra: 'Cinayət hüququ kafedrası',
  } });
  assert.equal(created.status, 201, created.text);
  assert.deepEqual(row.teacherIds.sort(), [created.json.id, 't-rauf'].sort());
  assert.deepEqual(row.unresolvedTeacherNames, []);
  delete db().teachers['t-rauf'];
  db().teachers['another-id'] = { ...seedState().teachers['t-rauf'], id: 'another-id' };
  linkScheduleTeachers(db());
  assert.ok(!row.teacherIds.includes('another-id'), 'deletion and recreation cannot inherit lessons');
});

test('legacy duplicate names are left unresolved and explicit empty assignments stay empty', async () => {
  const state = seedState();
  state.teachers.duplicate = { ...state.teachers['t-rauf'], id: 'duplicate' };
  await startApp(state);
  const row = db().schedule.find((item) => item.id === 'l-1');
  assert.deepEqual(row.teacherIds, []);
  assert.ok(row.unresolvedTeacherNames.length);
  const explicit = { teacher: 'Elvin Məmmədov', teacherIds: [] };
  linkScheduleTeachers(db(), [explicit]);
  assert.deepEqual(explicit.teacherIds, []);
});

test('lessons in the deleted archive migrate too and keep their account through renaming', async () => {
  const state = seedState();
  state.deletedArchive = [{ data: { schedule: [{ id: 'archived-lesson', teacher: 'Rauf Əliyev' }] } }];
  await startApp(state);
  const row = db().deletedArchive[0].data.schedule[0];
  assert.deepEqual(row.teacherIds, ['t-rauf']);
  const response = await call('/admin/teachers/t-rauf', { method: 'PUT', token: await login('admin'), body: { name: 'Yeni', surname: 'Soyadlı' } });
  assert.equal(response.status, 200, response.text);
  assert.deepEqual(row.teacherIds, ['t-rauf']);
  assert.equal(row.teacher, 'Yeni Soyadlı');
});

test('editing another field of a co-taught hand-over preserves its IDs and the rejection restores them', async () => {
  const admin = await login('admin');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86400_000));
  const lesson = await call('/schedule', { method: 'POST', token: admin, body: {
    course: 2, team: 1, date: day, startTime: '09:00', endTime: '10:20', subject: 'Cinayət hüququ', teacher: 'Müəllimlər seçilib', teacherIds: ['t-rauf', 't-elvin'], lessonKind: 'seminar',
  } });
  assert.equal(lesson.status, 201, lesson.text);
  const request = await call('/requests', { method: 'POST', token: await login('raliyev'), body: {
    teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqım 1', subject: 'Cinayət hüququ', date: day,
    lessonId: lesson.json.id, message: 'Sınaq üçün dərsin təhvili', requestType: 'replacement-teacher', targetTeacherId: 't-rauf-e',
  } });
  assert.equal(request.status, 201, request.text);
  const get = () => db().schedule.find((row) => row.id === lesson.json.id);
  assert.deepEqual([...get().teacherIds].sort(), ['t-elvin', 't-rauf-e']);
  const edited = await call(`/schedule/${lesson.json.id}`, { method: 'PUT', token: admin, body: { teacher: get().teacher, teacherIds: [...get().teacherIds], room: '205', topic: 'Yeni mövzu' } });
  assert.equal(edited.status, 200, edited.text);
  assert.equal(get().replacementRequestId, String(request.json.id));
  assert.deepEqual([...get().replacedTeacherIds].sort(), ['t-elvin', 't-rauf']);
  const rejected = await call(`/requests/${request.json.id}`, { method: 'PUT', token: admin, body: { status: 'Reddedildi' } });
  assert.equal(rejected.status, 200, rejected.text);
  assert.deepEqual([...get().teacherIds].sort(), ['t-elvin', 't-rauf']);
  assert.equal(get().room, '205');
  assert.equal(get().replacementRequestId, undefined);
});

test('inherited object keys cannot be accepted as teacher accounts or change an existing lesson', async () => {
  assert.deepEqual(teachersOfScheduleRow(db(), { teacher: 'Rauf Əliyev', teacherIds: ['__proto__', 'constructor', 'toString'] }), []);
  const admin = await login('admin');
  const createBody = { course: 2, team: 1, date: '2026-10-08', startTime: '11:00', endTime: '12:20', subject: 'Cinayət hüququ', teacher: 'Rauf Əliyev', teacherIds: ['t-rauf'] };
  const created = await call('/schedule', { method: 'POST', token: admin, body: createBody });
  assert.equal(created.status, 201, created.text);
  const before = structuredClone(db().schedule);
  for (const id of ['__proto__', 'constructor', 'toString']) {
    const invalid = await call('/schedule', { method: 'POST', token: admin, body: { ...createBody, teacherIds: [id] } });
    assert.equal(invalid.status, 400, `${id} must not resolve to a teacher account`);
    const edit = await call(`/schedule/${created.json.id}`, { method: 'PUT', token: admin, body: { teacherIds: [id], room: '999' } });
    assert.equal(edit.status, 400, edit.text);
    assert.deepEqual(db().schedule, before);
  }
});
