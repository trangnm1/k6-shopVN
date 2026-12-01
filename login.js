import http from 'k6/http';
import { check, fail, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8086';
const PHONE = __ENV.PHONE || '0987654321';
const PASSWORD = __ENV.PASSWORD || '123456';

export const options = {
  stages: [
    { duration: '30s', target: 10 },
        { duration: '1m', target: 10 },
        { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    checks: ['rate>0.99'],
  },
};

export function setup() {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ phone: PHONE, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } },
  );

  if (res.status !== 200) {
    fail(`Login failed: status=${res.status} body=${res.body}`);
  }

  // API bọc payload trong "data"; fallback về "token" ở root nếu login trả khác
  const token = res.json('data.access_token') || res.json('access_token');
  if (!token) fail(`Login response has no token: ${res.body}`);

  return { token };
}

export default function (data1) {
  const res = http.get(`${BASE_URL}/api/profile`, {
    headers: { Authorization: `Bearer ${data1.token}` },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    'đúng phone': (r) => r.status === 200 && r.json('data.phone') === PHONE,
  });

  sleep(1);
}