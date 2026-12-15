import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '10s', target: 5 },
    { duration: '20s', target: 20 },
    { duration: '10s', target: 0 },
  ],
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const USER = __ENV.LOGIN_USER;
const PASS = __ENV.LOGIN_PASS;
const SCHEDULE_TEACHER = __ENV.SCHEDULE_TEACHER || USER;

if (!USER || !PASS) {
  throw new Error('Missing LOGIN_USER or LOGIN_PASS for k6 schedule overload upload test');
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

function buildPayload(count) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    rows.push({
      course: 1,
      team: 1,
      date: '2026-02-05',
      startTime: '09:00',
      endTime: '10:00',
      teacher: SCHEDULE_TEACHER,
      subject: 'CH001',
      room: `10${(i % 9) + 1}`,
    });
  }
  return rows;
}

export default function (data) {
  const payload = buildPayload(50);
  const formData = {
    file: http.file(JSON.stringify(payload), 'schedule.json', 'application/json'),
  };

  const res = http.post(`${BASE_URL}/api/schedule/upload`, formData, {
    headers: { Authorization: `Bearer ${data.token}` },
  });

  check(res, { 'upload 200 or 429': (r) => r.status === 200 || r.status === 429 });
  sleep(1);
}
