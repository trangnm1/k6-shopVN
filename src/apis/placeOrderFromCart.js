import { post } from '../lib/http.js';

export function placeOrderFromCart(token, { addressId, paymentMethod = 'COD', variantIds, couponCode = null, note = '' }) {
  const orderDetails = { addressId, paymentMethod, variantIds, couponCode, note };
  return post('/api/orders/from-cart', orderDetails, { name: 'POST /api/orders/from-cart', token });
}
