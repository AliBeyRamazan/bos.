import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { G, call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

test('a deleted cadet goes to the archive with grades and can be restored', async () => {
  const admin = await login('admin');
  const removed = await call('/students/1', { method: 'DELETE', token: admin });
  assert.equal(removed.status, 200, removed.text);
  assert.equal(db().students.some((item) => item.id === 1), false);
  assert.equal(db().grades.some((item) => item.id === G['g-1']), false);

  const list = await call('/archive/deleted', { token: admin });
  assert.equal(list.status, 200, list.text);
  assert.equal(list.json.length, 1);
  assert.equal(list.json[0].kind, 'student');
  assert.equal(list.json[0].counts.grades, 1);
  assert.equal(list.json[0].data, undefined, 'the list carries summaries only');

  const detail = await call(`/archive/deleted/${list.json[0].id}`, { token: admin });
  assert.equal(detail.json.data.grades[0].id, G['g-1']);

  const restored = await call(`/archive/deleted/${list.json[0].id}/restore`, { method: 'POST', token: admin });
  assert.equal(restored.status, 200, restored.text);
  assert.ok(db().students.some((item) => item.id === 1));
  assert.ok(db().grades.some((item) => item.id === G['g-1']));
  assert.equal((await call('/archive/deleted', { token: admin })).json.length, 0);
});

test('a restored cadet whose id was reused gets a new id and keeps the grades', async () => {
  const admin = await login('admin');
  await call('/students/2', { method: 'DELETE', token: admin });
  db().grades.push({ id: 'g-2b', studentId: 2, grade: 5, subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1' });
  const entryId = db().deletedArchive[0].id;
  // Grade g-2b now belongs to nobody; a new cadet takes id 2 meanwhile.
  db().grades = db().grades.filter((item) => item.id !== 'g-2b');
  db().students.push({ id: 2, name: 'Başqa', surname: 'Kursant', course: 2, team: 2, studentNumber: 'AZ99999' });
  db().deletedArchive[0].data.grades.push({ id: 'g-2c', studentId: 2, grade: 6, subject: 'Cinayət hüququ', date: '2026-10-06', courseId: '2', teamId: '1' });

  const restored = await call(`/archive/deleted/${entryId}/restore`, { method: 'POST', token: admin });
  assert.equal(restored.status, 200, restored.text);
  const murad = db().students.find((item) => item.studentNumber === 'AZ20002');
  assert.notEqual(murad.id, 2);
  assert.equal(db().grades.find((item) => item.id === 'g-2c').studentId, murad.id);
});

test('restore refuses a duplicate cadet number', async () => {
  const admin = await login('admin');
  await call('/students/1', { method: 'DELETE', token: admin });
  const entryId = db().deletedArchive[0].id;
  const again = await call('/students', { method: 'POST', token: admin, body: { name: 'Tural', surname: 'Rzayev', course: 2, team: 1, studentNumber: 'AZ20001' } });
  assert.equal(again.status, 201, again.text);
  const restored = await call(`/archive/deleted/${entryId}/restore`, { method: 'POST', token: admin });
  assert.equal(restored.status, 409);
  assert.match(restored.json.error.message, /AZ20001/);
});

test('deleting a team archives its cadets, grades and lessons; restore brings the team back', async () => {
  const admin = await login('admin');
  const response = await call('/students/teams/2/1', { method: 'DELETE', token: admin });
  assert.equal(response.status, 200, response.text);
  assert.equal(db().students.filter((item) => item.course === 2 && item.team === 1).length, 0);
  assert.equal(db().schedule.filter((item) => item.course === 2 && item.team === 1).length, 0);
  const entry = db().deletedArchive[0];
  assert.equal(entry.kind, 'team');
  assert.equal(entry.counts.students, 2);
  assert.equal(entry.counts.schedule, 3);

  const restored = await call(`/archive/deleted/${entry.id}/restore`, { method: 'POST', token: admin });
  assert.equal(restored.status, 200, restored.text);
  assert.equal(db().students.filter((item) => item.course === 2 && item.team === 1).length, 2);
  assert.equal(db().schedule.filter((item) => item.course === 2 && item.team === 1).length, 3);
  assert.ok(db().courseLifecycle.teamsByCourse['2'].includes(1));
});

test('deleting a subject archives its lessons, grades and attendance', async () => {
  const admin = await login('admin');
  const response = await call('/admin/subjects/s-kr', { method: 'DELETE', token: admin });
  assert.equal(response.status, 200, response.text);
  assert.equal(db().grades.some((item) => item.subject === 'Kriminalistika'), false);
  assert.equal(db().schedule.some((item) => item.subject === 'Kriminalistika'), false);
  const entry = db().deletedArchive[0];
  assert.equal(entry.kind, 'subject');
  assert.equal(entry.counts.grades, 1);
  assert.equal(entry.counts.schedule, 2);

  const restored = await call(`/archive/deleted/${entry.id}/restore`, { method: 'POST', token: admin });
  assert.equal(restored.status, 200, restored.text);
  assert.ok(db().subjects.some((item) => item.id === 's-kr'));
  assert.ok(db().grades.some((item) => item.id === G['g-3']));
  assert.deepEqual(db().teachers['t-elvin'].assignedSubjectIds, ['s-kr'], 'teacher link restored');
  assert.equal(db().deletedSubjectKeys.includes('kriminalistika'), false);
});

test('deleting a kafedra archives it with its subjects; restore reattaches teachers', async () => {
  const admin = await login('admin');
  const response = await call('/admin/kafedras/k-kr', { method: 'DELETE', token: admin });
  assert.equal(response.status, 200, response.text);
  assert.equal(db().subjects.some((item) => item.kafedra === 'Kriminalistika kafedrası'), false);
  const entry = db().deletedArchive[0];
  assert.equal(entry.kind, 'kafedra');

  const restored = await call(`/archive/deleted/${entry.id}/restore`, { method: 'POST', token: admin });
  assert.equal(restored.status, 200, restored.text);
  assert.ok(db().kafedras.some((item) => item.name === 'Kriminalistika kafedrası'));
  assert.ok(db().subjects.some((item) => item.id === 's-kr'));
});

test('an inspector sees and restores only archive entries of the course', async () => {
  const admin = await login('admin');
  await call('/students/4', { method: 'DELETE', token: admin });
  await call('/students/3', { method: 'DELETE', token: admin });
  await call('/admin/subjects/s-kr', { method: 'DELETE', token: admin });
  const inspector2 = await login('inspektor2');
  const visible = (await call('/archive/deleted', { token: inspector2 })).json;
  assert.deepEqual(visible.map((item) => item.kind), ['student']);
  assert.match(visible[0].title, /Qasımov Orxan/);
  const course3Entry = db().deletedArchive.find((item) => item.title.includes('Kərimov'));
  assert.equal((await call(`/archive/deleted/${course3Entry.id}/restore`, { method: 'POST', token: inspector2 })).status, 404);
  assert.equal((await call(`/archive/deleted/${visible[0].id}/restore`, { method: 'POST', token: inspector2 })).status, 200);
});

test('renaming a subject updates requests and archived records too', async () => {
  const admin = await login('admin');
  const rauf = await login('raliyev');
  await call('/requests', { method: 'POST', token: rauf, body: { teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: 'Cinayət hüququ', date: '2026-10-05', message: 'Qiymətə düzəliş', requestType: 'grade-edit' } });
  await call('/students/2', { method: 'DELETE', token: admin });
  db().deletedArchive[0].data.grades.push({ id: 'g-x', studentId: 2, grade: 7, subject: 'Cinayət hüququ', date: '2026-10-05' });
  db().archivedStudents.push({ id: 900, name: 'Məzun', surname: 'Kursant', course: 4, team: 1, studentNumber: 'M-1', academicArchive: { grades: [{ id: 'm-g', studentId: 900, grade: 9, subject: 'Cinayət hüququ' }], attendance: [] } });

  const renamed = await call('/admin/subjects/s-ch', { method: 'PUT', token: admin, body: { name: 'Cinayət hüququ (ümumi)', kafedra: 'Cinayət hüququ kafedrası', code: 'CH-1' } });
  assert.equal(renamed.status, 200, renamed.text);
  assert.equal(db().requests[0].subject, 'Cinayət hüququ (ümumi)');
  assert.equal(db().deletedArchive[0].data.grades.find((item) => item.id === 'g-x').subject, 'Cinayət hüququ (ümumi)');
  assert.equal(db().archivedStudents[0].academicArchive.grades[0].subject, 'Cinayət hüququ (ümumi)');
  assert.ok(db().schedule.filter((item) => item.subject === 'Cinayət hüququ (ümumi)').length >= 4);
});

test('promotion keeps every grade: graduates carry them into the graduate archive', async () => {
  const admin = await login('admin');
  db().students.push({ id: 5, name: 'Son', surname: 'Kurs', course: 4, team: 1, studentNumber: 'AZ40001' });
  db().grades.push({ id: 'g-4th', studentId: 5, grade: 8, subject: 'Kriminalistika', date: '2026-05-05', courseId: '4', teamId: '1' });
  db().grades.push({ id: 'g-1st', studentId: 5, grade: 6, subject: 'Kriminalistika', date: '2023-05-05', courseId: '1', teamId: '1' });
  db().courseLifecycle.lastPromotionYear = new Date().getFullYear() - 1;
  const promoted = await call('/students/promote', { method: 'POST', token: admin, body: { year: new Date().getFullYear(), inspectors: { 'insp-2': 'stay', 'insp-3': 'stay' } } });
  assert.equal(promoted.status, 200, promoted.text);
  const graduate = db().archivedStudents.find((item) => item.studentNumber === 'AZ40001');
  assert.deepEqual(graduate.academicArchive.grades.map((item) => item.id).sort(), ['g-1st', 'g-4th']);
  assert.equal(db().students.find((item) => item.id === 1).course, 3);
  assert.ok(db().grades.some((item) => item.id === G['g-1'] && item.courseId === '2'), 'course-2 grade kept with its course');
});
