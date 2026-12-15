import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 1,
  iterations: 7,
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const USER = __ENV.LOGIN_USER;
const BAD_PASS = __ENV.BAD_PASS;

if (!USER || !BAD_PASS) {
  throw new Error('Missing LOGIN_USER or BAD_PASS for k6 auth brute force test');
}

export default function () {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ userNumber: USER, password: BAD_PASS }),
    { headers: { 'Content-Type': 'application/json' } }
  );

  check(res, {
    'login rejected': (r) => r.status === 401 || r.status === 423 || r.status === 429,
  });

  sleep(1);
}
