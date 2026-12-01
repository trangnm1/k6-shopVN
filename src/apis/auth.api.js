import { post } from '../lib/http.js';

export function login(phone, password) {
  return post('/api/auth/login', { phone, password }, { name: 'POST /api/auth/login' });
}
