/**
 * PostgreSQL persistence integration test. Run it against a TEST database only:
 * it uploads 1200 schedule rows for IT_COURSE (replacing that course's schedule) and
 * creates students/teachers/subjects.
 *
 *   IT_ADMIN_USER=admin IT_ADMIN_PASS=... node tests/integration/persistence.it.mjs prepare
 *   <restart the backend, ideally with TZ=Asia/Baku>
 *   IT_ADMIN_USER=admin IT_ADMIN_PASS=... node tests/integration/persistence.it.mjs verify
 *   <restart the backend again>
 *   IT_ADMIN_USER=admin IT_ADMIN_PASS=... node tests/integration/persistence.it.mjs final
 *   IT_ADMIN_USER=admin IT_ADMIN_PASS=... node tests/integration/persistence.it.mjs cleanup
 *
 * Deleted test cadets stay in the deleted-data archive (by design nothing is destroyed), so use a
 * throwaway database.
 *
 * Env: IT_BASE_URL (default http://127.0.0.1:5000), IT_COURSE (default 5).
 *
 * Covers the regressions fixed in database/init.ts and services/scheduleUpload.ts:
 *  - writes keep working with more than 1000 schedule rows (the Oracle version once failed there)
 *  - a restart keeps kafedra/subject codes/authVersion and does not shift schedule dates
 *  - grade notes are bounded (known fields, 500-character text) and survive a restart
 *  - a crafted DOCX (huge w:gridSpan) is rejected quickly, non-admins cannot upload
 *  - DELETE rules: admins delete anything, inspectors anything inside their course, teachers only their own records
 *  - inspector scope: an inspector assigned to a whole course sees every subject of that course and nothing else
 *  - requests: server-side id/status, PUT approval unlocks a locked grade, replacement hands the chosen lesson row over
 *  - guards: second promotion in a year, deleting the General kafedra, deleting yourself
 *  - schedule re-upload replaces only the uploaded date range
 *  - lessons reach a teacher only by the exact full name in the schedule
 *  - inspectors change anything inside their course (grades, cadets, schedule), nothing outside
 *  - deleted cadets go to the deleted-data archive, survive restarts and can be restored
 *  - renaming a subject carries over to teacher requests
 *  - login throttling per address and username, admin-only DB health check, 1 MB body limit
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const BASE = process.env.IT_BASE_URL || 'http://127.0.0.1:5000';
const ADMIN_USER = process.env.IT_ADMIN_USER;
const ADMIN_PASS = process.env.IT_ADMIN_PASS;
const COURSE = Number(process.env.IT_COURSE || 5);
const STATE_FILE = process.env.IT_STATE_FILE || path.join(os.tmpdir(), 'ej-persistence-it-state.json');
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const phase = process.argv[2];

if (!ADMIN_USER || !ADMIN_PASS) {
  console.error('IT_ADMIN_USER and IT_ADMIN_PASS are required');
  process.exit(2);
}

const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
// Card numbers are "AZ" and five digits: the run's cadets are numbered from state.studentNumber up.
const card = (offset) => `AZ${Number(String(state.studentNumber).slice(2)) + offset}`;
const log = (...args) => console.log(`[${phase}]`, ...args);
const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

async function api(route, { method = 'GET', token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const started = Date.now();
  const res = await fetch(`${BASE}/api${route}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, ms: Date.now() - started };
}

async function login(user, pass) {
  const r = await api('/auth/login', { method: 'POST', body: { userNumber: user, password: pass } });
  assert.equal(r.status, 200, `login ${user}: ${r.text}`);
  return r.json;
}

function asList(json) {
  if (Array.isArray(json)) return json;
  for (const key of ['schedule', 'items', 'data', 'students', 'grades', 'attendance', 'subjects']) {
    if (Array.isArray(json?.[key])) return json[key];
  }
  throw new Error(`unexpected list shape: ${JSON.stringify(json).slice(0, 200)}`);
}

function uploadForm(name, bytes, course, type = 'application/json') {
  const form = new FormData();
  form.append('course', String(course));
  form.append('file', new Blob([bytes], { type }), name);
  return form;
}

if (phase === 'prepare') {
  const stamp = Date.now().toString(36);
  const root = await login(ADMIN_USER, ADMIN_PASS);
  state.kafedra = `IT Kafedra ${stamp}`;
  state.subjectName = `IT Fenn ${stamp}`;
  state.subjectCode = `IT-${stamp}`.slice(0, 20);
  state.teacherUser = `it.muellim.${stamp}`;
  state.adminUser = `it.admin.${stamp}`;
  state.studentNumber = `AZ${50000 + (Date.now() % 900) * 10}`;

  let r = await api('/admin/kafedras', { method: 'POST', token: root.token, body: { name: state.kafedra } });
  assert.equal(r.status, 201, `kafedra: ${r.text}`);
  state.kafedraId = r.json.id;
  r = await api('/admin/subjects', { method: 'POST', token: root.token, body: { name: state.subjectName, kafedra: state.kafedra, code: state.subjectCode } });
  assert.equal(r.status, 201, `subject: ${r.text}`);
  state.subjectId = r.json.id;
  r = await api('/admin/teachers', { method: 'POST', token: root.token, body: { username: state.teacherUser, password: 'Muellim-Parol-2026', name: 'Rauf', surname: 'Əliyev', title: 'Muellim', kafedra: state.kafedra } });
  assert.equal(r.status, 201, `teacher: ${r.text}`);
  state.teacherId = r.json.id;
  state.teacher2User = `it.muellim2.${stamp}`;
  r = await api('/admin/teachers', { method: 'POST', token: root.token, body: { username: state.teacher2User, password: 'Muellim-Parol-2026', name: 'Nigar', surname: 'Hüseynova', title: 'Muellim', kafedra: state.kafedra } });
  assert.equal(r.status, 201, `teacher 2: ${r.text}`);
  state.teacher2Id = r.json.id;
  r = await api('/admin/teachers', { method: 'POST', token: root.token, body: { username: state.adminUser, password: 'Idare-Parol-2026', name: 'IT', surname: 'Admin', title: 'Reis', kafedra: state.kafedra, role: 'admin' } });
  assert.equal(r.status, 201, `test admin: ${r.text}`);
  state.adminId = r.json.id;
  state.inspectorUser = `it.inspektor.${stamp}`;
  r = await api('/admin/teachers', { method: 'POST', token: root.token, body: { username: state.inspectorUser, password: 'Polis-Inspektor-2026', name: 'IT', surname: 'Inspektor', title: 'Inspektor', kafedra: 'General', role: 'inspector', assignedCourses: [{ course: COURSE, team: 0 }] } });
  assert.equal(r.status, 201, `inspector: ${r.text}`);
  state.inspectorId = r.json.id;

  // A throwaway admin is used for the rest so the password change does not touch real accounts.
  const a = await login(state.adminUser, 'Idare-Parol-2026');
  state.tokenA = a.token;

  r = await api('/students', { method: 'POST', token: a.token, body: { name: 'Test', surname: 'Kursant', course: COURSE, team: 1, studentNumber: state.studentNumber } });
  assert.equal(r.status, 201, `student: ${r.text}`);
  state.studentId = r.json.id;
  assert.equal(r.json.kafedra, state.kafedra);

  const rows = [];
  for (let i = 0; i < 1200; i += 1) {
    const date = new Date(Date.UTC(2026, 8, 1) + (i % 300) * 86400000).toISOString().slice(0, 10);
    rows.push({ course: COURSE, team: 1 + (i % 4), date, startTime: '09:00', endTime: '10:30', teacher: 'Rauf Əliyev', subject: state.subjectName, room: '101' });
  }
  r = await api('/schedule/upload', { method: 'POST', token: a.token, form: uploadForm('schedule.json', JSON.stringify(rows), COURSE) });
  assert.equal(r.status, 200, `upload: ${r.text}`);
  assert.equal(r.json.importedCount, 1200);
  assert.deepEqual(r.json.unmatchedTeachers, [], 'Rauf Əliyev has an account with exactly this name');

  // Any write after >1000 schedule rows used to fail on Oracle (ORA-01795); kept as a regression check.
  r = await api('/students', { method: 'POST', token: a.token, body: { name: 'Second', surname: 'Kursant', course: COURSE, team: 2, studentNumber: card(1) } });
  assert.equal(r.status, 201, `write after 1200 schedule rows: ${r.text}`);
  state.studentId2 = r.json.id;

  r = await api(`/schedule?course=${COURSE}`, { token: a.token });
  const schedule = asList(r.json);
  assert.equal(schedule.length, 1200);
  state.scheduleDates = Object.fromEntries(schedule.map((item) => [item.id, item.date]));
  assert.ok(schedule.every((item) => item.teacherIds?.includes(state.teacherId)), 'imported lessons store their account IDs');

  // Only the lesson's teacher writes the journal; 2026-09-29 is one of his lessons in team 1 (the
  // generated schedule gives team 1 every fourth day from 2026-09-01). A graded cadet was present.
  const teacher = await login(state.teacherUser, 'Muellim-Parol-2026');
  r = await api('/grades', { method: 'POST', token: a.token, body: { studentId: state.studentId, grade: 9, subject: state.subjectName, date: '2026-09-29' } });
  assert.equal(r.status, 403, `admin writing a grade: ${r.text}`);
  r = await api('/grades', { method: 'POST', token: teacher.token, body: { studentId: state.studentId, grade: 9, subject: state.subjectName, courseId: String(COURSE), teamId: '1', date: '2026-09-29', note: { comment: 'x'.repeat(5000), junk: 'y'.repeat(5000) } } });
  assert.ok(r.status === 200 || r.status === 201, `grade: ${r.text}`);
  state.gradeId = r.json.id;
  r = await api('/attendance', { method: 'POST', token: teacher.token, body: { studentId: state.studentId, date: '2026-09-29', status: 'iştirak edir', subject: state.subjectName } });
  assert.ok(r.status === 200 || r.status === 201, `attendance: ${r.text}`);
  state.attendanceId = r.json.id;

  // A deleted cadet goes to the archive with the grade (checked again after the restart).
  r = await api('/students', { method: 'POST', token: a.token, body: { name: 'Arxiv', surname: 'Kursant', course: COURSE, team: 1, studentNumber: card(9) } });
  assert.equal(r.status, 201, `archived cadet: ${r.text}`);
  state.archivedStudentNumber = r.json.studentNumber;
  const archivedStudentId = r.json.id;
  r = await api('/grades', { method: 'POST', token: teacher.token, body: { studentId: archivedStudentId, grade: 8, subject: state.subjectName, date: '2026-09-01' } });
  assert.equal(r.status, 201, `archived cadet grade: ${r.text}`);
  state.archivedGradeId = r.json.id;
  r = await api(`/students/${archivedStudentId}`, { method: 'DELETE', token: a.token });
  assert.equal(r.status, 200, `delete cadet: ${r.text}`);
  r = await api('/archive/deleted?kind=student', { token: a.token });
  const archiveEntry = asList(r.json).find((item) => item.title.includes('Kursant Arxiv'));
  assert.ok(archiveEntry, `archive entry: ${r.text.slice(0, 300)}`);
  assert.equal(archiveEntry.counts.grades, 1);
  state.archiveEntryId = archiveEntry.id;

  // Password change bumps authVersion; the new token must survive a restart, the old one must not.
  r = await api(`/admin/teachers/${state.adminId}`, { method: 'PUT', token: a.token, body: { password: 'Idare-Parol-2027' } });
  assert.equal(r.status, 200, `password change: ${r.text}`);
  r = await api('/auth/profile', { token: a.token });
  assert.equal(r.status, 401, 'old token should be rejected');
  const b = await login(state.adminUser, 'Idare-Parol-2027');
  state.tokenB = b.token;
  save();
  log('OK - now restart the backend and run "verify"');
} else if (phase === 'verify') {
  let r = await api('/auth/profile', { token: state.tokenB });
  assert.equal(r.status, 200, `token issued after password change must survive restart: ${r.status}`);
  r = await api('/auth/profile', { token: state.tokenA });
  assert.equal(r.status, 401, 'token from before password change must stay revoked');
  const token = state.tokenB;

  r = await api('/students', { token });
  const student = asList(r.json).find((s) => s.studentNumber === state.studentNumber);
  assert.ok(student, 'student missing after restart');
  assert.equal(student.kafedra, state.kafedra, `kafedra was reset: ${JSON.stringify(student)}`);

  r = await api('/admin/subjects', { token });
  const subjects = asList(r.json).filter((s) => s.name === state.subjectName);
  assert.equal(subjects.length, 1, 'subject missing or duplicated');
  assert.equal(subjects[0].code, state.subjectCode, 'subject code was overwritten');
  assert.equal(subjects[0].kafedra, state.kafedra);

  r = await api(`/schedule?course=${COURSE}`, { token });
  const schedule = asList(r.json);
  assert.equal(schedule.length, 1200, `schedule count after restart: ${schedule.length}`);
  const shifted = schedule.filter((item) => state.scheduleDates[item.id] !== item.date).length;
  assert.equal(shifted, 0, `${shifted} schedule dates changed after restart`);
  assert.ok(schedule.every((item) => item.teacherIds?.includes(state.teacherId)), 'account ID bindings survive the backend restart');

  r = await api(`/grades?studentId=${state.studentId}`, { token });
  const grades = asList(r.json).filter((g) => Number(g.studentId) === Number(state.studentId));
  assert.equal(grades.length, 1, `grade count: ${grades.length}`);
  assert.equal(grades[0].date, '2026-09-29');
  assert.equal(grades[0].note?.comment?.length, 500, 'note text is trimmed to 500 characters and kept');
  assert.equal(grades[0].note?.junk, undefined, 'unknown note fields are dropped');

  r = await api(`/attendance?studentId=${state.studentId}`, { token });
  const attendance = asList(r.json).filter((a) => Number(a.studentId) === Number(state.studentId));
  assert.equal(attendance.length, 1, `attendance count: ${attendance.length}`);
  assert.equal(attendance[0].subject, state.subjectName);

  // The deleted cadet stayed deleted across the restart, and the archive kept the grade.
  assert.ok(!asList((await api('/students', { token })).json).some((item) => item.studentNumber === state.archivedStudentNumber), 'deleted cadet came back after restart');
  r = await api(`/archive/deleted/${state.archiveEntryId}`, { token });
  assert.equal(r.status, 200, `archive entry after restart: ${r.text}`);
  assert.equal(r.json.data.grades[0].id, state.archivedGradeId);
  r = await api(`/archive/deleted/${state.archiveEntryId}/restore`, { method: 'POST', token });
  assert.equal(r.status, 200, `restore: ${r.text}`);
  const restoredCadet = asList((await api('/students', { token })).json).find((item) => item.studentNumber === state.archivedStudentNumber);
  assert.ok(restoredCadet, 'restored cadet is active again');
  state.restoredStudentId = restoredCadet.id;
  r = await api(`/grades?studentId=${restoredCadet.id}`, { token });
  assert.ok(asList(r.json).some((item) => item.id === state.archivedGradeId), 'restored grade');

  // Inspector scope: whole course IT_COURSE, every subject (the inspector's kafedra is General), nothing else.
  const teacherSession = await login(state.teacherUser, 'Muellim-Parol-2026');
  const inspector = await login(state.inspectorUser, 'Polis-Inspektor-2026');
  const otherCourse = COURSE === 1 ? 2 : COURSE - 1;
  r = await api('/schedule', { method: 'POST', token, body: { course: otherCourse, team: 1, date: '2026-11-02', startTime: '09:00', endTime: '10:30', teacher: 'Rauf Əliyev', subject: state.subjectName } });
  assert.equal(r.status, 201, `admin schedule entry in another course: ${r.text}`);
  const otherCourseEntryId = r.json.id;
  r = await api('/schedule', { token: inspector.token });
  const inspectorSchedule = asList(r.json);
  assert.equal(inspectorSchedule.length, 1200, `inspector schedule rows: ${inspectorSchedule.length}`);
  assert.ok(inspectorSchedule.every((item) => Number(item.course) === COURSE), 'inspector sees schedule outside the course');
  r = await api('/students', { token: inspector.token });
  const inspectorStudents = asList(r.json);
  assert.ok(inspectorStudents.some((item) => item.studentNumber === state.studentNumber), 'inspector does not see the course students');
  assert.ok(inspectorStudents.every((item) => Number(item.course) === COURSE), 'inspector sees students outside the course');
  r = await api(`/grades?course=${COURSE}&team=1&subject=${encodeURIComponent(state.subjectName)}`, { token: inspector.token });
  assert.ok(asList(r.json).some((item) => item.id === state.gradeId), `inspector must see grades of every subject in the course: ${r.text.slice(0, 200)}`);
  r = await api(`/attendance?course=${COURSE}&team=1&subject=${encodeURIComponent(state.subjectName)}&date=2026-09-29`, { token: inspector.token });
  assert.ok(asList(r.json).some((item) => item.id === state.attendanceId), 'inspector must see attendance in the course');
  // Inspectors read the course's journal and write nothing in it (corrections go through requests).
  r = await api('/grades', { method: 'POST', token: inspector.token, body: { studentId: state.studentId, grade: 5, subject: state.subjectName, date: '2026-10-03' } });
  assert.equal(r.status, 403, `inspector writing a grade: ${r.status} ${r.text}`);
  r = await api('/students', { method: 'POST', token: inspector.token, body: { name: 'Insp', surname: 'Kursant', course: otherCourse, team: 1, studentNumber: card(7) } });
  assert.equal(r.status, 403, `inspector adding a cadet to another course: ${r.status} ${r.text}`);
  r = await api('/students/promote', { method: 'POST', token: inspector.token, body: {} });
  assert.equal(r.status, 403, 'promotion stays with admins');
  r = await api(`/schedule/${otherCourseEntryId}`, { method: 'DELETE', token: inspector.token });
  assert.equal(r.status, 403, `inspector deleting outside the course: ${r.status} ${r.text}`);
  r = await api(`/schedule/${otherCourseEntryId}`, { method: 'DELETE', token });
  assert.equal(r.status, 200, `admin removing the other-course entry: ${r.status} ${r.text}`);

  // Requests: id and status are set by the server; inspectors cannot file requests.
  r = await api('/requests', { method: 'POST', token: inspector.token, body: { teacherName: 'IT', course: `${COURSE}-ci kurs`, team: 'Taqim 1', subject: state.subjectName, date: '2026-09-01', message: 'Inspektor sorqusu' } });
  assert.equal(r.status, 403, `inspector filing a request: ${r.status} ${r.text}`);

  // A locked grade answers 423 (the UI no longer treats that as a logout) until an edit request is approved via PUT.
  const lockedAt = new Date().toISOString();
  r = await api('/grades', { method: 'POST', token: teacherSession.token, body: { studentId: state.studentId, grade: 6, subject: state.subjectName, courseId: '999', teamId: '999', date: '2026-09-01', note: { submittedAt: lockedAt, lockedAt } } });
  assert.ok(r.status === 200 || r.status === 201, `locked grade: ${r.text}`);
  const lockedGradeId = r.json.id;
  assert.equal(String(r.json.courseId), String(COURSE), 'grade course must come from the student, not the request');
  assert.equal(String(r.json.teamId), '1', 'grade team must come from the student, not the request');
  r = await api(`/grades/${lockedGradeId}`, { method: 'PUT', token: teacherSession.token, body: { grade: 7 } });
  assert.equal(r.status, 423, `editing a locked grade: ${r.status} ${r.text}`);
  assert.match(r.text, /təsdiqlənib/, 'error message is returned to the client');
  r = await api('/requests', { method: 'POST', token: teacherSession.token, body: { id: 1, status: 'Tesdiqlendi', createdAt: '2000-01-01', teacherName: 'IT Test', course: `${COURSE}-ci kurs`, team: 'Taqim 1', subject: state.subjectName, date: '2026-09-01', message: 'Qiymeti duzeltmek lazimdir', requestType: 'grade-edit' } });
  assert.equal(r.status, 201, `edit request: ${r.text}`);
  assert.equal(r.json.status, 'Gozlemede', 'client cannot file an approved request');
  assert.notEqual(r.json.id, 1, 'request id is generated by the server');
  assert.equal(r.json.teacherName, 'Rauf Əliyev', 'request shows the teacher display name');
  const editRequestId = r.json.id;
  r = await api(`/requests/${editRequestId}`, { method: 'PATCH', token, body: { status: 'Tesdiqlendi' } });
  assert.equal(r.status, 405, 'PATCH stays blocked');
  r = await api(`/requests/${editRequestId}`, { method: 'PUT', token, body: { status: 'Tesdiqlendi' } });
  assert.equal(r.status, 200, `approving via PUT: ${r.status} ${r.text}`);
  // The lesson's saved grades: this cadet's and the restored cadet's (every teacher save is locked).
  assert.equal(r.json.unlockedGradeCount, 2, `unlocked grades: ${r.text}`);
  r = await api(`/grades/${lockedGradeId}`, { method: 'PUT', token: teacherSession.token, body: { grade: 7 } });
  assert.equal(r.status, 200, `editing after approval: ${r.status} ${r.text}`);
  // Saving it locked it again.
  r = await api(`/grades/${lockedGradeId}`, { method: 'DELETE', token: teacherSession.token });
  assert.equal(r.status, 423, `teacher clearing own saved grade: ${r.status} ${r.text}`);

  // Replacement request: approval hands the lesson over to the substitute teacher.
  const teacher2 = await login(state.teacher2User, 'Muellim-Parol-2026');
  // Teachers choose the substitute by account id; colleagues' login ids are not sent to them.
  r = await api('/requests/replacement-teachers', { token: teacherSession.token });
  const substitutes = asList(r.json).map((item) => item.id);
  assert.ok(substitutes.includes(state.teacher2Id), `substitutes: ${substitutes}`);
  assert.ok(!substitutes.includes(state.adminId), 'admins are not offered as substitutes');
  assert.ok(asList(r.json).every((item) => !('username' in item)), 'substitutes are listed without login ids');
  r = await api('/schedule', { token: teacher2.token });
  assert.equal(asList(r.json).length, 0, 'substitute has no lessons yet');
  // The request names one schedule row; a lecture would take every platoon of the joint lecture with it.
  // A lesson still to come: a past day's lesson stays with its teacher.
  const academyToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baku' }).format(new Date());
  const handedLesson = schedule
    .filter((item) => Number(item.team) === 1 && item.date > academyToday && item.subject === state.subjectName)
    .sort((left, right) => left.date.localeCompare(right.date))[0];
  assert.ok(handedLesson, 'the teacher has a lesson to come in team 1');
  r = await api('/requests', { method: 'POST', token: teacherSession.token, body: { teacherName: 'IT Test', course: `${COURSE}-ci kurs`, team: 'Taqim 1', subject: state.subjectName, date: handedLesson.date, lessonId: handedLesson.id, message: 'Ders Nigar Hüseynova muellime tehvil verilsin.', requestType: 'replacement-teacher', targetTeacherId: state.teacher2Id, targetTeacherName: 'Nigar Hüseynova' } });
  assert.equal(r.status, 201, `replacement request: ${r.text}`);
  r = await api(`/requests/${r.json.id}`, { method: 'PUT', token, body: { status: 'Tesdiqlendi' } });
  assert.equal(r.status, 200, `approving replacement: ${r.text}`);
  assert.equal(r.json.reassignedLessonCount, 1, `reassigned lessons: ${r.text}`);
  r = await api('/schedule', { token: teacher2.token });
  const handedOver = asList(r.json);
  assert.equal(handedOver.length, 1, `substitute lessons: ${handedOver.length}`);
  assert.equal(handedOver[0].id, handedLesson.id);
  assert.ok(handedOver[0].date === handedLesson.date && Number(handedOver[0].team) === 1);

  // Guards.
  // This scenario has not promoted the academy: verify the confirmation guard without moving it.
  // Once-a-year and simultaneous transfers have their own isolated promotion tests.
  r = await api('/students/promote', { method: 'POST', token, body: {} });
  assert.equal(r.status, 400, `promotion without year confirmation: ${r.status} ${r.text}`);
  assert.match(r.text, /Təsdiq üçün/);
  r = await api('/admin/kafedras', { token });
  const general = asList(r.json).find((item) => String(item.name).toLowerCase() === 'general');
  r = await api(`/admin/kafedras/${general.id}`, { method: 'DELETE', token });
  assert.equal(r.status, 400, `deleting General: ${r.status} ${r.text}`);
  r = await api(`/admin/teachers/${state.adminId}`, { method: 'DELETE', token });
  assert.equal(r.status, 400, `deleting yourself: ${r.status} ${r.text}`);

  // Delete rules: a saved record is locked for its teacher; leadership and inspectors only read.
  r = await api(`/grades/${state.gradeId}`, { method: 'DELETE', token: teacherSession.token });
  assert.equal(r.status, 423, `teacher deleting a saved grade: ${r.status} ${r.text}`);
  r = await api(`/schedule/${schedule[0].id}`, { method: 'DELETE', token: teacherSession.token });
  assert.equal(r.status, 403, `teacher deleting schedule: ${r.status} ${r.text}`);
  r = await api(`/schedule/course/${COURSE}`, { method: 'DELETE', token: teacherSession.token });
  assert.equal(r.status, 403, `teacher deleting course schedule: ${r.status} ${r.text}`);
  // 2026-09-09 is one of the teacher's lessons in team 1 (the generated schedule rotates teams by day).
  r = await api('/grades', { method: 'POST', token: teacherSession.token, body: { studentId: state.studentId, grade: 7, subject: state.subjectName, date: '2026-09-09' } });
  assert.ok(r.status === 200 || r.status === 201, `teacher grade: ${r.text}`);
  const teacherGradeId = r.json.id;
  r = await api('/grades', { method: 'POST', token: teacherSession.token, body: { studentId: state.studentId, grade: 7, subject: state.subjectName, date: '2026-10-02' } });
  assert.equal(r.status, 403, `teacher grading a day without his lesson in this team: ${r.status} ${r.text}`);
  r = await api(`/grades/${teacherGradeId}`, { method: 'DELETE', token: teacherSession.token });
  assert.equal(r.status, 423, `teacher deleting own saved grade: ${r.status} ${r.text}`);
  r = await api(`/attendance/${state.attendanceId}`, { method: 'DELETE', token: inspector.token });
  assert.equal(r.status, 403, `inspector deleting attendance: ${r.status} ${r.text}`);
  r = await api(`/schedule/${schedule[0].id}`, { method: 'DELETE', token: inspector.token });
  assert.equal(r.status, 200, `inspector deleting schedule entry: ${r.status} ${r.text}`);
  r = await api(`/grades/${state.gradeId}`, { method: 'DELETE', token });
  assert.equal(r.status, 403, `admin deleting grade: ${r.status} ${r.text}`);
  r = await api(`/schedule?course=${COURSE}`, { token });
  assert.equal(asList(r.json).length, 1199);
  r = await api(`/grades?studentId=${state.studentId}`, { token });
  assert.equal(asList(r.json).filter((g) => Number(g.studentId) === Number(state.studentId)).length, 3, 'the three saved grades stay');

  const bomb = fixture('schedule-gridspan-bomb.docx');
  r = await api('/schedule/upload', { method: 'POST', token, form: uploadForm('bomb.docx', bomb, COURSE, DOCX_TYPE) });
  assert.equal(r.status, 400, `bomb docx: ${r.status} ${r.text}`);
  assert.ok(r.ms < 10000, `bomb docx took ${r.ms} ms`);
  r = await api('/schedule/upload', { method: 'POST', token: teacherSession.token, form: uploadForm('bomb.docx', bomb, COURSE, DOCX_TYPE) });
  assert.equal(r.status, 403, `teacher upload: ${r.status}`);

  // Re-uploading replaces only the file's date range (the fixture covers 2026-09-01); history stays.
  r = await api(`/schedule?course=${COURSE}`, { token });
  const beforeUpload = asList(r.json);
  const inFileRange = beforeUpload.filter((item) => item.date === '2026-09-01').length;
  r = await api('/schedule/upload', { method: 'POST', token, form: uploadForm('valid.docx', fixture('schedule-valid.docx'), COURSE, DOCX_TYPE) });
  assert.equal(r.status, 200, `valid docx: ${r.status} ${r.text}`);
  assert.equal(r.json.importedCount, 2, r.text);
  r = await api(`/schedule?course=${COURSE}`, { token });
  const afterUpload = asList(r.json);
  assert.equal(afterUpload.length, beforeUpload.length - inFileRange + 2, `schedule rows after re-upload: ${afterUpload.length}`);
  assert.ok(afterUpload.some((item) => item.date === '2026-10-01'), 'lessons outside the uploaded range are kept');

  // Renaming the subject carries over to the teacher requests (checked again after the restart).
  state.renamedSubject = `${state.subjectName} (yeni)`;
  r = await api(`/admin/subjects/${state.subjectId}`, { method: 'PUT', token, body: { name: state.renamedSubject, kafedra: state.kafedra, code: state.subjectCode } });
  assert.equal(r.status, 200, `rename subject: ${r.text}`);
  r = await api('/requests', { token });
  const runRequests = asList(r.json).filter((item) => item.subject === state.subjectName || item.subject === state.renamedSubject);
  assert.ok(runRequests.length >= 2 && runRequests.every((item) => item.subject === state.renamedSubject), 'requests follow the renamed subject');

  // Security: health check, body size, login throttling by address and username.
  assert.equal((await api('/health/db')).status, 401, 'DB health check needs a login');
  assert.equal((await api('/health/db', { token })).status, 200, 'admins can run it');
  r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userNumber: 'x', password: 'y'.repeat(2 * 1024 * 1024) }) });
  assert.equal(r.status, 413, 'a 2 MB body is refused');
  const probeUser = `nobody.${Date.now()}`;
  const tries = [];
  for (let i = 0; i < 6; i += 1) {
    tries.push((await api('/auth/login', { method: 'POST', body: { userNumber: probeUser, password: 'Wrong123!' } })).status);
  }
  assert.deepEqual(tries, [401, 401, 401, 401, 401, 429], `throttling: ${tries}`);
  r = await api(`/grades?studentId=${state.studentId}&limit=1`, { token });
  assert.equal(r.status, 200);
  save();
  log('OK - now restart the backend again and run "final"');
} else if (phase === 'final') {
  // After a second restart: the restored cadet and the renamed subject in requests are still there.
  state.renamedSubject = state.renamedSubject || `${state.subjectName} (yeni)`;
  const a = await login(state.adminUser, 'Idare-Parol-2027');
  const token = a.token;
  let r = await api('/students', { token });
  const restored = asList(r.json).find((item) => item.studentNumber === state.archivedStudentNumber);
  assert.ok(restored, 'restored cadet survived the restart');
  state.restoredStudentId = restored.id;
  save();
  r = await api(`/grades?studentId=${restored.id}`, { token });
  assert.ok(asList(r.json).some((item) => item.id === state.archivedGradeId), 'restored grade survived the restart');
  r = await api(`/archive/deleted/${state.archiveEntryId}`, { token });
  assert.equal(r.status, 404, 'a restored entry leaves the archive');
  r = await api('/requests', { token });
  assert.ok(asList(r.json).some((item) => item.subject === state.renamedSubject), 'renamed subject in requests survived the restart');
  r = await api('/admin/subjects', { token });
  assert.ok(asList(r.json).some((item) => item.name === state.renamedSubject), 'renamed subject');
  log('OK');
} else if (phase === 'cleanup') {
  const root = await login(ADMIN_USER, ADMIN_PASS);
  const token = root.token;
  const results = [];
  results.push(['schedule', (await api(`/schedule/course/${COURSE}`, { method: 'DELETE', token })).status]);
  const runSubjects = new Set([state.subjectName, state.renamedSubject].filter(Boolean));
  const requests = asList((await api('/requests', { token })).json).filter((item) => runSubjects.has(item.subject));
  for (const item of requests) {
    results.push([`request ${item.id}`, (await api(`/requests/${item.id}`, { method: 'DELETE', token })).status]);
  }
  for (const id of [state.studentId, state.studentId2, state.restoredStudentId]) {
    if (id !== undefined) results.push([`student ${id}`, (await api(`/students/${id}`, { method: 'DELETE', token })).status]);
  }
  for (const id of [state.teacherId, state.teacher2Id, state.adminId, state.inspectorId]) {
    if (id) results.push([`teacher ${id}`, (await api(`/admin/teachers/${id}`, { method: 'DELETE', token })).status]);
  }
  if (state.subjectId) results.push(['subject', (await api(`/admin/subjects/${state.subjectId}`, { method: 'DELETE', token })).status]);
  if (state.kafedraId) results.push(['kafedra', (await api(`/admin/kafedras/${state.kafedraId}`, { method: 'DELETE', token })).status]);
  fs.rmSync(STATE_FILE, { force: true });
  log(results.map(([name, status]) => `${name}: ${status}`).join(', '));
} else {
  console.error('usage: persistence.it.mjs prepare|verify|final|cleanup');
  process.exit(2);
}
