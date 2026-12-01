import { get } from '../lib/http.js';

export function getProfile(token) {
  return get('/api/profile', { name: 'GET /api/profile', token });
}
