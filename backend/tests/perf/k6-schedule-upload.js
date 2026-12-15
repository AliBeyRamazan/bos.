import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 1,
  iterations: 3,
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const USER = __ENV.LOGIN_USER;
const PASS = __ENV.LOGIN_PASS;
const SCHEDULE_TEACHER = __ENV.SCHEDULE_TEACHER || USER;

if (!USER || !PASS) {
  throw new Error('Missing LOGIN_USER or LOGIN_PASS for k6 schedule upload test');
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
  const payload = [
    {
      course: 1,
      team: 1,
      date: '2026-02-05',
      startTime: '09:00',
      endTime: '10:00',
      teacher: SCHEDULE_TEACHER,
      subject: 'CH001',
      room: '101',
    },
  ];

  const formData = {
    file: http.file(JSON.stringify(payload), 'schedule.json', 'application/json'),
  };

  const res = http.post(`${BASE_URL}/api/schedule/upload`, formData, {
    headers: { Authorization: `Bearer ${data.token}` },
  });

  check(res, { 'upload 200': (r) => r.status === 200 });
  sleep(1);
}
