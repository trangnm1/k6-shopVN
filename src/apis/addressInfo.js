import { get } from '../lib/http.js';

export function getAddressInfo(token) {
  return get(`/api/addresses`, { name: 'GET /api/addresses', token });
}
