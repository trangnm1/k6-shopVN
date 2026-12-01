import { post } from '../lib/http.js';

// Tạo tài khoản mới. Body: { username, password } → 201
export function register(username, password) {
  return post('/api/users', { username, password }, { name: 'POST /api/users' });
}

// Đăng nhập. Body: { username, password } → 200 { token }
export function login(username, password) {
  return post('/api/users/token/login', { username, password }, { name: 'POST /api/users/token/login' });
}
