import { post } from '../lib/http.js';

export function addItem(token, variantId, quantity) {
  return post('/api/cart/items', { variantId, quantity }, { name: 'POST /api/cart/items', token });
}
