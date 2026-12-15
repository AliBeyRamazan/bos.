import http from 'k6/http';
import { check } from 'k6';

export const options = {
  stages: [
    { duration: '10s', target: 10 },
    { duration: '20s', target: 30 },
    { duration: '10s', target: 0 },
  ],
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const USER = __ENV.LOGIN_USER;
const BAD_PASS = __ENV.BAD_PASS;

if (!USER || !BAD_PASS) {
  throw new Error('Missing LOGIN_USER or BAD_PASS for k6 rate limit test');
}

export default function () {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ userNumber: USER, password: BAD_PASS }),
    { headers: { 'Content-Type': 'application/json' } }
  );

  check(res, {
    'rate limited or rejected': (r) => r.status === 401 || r.status === 423 || r.status === 429,
  });
}
