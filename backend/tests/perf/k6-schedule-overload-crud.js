import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '10s', target: 10 },
    { duration: '20s', target: 30 },
    { duration: '10s', target: 0 },
  ],
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const USER = __ENV.LOGIN_USER;
const PASS = __ENV.LOGIN_PASS;
const SCHEDULE_TEACHER = __ENV.SCHEDULE_TEACHER || USER;

if (!USER || !PASS) {
  throw new Error('Missing LOGIN_USER or LOGIN_PASS for k6 schedule overload crud test');
}

export function setup() {
  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ userNumber: USER, password: PASS }),
    { headers: { 'Content-Type': 'application/json' } }
  );

  check(loginRes, { 'login status 200': (r) => r.status === 200 });
  return { token: loginRes.json('token') };
}

export default function (data) {
  const headers = {
    headers: {
      Authorization: `Bearer ${data.token}`,
      'Content-Type': 'application/json',
    },
  };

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
    }),
    headers
  );

  const ok = check(createRes, {
    'schedule create 201 or 429': (r) => r.status === 201 || r.status === 429,
  });

  if (ok && createRes.status === 201) {
    const id = createRes.json('id');
    const delRes = http.del(`${BASE_URL}/api/schedule/${id}`, null, headers);
    check(delRes, { 'schedule delete 200 or 429': (r) => r.status === 200 || r.status === 429 });
  }

  sleep(0.5);
}
