import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { buildScenarios } from '../config/profiles.js';
import { thresholds } from '../config/thresholds.js';
import { loginAll } from '../lib/auth.js';
import { getProfile } from '../apis/profile.api.js';

// SharedArray: nạp dữ liệu 1 lần, mọi VU dùng chung → tiết kiệm RAM
const users = new SharedArray('users', () => JSON.parse(open('../data/users.json')));

export const options = {
  scenarios: buildScenarios(),
  thresholds,
};

export function setup() {
  return { sessions: loginAll(users) };
}

export default function ({ sessions }) {
  // Mỗi VU dùng 1 user (xoay vòng nếu số VU nhiều hơn số user)
  const session = sessions[(__VU - 1) % sessions.length];

  const res = getProfile(session.token);
  check(res, {
    'profile: status 200': (r) => r.status === 200,
    'profile: đúng phone': (r) => r.status === 200 && r.json('data.phone') === session.phone,
  });

  sleep(1);
}
