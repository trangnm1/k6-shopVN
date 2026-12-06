import { post } from '../lib/http.js';

export function placeOrder(token, { addressId, paymentMethod = 'COD', items, couponCode = null, note = '' }) {
  const orderDetails = { addressId, paymentMethod, items, couponCode, note };
  return post('/api/orders', orderDetails, { name: 'POST /api/orders', token });
}
