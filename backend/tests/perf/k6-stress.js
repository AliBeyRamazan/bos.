import http from 'k6/http';
import { check, group, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 10 },
    { duration: '1m', target: 50 },
    { duration: '2m', target: 50 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.02'],
    http_req_duration: ['p(95)<800'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const USER = __ENV.LOGIN_USER;
const PASS = __ENV.LOGIN_PASS;

if (!USER || !PASS) {
  throw new Error('Missing LOGIN_USER or LOGIN_PASS for k6 stress test');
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

  check(loginRes, { 'login status 200': (r) => r.status === 200 });
  return { token: loginRes.json('token') };
}

export default function (data) {
  const headers = authHeaders(data.token);

  group('read endpoints', () => {
    check(http.get(`${BASE_URL}/api/students`, headers), { 'students 200': (r) => r.status === 200 });
    check(http.get(`${BASE_URL}/api/grades`, headers), { 'grades 200': (r) => r.status === 200 });
    check(http.get(`${BASE_URL}/api/attendance`, headers), { 'attendance 200': (r) => r.status === 200 });
    check(http.get(`${BASE_URL}/api/schedule`, headers), { 'schedule 200': (r) => r.status === 200 });
  });

  sleep(0.5);
}
