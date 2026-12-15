import http from 'k6/http';
import { check } from 'k6';

export const options = {
  vus: 1,
  iterations: 1,
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const ADMIN_USER = __ENV.LOGIN_USER;
const ADMIN_PASS = __ENV.LOGIN_PASS;
const SCHEDULE_TEACHER = __ENV.SCHEDULE_TEACHER || ADMIN_USER;
const NEW_USER_PASS_PREFIX = __ENV.NEW_USER_PASS_PREFIX;

if (!ADMIN_USER || !ADMIN_PASS || !NEW_USER_PASS_PREFIX) {
  throw new Error('Missing LOGIN_USER, LOGIN_PASS, or NEW_USER_PASS_PREFIX for k6 IDOR test');
}

function jsonHeaders(token) {
  return {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
}

function login(userNumber, password) {
  return http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ userNumber, password }),
    { headers: { 'Content-Type': 'application/json' } }
  );
}

export function setup() {
  const adminLogin = login(ADMIN_USER, ADMIN_PASS);
  check(adminLogin, { 'admin login 200': (r) => r.status === 200 });
  const adminToken = adminLogin.json('token');

  const suffix = `${Date.now()}`;
  const kafedraName = `PerfKafedra_IDOR_${suffix}`;

  const kafedraRes = http.post(
    `${BASE_URL}/api/admin/kafedras`,
    JSON.stringify({ name: kafedraName }),
    jsonHeaders(adminToken)
  );

  check(kafedraRes, { 'kafedra create 201': (r) => r.status === 201 });
  const kafedraId = kafedraRes.json('id');

  const username = `idor_user_${suffix}`;
  const password = `${NEW_USER_PASS_PREFIX}_${suffix}`;

  const teacherRes = http.post(
    `${BASE_URL}/api/admin/teachers`,
    JSON.stringify({
      username,
      password,
      name: 'Idor',
      surname: 'Tester',
      title: 'Teacher',
      kafedra: kafedraName,
      email: `idor_${suffix}@example.com`,
      isAdmin: false,
    }),
    jsonHeaders(adminToken)
  );

  check(teacherRes, { 'teacher create 201': (r) => r.status === 201 });
  const teacherId = teacherRes.json('id');

  const teacherLogin = login(username, password);
  check(teacherLogin, { 'teacher login 200': (r) => r.status === 200 });
  const teacherToken = teacherLogin.json('token');

  const studentRes = http.post(
    `${BASE_URL}/api/students`,
    JSON.stringify({
      name: 'Idor',
      surname: 'Student',
      course: 1,
      team: 1,
      studentNumber: `100${suffix.slice(-6)}`,
      email: `student_${suffix}@example.com`,
    }),
    jsonHeaders(adminToken)
  );

  check(studentRes, { 'student create 201': (r) => r.status === 201 });
  const studentId = studentRes.json('id');

  const gradeRes = http.post(
    `${BASE_URL}/api/grades`,
    JSON.stringify({
      studentId,
      grade: 85,
      subject: 'CH001',
      courseId: '1',
      teamId: '1',
    }),
    jsonHeaders(adminToken)
  );

  check(gradeRes, { 'grade create 201': (r) => r.status === 201 });
  const gradeId = gradeRes.json('id');

  const attendanceRes = http.post(
    `${BASE_URL}/api/attendance`,
    JSON.stringify({
      studentId,
      date: '2026-02-05',
      status: 'iştirak edir',
      subject: 'CH001',
    }),
    jsonHeaders(adminToken)
  );

  check(attendanceRes, { 'attendance create 201': (r) => r.status === 201 });
  const attendanceId = attendanceRes.json('id');

  const scheduleRes = http.post(
    `${BASE_URL}/api/schedule`,
    JSON.stringify({
      course: 1,
      team: 1,
      date: '2026-02-05',
      startTime: '09:00',
      endTime: '10:00',
      teacher: SCHEDULE_TEACHER,
      subject: 'CH001',
      room: '101',
    }),
    jsonHeaders(adminToken)
  );

  check(scheduleRes, { 'schedule create 201': (r) => r.status === 201 });
  const scheduleId = scheduleRes.json('id');

  return {
    adminToken,
    teacherToken,
    ids: {
      kafedraId,
      teacherId,
      studentId,
      gradeId,
      attendanceId,
      scheduleId,
    },
  };
}

export default function (data) {
  const headers = jsonHeaders(data.teacherToken);

  const studentDelete = http.del(`${BASE_URL}/api/students/${data.ids.studentId}`, null, headers);
  check(studentDelete, { 'student delete denied': (r) => r.status === 403 });

  const gradeDelete = http.del(`${BASE_URL}/api/grades/${data.ids.gradeId}`, null, headers);
  check(gradeDelete, { 'grade delete denied': (r) => r.status === 403 });

  const attendanceDelete = http.del(`${BASE_URL}/api/attendance/${data.ids.attendanceId}`, null, headers);
  check(attendanceDelete, { 'attendance delete denied': (r) => r.status === 403 });

  const scheduleDelete = http.del(`${BASE_URL}/api/schedule/${data.ids.scheduleId}`, null, headers);
  check(scheduleDelete, { 'schedule delete denied': (r) => r.status === 403 });
}

export function teardown(data) {
  const headers = jsonHeaders(data.adminToken);

  if (data.ids.scheduleId) {
    http.del(`${BASE_URL}/api/schedule/${data.ids.scheduleId}`, null, headers);
  }

  if (data.ids.gradeId) {
    http.del(`${BASE_URL}/api/grades/${data.ids.gradeId}`, null, headers);
  }

  if (data.ids.attendanceId) {
    http.del(`${BASE_URL}/api/attendance/${data.ids.attendanceId}`, null, headers);
  }

  if (data.ids.studentId) {
    http.del(`${BASE_URL}/api/students/${data.ids.studentId}`, null, headers);
  }

  if (data.ids.teacherId) {
    http.del(`${BASE_URL}/api/admin/teachers/${data.ids.teacherId}`, null, headers);
  }

  if (data.ids.kafedraId) {
    http.del(`${BASE_URL}/api/admin/kafedras/${data.ids.kafedraId}`, null, headers);
  }
}
