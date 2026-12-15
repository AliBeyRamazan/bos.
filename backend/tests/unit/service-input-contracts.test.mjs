// Exercise the services' own guards in addition to the HTTP schema tests.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { db, startApp, stopApp } from './helpers.mjs';
import * as students from '../../dist/services/students.js';
import * as grades from '../../dist/services/grades.js';
import * as attendance from '../../dist/services/attendance.js';
import * as requests from '../../dist/services/requests.js';
import * as journal from '../../dist/services/journalSave.js';
import * as exams from '../../dist/services/exams.js';
beforeEach(() => startApp());
after(stopApp);
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });
const cases = [
  [grades.createGrade, {}, 400], [grades.createGrade, { studentId: 1, subject: 'Cinayət hüququ', grade: 11 }, 400],
  [grades.createGrade, { studentId: 999, subject: 'Cinayət hüququ', grade: 8 }, 404],
  [grades.updateGrade, { grade: -1 }, 400], [grades.updateGrade, {}, 404], [grades.deleteGrade, {}, 404],
  [attendance.createAttendance, {}, 400], [attendance.createAttendance, { studentId: 999, subject: 'Cinayət hüququ', status: 'iştirak edir' }, 404],
  [attendance.updateAttendance, { status: 'invalid' }, 400], [attendance.updateAttendance, { status: 'xəstə' }, 404],
  [students.getArchivedStudentProfile, {}, 404, 'admin-1'],
  [students.addTeamToCourse, { course: 0, team: 1 }, 400, 'admin-1'],
  [students.addTeamToCourse, { course: 2, team: 0 }, 400, 'admin-1'],
  [students.addTeamToCourse, { course: 3, team: 2 }, 403, 'insp-2'],
  [students.addTeamToCourse, { course: 99, team: 1 }, 400, 'admin-1'],
  [students.removeTeamFromCourse, { course: 0, team: 0 }, 400, 'admin-1', { course: '0', team: '0' }],
  [students.importStudents, { course: 99, team: 1, students: [{}] }, 400, 'admin-1'],
  [students.importStudents, { course: 2, team: 0, students: [{}] }, 400, 'admin-1'],
  [students.importStudents, { course: 2, team: 1, students: [] }, 400, 'admin-1'],
  [students.importStudents, { course: 2, team: 1, students: Array(1001).fill({}) }, 400, 'admin-1'],
  [students.createStudent, {}, 400, 'admin-1'],
  [students.createStudent, { name: 'Yeni', surname: 'Kursant', course: 2, team: 1, studentNumber: 'AZ20001' }, 400, 'admin-1'],
  [students.updateStudent, {}, 404, 'admin-1'], [students.deleteStudent, {}, 404, 'admin-1'],
  [students.updateStudentFamily, {}, 404, 'admin-1'],
  [students.bulkDeleteStudents, { ids: [] }, 400, 'admin-1'],
  [students.bulkDeleteStudents, { ids: [4] }, 403, 'insp-2'],
  [students.bulkDeleteStudents, { ids: [1] }, 403, 't-rauf'],
  [requests.listRequests, {}, 403, 'removed'], [requests.listReplacementTeachers, {}, 404, 'removed'],
  [requests.createRequest, {}, 403, 'removed'], [requests.createRequest, { requestType: 'invalid' }, 400],
  [requests.updateRequest, {}, 400, 'admin-1', {}], [requests.updateRequest, {}, 403],
  [requests.updateRequest, {}, 404, 'admin-1'], [requests.deleteRequest, {}, 400, 'admin-1', {}],
  [requests.deleteRequest, {}, 404, 'admin-1'],
  [journal.saveLessonJournal, {}, 403, 'admin-1'],
  [journal.saveLessonJournal, {}, 400],
  [journal.saveLessonJournal, { subject: 'Cinayət hüququ', date: '2026-10-05', lessonKind: 'seminar', entries: [{ studentId: 2, status: 'invalid' }] }, 400],
  [exams.updateExamConfig, {}, 403],
];
for (const [index, [handler, body, expected, actor = 't-rauf', params = { id: '999' }]] of cases.entries()) {
  test(`${handler.name}: rejected input or role ${index + 1} leaves the academy intact`, async () => {
    const before = structuredClone(db()); const res = response();
    const req = { body, params, query: {}, teacher: db().teachers[actor] || { id: actor }, headers: {}, socket: {} };
    await handler(req, res);
    assert.equal(res.statusCode, expected, JSON.stringify(res.body));
    assert.ok(res.body?.error);
    assert.deepEqual(db(), before);
  });
}

test('bulk deletion deduplicates IDs, archives the complete cadet and keeps unrelated data', async () => {
  const res = response();
  await students.bulkDeleteStudents({ teacher: db().teachers['admin-1'], body: { ids: [1, 1, 2] } }, res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.deletedCount, 2); assert.equal(res.body.requestedCount, 2);
  assert.deepEqual(db().students.map((row) => row.id), [3, 4]);
  assert.ok(!db().grades.some((row) => [1, 2].includes(row.studentId)));
  assert.equal(db().deletedArchive.at(-1).data.students.length, 2);
});

test('grade listing applies student and team filters together', () => {
  const res = response();
  grades.listGrades({ teacher: db().teachers['admin-1'], query: { studentId: '1', team: '1' } }, res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.length, 1); assert.equal(res.body[0].studentId, 1);
});
