import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { call, db, login, startApp, stopApp } from './helpers.mjs';

beforeEach(() => startApp());
after(stopApp);
const ids = (reply) => reply.json.students.map((student) => student.id);
const graduate = (extra = {}) => ({ id: 90, archiveId: 'graduate-90', name: 'Arxiv', surname: 'Kursant', studentNumber: 'AZ29990', course: 2, team: 1, graduationYear: 2025, archiveReason: 'Məzun', archivedAt: '2025-08-30T12:00:00Z', academicArchive: { grades: [], attendance: [] }, ...extra });

test('cadet search combines filters, pages after scoping, and never counts another course', async () => {
  const token = await login('inspektor2');
  const page = await call('/students/search?limit=1&offset=1', { token });
  assert.equal(page.status, 200, page.text);
  assert.equal(page.json.total, 3);
  assert.equal(page.headers.get('x-total-count'), '3');
  assert.equal(page.json.students.length, 1);
  for (const query of ['q=RZAYEV', 'name=Tural&surname=Rza', 'studentNumber=AZ20001&course=2&team=1&kafedra=General']) {
    const reply = await call('/students/search?' + query, { token });
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual(ids(reply), [1], query);
  }
  for (const query of ['course=3', 'q=Kərimov', 'name=Tural&team=2', 'studentNumber=AZ30001']) {
    assert.deepEqual(ids(await call('/students/search?' + encodeURI(query), { token })), [], query);
  }
  assert.equal((await call('/students/4/profile', { token })).status, 404);
});

test('a profile keeps previous-course grades separate and includes zero in both averages', async () => {
  db().grades.push({ id: 'previous-zero', studentId: 1, grade: 0, subject: 'Cinayət hüququ', date: '2025-10-05', courseId: '1', teamId: '2' });
  const reply = await call('/students/1/profile', { token: await login('admin') });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.student.averageGrade, 4);
  assert.deepEqual(reply.json.courseSummary, [{ course: 1, gradeCount: 1, averageGrade: 0 }, { course: 2, gradeCount: 1, averageGrade: 8 }]);
  assert.deepEqual(reply.json.gradeTable.map(({ course, averageGrade }) => ({ course, averageGrade })), [{ course: 1, averageGrade: 0 }, { course: 2, averageGrade: 8 }]);
  assert.deepEqual(reply.json.grades.map((grade) => grade.course), [2, 1]);
  const empty = await call('/students/2/profile', { token: await login('admin') });
  assert.equal(empty.json.student.averageGrade, null);
  assert.deepEqual(empty.json.courseSummary, []);
});

test('notes reject blanks and oversized text without writes and retain the author on valid saves', async () => {
  const token = await login('inspektor2');
  const before = structuredClone(db().studentNotes);
  for (const note of ['', '   ', '\n\t', 'x'.repeat(1001)]) {
    const reply = await call('/students/1/notes', { method: 'POST', token, body: { note } });
    assert.equal(reply.status, 400, `note length ${note.length}: ${reply.text}`);
    assert.deepEqual(db().studentNotes, before);
  }
  const saved = await call('/students/1/notes', { method: 'POST', token, body: { note: '  Müşahidə qeydi  ' } });
  assert.equal(saved.status, 201, saved.text);
  assert.equal(saved.json.note, 'Müşahidə qeydi');
  assert.equal(saved.json.createdById, 'insp-2');
  assert.deepEqual((await call('/students/1/notes', { token })).json.map((item) => item.id), [saved.json.id]);
  assert.equal((await call('/students/4/notes', { method: 'POST', token, body: { note: 'Başqa kurs' } })).status, 404);
  assert.equal(db().studentNotes.length, 1);
});

test('graduate search applies date, reason and year filters without exposing another course years', async () => {
  db().archivedStudents.push(graduate(), graduate({ id: 91, archiveId: 'graduate-91', course: 3, graduationYear: 2024 }), graduate({ id: 92, archiveId: 'graduate-92', graduationYear: 2023, archivedAt: 'invalid', archiveReason: 'Xaric' }));
  const token = await login('inspektor2');
  const reply = await call('/students/archive?graduationYear=2025&archiveReason=' + encodeURIComponent('Məzun') + '&archivedFrom=2025-08-30&archivedTo=2025-08-30', { token });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual(ids(reply), [90]);
  assert.deepEqual(reply.json.years, [2025, 2023]);
  assert.deepEqual(ids(await call('/students/archive?archivedFrom=2025-08-31', { token })), []);
  assert.deepEqual(ids(await call('/students/archive?archivedTo=2025-08-29', { token })), []);
  assert.equal((await call('/students/archive/graduate-91', { token })).status, 404);
  const detail = await call('/students/archive/graduate-90', { token });
  assert.equal(detail.json.student.archiveId, 'graduate-90');
  assert.deepEqual(detail.json.exams.current, []);
});

test('graduate restoration remaps a colliding cadet ID and preserves both cadets histories', async () => {
  db().archivedStudents.push(graduate({ id: 1, academicArchive: {
    grades: [{ id: 'graduate-grade', studentId: 1, grade: 0, subject: 'Cinayət hüququ', date: '2025-01-02', courseId: '1', teamId: '1' }],
    attendance: [{ id: 'graduate-mark', studentId: 1, status: 'Qayıb', subject: 'Cinayət hüququ', date: '2025-01-02' }],
  } }));
  const before = structuredClone(db().grades);
  const token = await login('inspektor2');
  const reply = await call('/students/archive/graduate-90/restore', { method: 'POST', token });
  assert.equal(reply.status, 200, reply.text);
  const restored = reply.json.student;
  assert.notEqual(restored.id, 1);
  assert.equal(restored.studentNumber, 'AZ29990');
  assert.ok(!('academicArchive' in restored));
  assert.equal(db().archivedStudents.length, 0);
  assert.deepEqual(db().grades.filter((grade) => grade.studentId === 1), before.filter((grade) => grade.studentId === 1));
  assert.equal(db().grades.find((grade) => grade.id === 'graduate-grade').studentId, restored.id);
  assert.equal(db().attendance.find((mark) => mark.id === 'graduate-mark').studentId, restored.id);
  assert.equal((await call('/students/archive/graduate-90/restore', { method: 'POST', token })).status, 404);
});

test('an archived card number already used by an active cadet refuses restoration without loss', async () => {
  db().archivedStudents.push(graduate({ studentNumber: 'AZ20001' }));
  const before = structuredClone({ active: db().students, archived: db().archivedStudents, grades: db().grades });
  const reply = await call('/students/archive/graduate-90/restore', { method: 'POST', token: await login('admin') });
  assert.equal(reply.status, 409, reply.text);
  assert.deepEqual({ active: db().students, archived: db().archivedStudents, grades: db().grades }, before);
});

test('bulk import reports invalid rows and duplicates across the batch, active list and archive; retries add none', async () => {
  db().archivedStudents.push(graduate());
  const token = await login('admin');
  const body = { course: 2, team: 1, students: [
    { name: ' Yeni ', surname: ' Kursant ', studentNumber: 'az29999' },
    { name: 'Təkrar', surname: 'Daxil', studentNumber: 'AZ29999' },
    { name: 'Aktiv', surname: 'Daxil', studentNumber: 'AZ20001' },
    { name: 'Arxiv', surname: 'Daxil', studentNumber: 'AZ29990' },
    { name: '', surname: 'Boş', studentNumber: 'AZ29998' },
    { name: 'Yanlış', surname: 'Nömrə', studentNumber: 'INVALID' },
  ] };
  const reply = await call('/students/import', { method: 'POST', token, body });
  assert.equal(reply.status, 201, reply.text);
  assert.equal(reply.json.createdCount, 1);
  assert.equal(reply.json.skippedCount, 5);
  assert.equal(reply.json.skipped.length, 5);
  assert.equal(reply.json.created[0].name, 'Yeni');
  assert.equal(reply.json.created[0].studentNumber, 'AZ29999');
  assert.equal(reply.json.created[0].id, 91, 'ID must exceed archived IDs too');
  const retry = await call('/students/import', { method: 'POST', token, body });
  assert.equal(retry.json.createdCount, 0);
  assert.equal(retry.json.skippedCount, 6);
  assert.equal(db().students.length, 5);
});
