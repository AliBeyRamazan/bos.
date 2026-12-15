import http from 'k6/http';
import { check, group, sleep } from 'k6';

export const options = {
  vus: 1,
  iterations: 5,
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const USER = __ENV.LOGIN_USER;
const PASS = __ENV.LOGIN_PASS;
const SCHEDULE_TEACHER = __ENV.SCHEDULE_TEACHER || USER;

if (!USER || !PASS) {
  throw new Error('Missing LOGIN_USER or LOGIN_PASS for k6 smoke test');
}

function authHeaders(token) {
  return {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
}

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ userNumber: USER, password: PASS }),
    { headers: { 'Content-Type': 'application/json' } }
  );

  check(loginRes, {
    'login status 200': (r) => r.status === 200,
  });

  const token = loginRes.json('token');
  return { token };
}

export default function (data) {
  const token = data.token;
  const headers = authHeaders(token);

  group('health', () => {
    const res = http.get(`${BASE_URL}/api/health`);
    check(res, { 'health 200': (r) => r.status === 200 });
  });

  group('read endpoints', () => {
    check(http.get(`${BASE_URL}/api/students`, headers), { 'students 200': (r) => r.status === 200 });
    check(http.get(`${BASE_URL}/api/grades`, headers), { 'grades 200': (r) => r.status === 200 });
    check(http.get(`${BASE_URL}/api/attendance`, headers), { 'attendance 200': (r) => r.status === 200 });
    check(http.get(`${BASE_URL}/api/schedule`, headers), { 'schedule 200': (r) => r.status === 200 });
  });

  group('schedule crud', () => {
    const suffix = `${__VU}-${__ITER}-${Date.now()}`;
    const createRes = http.post(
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
        // Each virtual user's lesson is told apart by its topic.
        topic: `k6 ${suffix}`,
      }),
      headers
    );

    if (check(createRes, { 'schedule create 201': (r) => r.status === 201 })) {
      const id = createRes.json('id');
      check(http.del(`${BASE_URL}/api/schedule/${id}`, null, headers), {
        'schedule delete 200': (r) => r.status === 200,
      });
    }
  });

  group('admin kafedra crud', () => {
    const suffix = `${__VU}-${__ITER}-${Date.now()}`;
    const name = `PerfKafedra_${suffix}`;
    const createRes = http.post(
      `${BASE_URL}/api/admin/kafedras`,
      JSON.stringify({ name }),
      headers
    );

    if (check(createRes, { 'kafedra create 201': (r) => r.status === 201 })) {
      const id = createRes.json('id');
      check(http.del(`${BASE_URL}/api/admin/kafedras/${id}`, null, headers), {
        'kafedra delete 200': (r) => r.status === 200,
      });
    }
  });

  group('students grades attendance', () => {
    const suffix = `${__VU}-${__ITER}-${Date.now()}`;
    const studentRes = http.post(
      `${BASE_URL}/api/students`,
      JSON.stringify({
        name: 'Test',
        surname: 'User',
        course: 1,
        team: 1,
        studentNumber: `PERF${suffix}`,
        email: 'test@example.com',
      }),
      headers
    );

    let studentId = 1;
    if (check(studentRes, { 'student create 201': (r) => r.status === 201 })) {
      studentId = studentRes.json('id');
    }

    const gradeRes = http.post(
      `${BASE_URL}/api/grades`,
      JSON.stringify({
        studentId,
        grade: 90,
        subject: 'CH001',
        courseId: '1',
        teamId: '1',
      }),
      headers
    );

    if (check(gradeRes, { 'grade create 201': (r) => r.status === 201 })) {
      const id = gradeRes.json('id');
      check(http.del(`${BASE_URL}/api/grades/${id}`, null, headers), {
        'grade delete 200': (r) => r.status === 200,
      });
    }

    const attendanceRes = http.post(
      `${BASE_URL}/api/attendance`,
      JSON.stringify({
        studentId,
        status: 'iştirak edir',
        subject: 'CH001',
      }),
      headers
    );

    if (check(attendanceRes, { 'attendance create 201': (r) => r.status === 201 })) {
      const id = attendanceRes.json('id');
      check(http.del(`${BASE_URL}/api/attendance/${id}`, null, headers), {
        'attendance delete 200': (r) => r.status === 200,
      });
    }

    if (studentRes.status === 201) {
      check(http.del(`${BASE_URL}/api/students/${studentId}`, null, headers), {
        'student delete 200': (r) => r.status === 200,
      });
    }
  });

  sleep(1);
}
