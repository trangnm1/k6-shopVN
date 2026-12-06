import { get } from '../lib/http.js';

export function getProductList(token) {
  return get('/api/products', { name: 'GET /api/products', token });
}
