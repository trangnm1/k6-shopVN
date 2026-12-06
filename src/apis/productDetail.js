import { get } from '../lib/http.js';

export function getProductbyID(token, productId) {
  return get(`/api/products/${productId}`, { name: 'GET /api/products/:id', token });
}
