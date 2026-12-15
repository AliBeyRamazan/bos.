import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { G, call, db, gradeKey, login, startApp, stopApp } from './helpers.mjs';

beforeEach(async () => {
  await startApp();
});

after(stopApp);

test('an inspector sees only their course: lessons, cadets, grades of every subject', async () => {
  const token = await login('inspektor2');
  const lessons = (await call('/schedule', { token })).json;
  assert.ok(lessons.length > 0);
  assert.ok(lessons.every((item) => Number(item.course) === 2));

  const students = (await call('/students', { token })).json;
  assert.deepEqual(students.map((item) => item.id).sort(), [1, 2, 3]);

  const grades = (await call('/grades', { token })).json.map((item) => gradeKey(item.id)).sort();
  // g-old was given in course 2 (the cadet is in course 3 now); g-3 belongs to course 3.
  assert.deepEqual(grades, ['g-1', 'g-2', 'g-old']);
});

test('an inspector and the admin read the journal and write nothing in it', async () => {
  for (const who of ['inspektor2', 'admin']) {
    const token = await login(who);
    const refused = [
      await call('/grades', { method: 'POST', token, body: { studentId: 3, grade: 10, subject: 'Kriminalistika', date: '2026-10-08' } }),
      await call(`/grades/${G['g-1']}`, { method: 'PUT', token, body: { grade: 4 } }),
      await call(`/grades/${G['g-2']}`, { method: 'DELETE', token }),
      await call('/attendance', { method: 'POST', token, body: { studentId: 1, status: 'qayıb', subject: 'Cinayət hüququ', date: '2026-10-05' } }),
      await call('/journal/lesson', { method: 'POST', token, body: { subject: 'Cinayət hüququ', date: '2026-10-05', lessonKind: 'seminar', entries: [{ studentId: 1, status: 'qayıb', grade: null }] } }),
    ];
    assert.deepEqual(refused.map((response) => response.status), [403, 403, 403, 403, 403], who);
    assert.match(refused[0].json.error.message ?? refused[0].json.error, /yalnız dərsin müəllimi/);
    assert.equal(db().grades.find((item) => item.id === G['g-1']).grade, 8);
    assert.equal((await call('/grades?course=2', { token })).status, 200, 'reading stays open');
  }
});

test('an inspector cannot touch another course', async () => {
  const token = await login('inspektor2');
  assert.equal((await call('/grades', { method: 'POST', token, body: { studentId: 4, grade: 5, subject: 'Kriminalistika', date: '2026-10-05' } })).status, 403);
  assert.equal((await call(`/grades/${G['g-3']}`, { method: 'PUT', token, body: { grade: 1 } })).status, 403);
  assert.equal((await call(`/grades/${G['g-3']}`, { method: 'DELETE', token })).status, 403);
  assert.equal((await call('/students/4', { method: 'DELETE', token })).status, 403);
  assert.equal((await call('/students', { method: 'POST', token, body: { name: 'Test', surname: 'Kursant', course: 3, team: 1, studentNumber: 'X-1' } })).status, 403);
  assert.equal((await call('/schedule', { method: 'POST', token, body: { course: 3, team: 1, date: '2026-10-09', startTime: '09:00', endTime: '10:00', teacher: 'Elvin Məmmədov', subject: 'Kriminalistika' } })).status, 403);
  assert.equal((await call('/schedule/course/3', { method: 'DELETE', token })).status, 403);
  assert.equal((await call('/students/4/profile', { token })).status, 404);
});

test('an inspector manages the lessons of the course; cadets and platoons are leadership\'s (İdarəetmə)', async () => {
  const token = await login('inspektor2');
  // The owner's decision: inspectors have no İdarəetmə, so no cadet or platoon is added, changed or moved by them.
  assert.equal((await call('/students', { method: 'POST', token, body: { name: 'Yeni', surname: 'Kursant', course: 2, team: 2, studentNumber: 'AZ77701' } })).status, 403);
  assert.equal((await call('/students/1', { method: 'PUT', token, body: { team: 2 } })).status, 403);
  assert.equal((await call('/students/1', { method: 'DELETE', token })).status, 403);
  assert.equal((await call('/students/move', { method: 'POST', token, body: { ids: [1], course: 2, team: 2 } })).status, 403);
  assert.equal((await call('/students/teams', { method: 'POST', token, body: { course: 2, team: 5 } })).status, 403);
  assert.equal(db().students.find((student) => student.id === 1).team, 1);
  const team = await call('/students/teams', { method: 'POST', token: await login('admin'), body: { course: 2, team: 5 } });
  assert.equal(team.status, 200, team.text);

  const lesson = await call('/schedule', { method: 'POST', token, body: { course: 2, team: 5, date: '2026-10-09', startTime: '09:00', endTime: '10:00', teacher: 'Elvin Məmmədov', subject: 'Kriminalistika' } });
  assert.equal(lesson.status, 201, lesson.text);
  assert.equal(lesson.json.teacherMatched, true);
  const unknownTeacher = await call('/schedule', { method: 'POST', token, body: { course: 2, team: 5, date: '2026-10-10', startTime: '09:00', endTime: '10:00', teacher: 'Elvin Mammadov', subject: 'Kriminalistika' } });
  assert.equal(unknownTeacher.json.teacherMatched, false, 'a misspelt name matches no account');

  // Promotion and the account/catalogue screens stay with admins.
  assert.equal((await call('/students/promote', { method: 'POST', token })).status, 403);
  assert.equal((await call('/admin/teachers', { token })).status, 403);
  assert.equal((await call('/admin/subjects', { method: 'POST', token, body: { name: 'Yeni fənn', kafedra: 'General', code: 'YF-1' } })).status, 403);
});

test('an inspector approves teacher requests of the course only, and does not file any', async () => {
  const rauf = await login('raliyev');
  const request = await call('/requests', {
    method: 'POST',
    token: rauf,
    body: { teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: 'Cinayət hüququ', date: '2026-10-05', message: 'Qiymətə düzəliş lazımdır', requestType: 'grade-edit' },
  });
  assert.equal(request.status, 201, request.text);
  db().grades.find((item) => item.id === G['g-1']).lockedAt = new Date().toISOString();

  const inspector3 = await login('inspektor3');
  assert.equal((await call('/requests', { token: inspector3 })).json.length, 0, 'course 3 inspector does not see it');
  assert.equal((await call(`/requests/${request.json.id}`, { method: 'PUT', token: inspector3, body: { status: 'Tesdiqlendi' } })).status, 403);

  const inspector2 = await login('inspektor2');
  const summary = await call('/requests/summary', { token: inspector2 });
  assert.equal(summary.json.total, 1);
  const approved = await call(`/requests/${request.json.id}`, { method: 'PUT', token: inspector2, body: { status: 'Tesdiqlendi' } });
  assert.equal(approved.status, 200, approved.text);
  assert.equal(approved.json.unlockedGradeCount, 1);
  assert.ok(!db().grades.find((item) => item.id === G['g-1']).lockedAt, 'grade unlocked for the teacher');

  const own = await call('/requests', { method: 'POST', token: inspector2, body: { teacherName: 'Rauf Əliyev', course: '2-ci kurs', team: 'Taqim 1', subject: 'Cinayət hüququ', date: '2026-10-05', message: 'Inspektor sorğusu', requestType: 'grade-edit' } });
  assert.equal(own.status, 403);
});

test('an inspector sees statistics and a cadet\'s full history only for the course', async () => {
  const inspector3 = await login('inspektor3');
  const profile = await call('/students/4/profile', { token: inspector3 });
  assert.equal(profile.status, 200, profile.text);
  // The 2nd-course grade stays in the cadet's history after promotion to course 3.
  assert.deepEqual(profile.json.grades.map((item) => gradeKey(item.id)).sort(), ['g-3', 'g-old']);
  assert.deepEqual(profile.json.courseSummary.map((item) => item.course), [2, 3]);

  const stats = await call('/statistics', { token: inspector3 });
  assert.equal(stats.status, 200, stats.text);
  assert.equal(stats.json.totalStudents, 1);

  const teacherActivity = await call('/statistics/teacher-activity', { token: inspector3 });
  assert.equal(teacherActivity.status, 200);
  assert.ok(teacherActivity.json.lessonActivities.every((item) => Number(item.course) === 3));
});
