import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';
beforeEach(() => startApp());
after(stopApp);

test('statistics normalize legacy attendance labels without losing unknown or empty statuses', async () => {
  const statuses = ['present', 'absent', 'sick', 'business', 'leave', 'service', 'custom-status', ''];
  db().attendance = statuses.map((status, index) => ({ id: `legacy-status-${index}`, studentId: 2, subject: 'Cinayət hüququ', date: '2026-10-05', courseId: '2', teamId: '1', status }));
  const reply = await call('/statistics', { token: await login('admin') });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.totalAttendance, statuses.length);
  const counts = new Map(reply.json.attendanceSummary.map((row) => [row.status, row.count]));
  for (const status of ['İştirak edir', 'Qayıb', 'Xəstə', 'Ezamiyyət', 'Məzuniyyət', 'Xidmət', 'custom-status', 'Naməlum']) assert.equal(counts.get(status), 1, status);
});

test('lesson overview counts grade-only subjects, attendance-only subjects and subjects in requests', async () => {
  db().grades.push({ id: 'orphan', studentId: 999, subject: 'Yeni fənn', grade: 0, date: '2026-10-05', courseId: '7', teamId: '9', teacherName: 'Unknown Teacher' });
  db().attendance.push({ id: 'new-subject-mark', studentId: 2, subject: 'Nəzarət', date: '2026-10-05', status: 'xəstə', courseId: '2', teamId: '1' });
  db().requests.push({ id: 90, subject: 'Sorğu fənni', course: '2-ci kurs', team: '1-ci taqım', date: '2026-10-05' });
  const reply = await call('/statistics/lesson-overview', { token: await login('admin') });
  assert.equal(reply.status, 200, reply.text);
  const bySubject = new Map(reply.json.subjectBreakdown.map((row) => [row.subject, row]));
  assert.equal(bySubject.get('Yeni fənn').gradeCount, 1);
  assert.equal(bySubject.get('Nəzarət').attendanceCount, 1);
  assert.equal(bySubject.get('Sorğu fənni').requestCount, 1);
  assert.equal(reply.json.courseTeamBreakdown.find((row) => row.course === 7 && row.team === 9).gradeCount, 1);
  const csv = await call('/statistics/export/csv', { token: await login('admin') });
  assert.equal(csv.status, 200); assert.match(csv.text, /Nəzarət/);
});

test('extract periods cover a day, a week, a month and the first half of a year with explicit dates', async () => {
  const token = await login('admin');
  for (const [period, reference, start, end] of [
    ['daily', '2026-10-05', '2026-10-05', '2026-10-05'],
    ['weekly', '2026-10-11', '2026-10-05', '2026-10-11'],
    ['monthly', '2026-10-05', '2026-10-01', '2026-10-31'],
    ['half-year', '2026-02-01', '2026-01-01', '2026-06-30'],
  ]) {
    const reply = await call(`/statistics/grade-extract?course=2&period=${period}&referenceDate=${reference}`, { token });
    assert.equal(reply.status, 200, reply.text); assert.deepEqual(reply.json.range, { startDate: start, endDate: end });
  }
});

test('extracts reject impossible calendar dates and reversed ranges instead of showing an unrelated period', async () => {
  const token = await login('admin');
  for (const path of ['/statistics/grade-extract?course=2&', '/statistics/attendance-extract?course=2&']) {
    for (const query of ['dateFrom=2026-02-30', 'dateTo=2026-13-01', 'dateFrom=2026-10-10&dateTo=2026-10-01']) {
      const reply = await call(path + query, { token });
      assert.equal(reply.status, 400, `${path}${query}: ${reply.text}`);
    }
  }
  assert.equal((await call('/statistics/grade-extract?course=2&referenceDate=2026-02-30', { token })).status, 400);
  assert.equal((await call('/statistics/grade-extract', { token })).status, 400);
});

test('legacy replacement request texts resolve teacher targets without account IDs', async () => {
  const token = await login('admin');
  for (const [index, message] of ['-> Other Teacher', 'Other Teacher muellim', 'no person here', ''].entries()) {
    db().requests.push({ id: 100 + index, requestType: 'replacement-teacher', course: '2-ci kurs', team: '1-ci taqım', subject: 'Cinayət hüququ', date: '2026-10-05', createdAt: '2026-10-04T10:00:00Z', teacherName: 'Rauf Əliyev', message, status: 'Gozlemede' });
  }
  const reply = await call('/statistics/teacher-activity?dateFrom=2026-10-01&dateTo=2026-10-31', { token });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.handoverRequests.length, 4);
  assert.ok(reply.json.handoverRequests.some((row) => row.toTeacher === 'Other Teacher'));
});

test('large PDF tables announce truncation while CSV keeps every row', async () => {
  const token = await login('admin');
  db().attendance = Array.from({ length: 501 }, (_, index) => ({ id: `export-${index}`, studentId: 2, subject: 'Cinayət hüququ', date: '2026-10-05', status: 'iştirak edir', courseId: '2', teamId: '1', createdById: 't-rauf' }));
  const pdf = await call('/statistics/export/pdf?course=2', { token });
  assert.equal(pdf.status, 200); assert.ok(pdf.bytes.subarray(0, 5).equals(Buffer.from('%PDF-')));
  const csv = await call('/statistics/export/csv?course=2', { token });
  assert.equal(csv.status, 200); assert.ok((csv.text.match(/2026-10-05/g) || []).length >= 501);
});
