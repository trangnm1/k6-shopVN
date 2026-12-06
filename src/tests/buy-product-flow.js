import { check, group, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { loginAll } from '../lib/auth.js';
import { getAddressInfo } from '../apis/addressInfo.js';
import { getProductList } from '../apis/productList.js';
import { getProductbyID } from '../apis/productDetail.js';
import { addItem } from '../apis/addItem.js';
import { placeOrderFromCart } from '../apis/placeOrderFromCart.js';
import { thresholds } from '../config/thresholds.js';

const users = new SharedArray('users', () => JSON.parse(open('../data/users.json')));

function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export const options = {
  scenarios: {
    buy: {
      executor: 'per-vu-iterations',
      exec: 'buyProduct',
      vus: 1,
      iterations: 1,
    },
  },
  thresholds,
};

// Đăng nhập 1 lần trước khi test
export function setup() {
  return { sessions: loginAll(users) };
}

export function buyProduct({ sessions }) {
  const { token } = sessions[(__VU - 1) % sessions.length];

  // ── Bước 1: Lấy địa chỉ giao hàng ──────────────────────────────────
  const addressId = group('01. Get Address', () => {
    const res = getAddressInfo(token);
    const ok = check(res, {
      'address: status 200': (r) => r.status === 200,
      'address: có địa chỉ': (r) => {
        if (r.status !== 200) return false;
        const list = r.json('data');
        return Array.isArray(list) && list.length > 0;
      },
    });
    if (!ok) return null;

    const addresses = res.json('data');
    const address = addresses.find((a) => a.isDefault) || addresses[0];
    return address.id;
  });
  if (!addressId) return;
  sleep(1);

  // ── Bước 2: Xem danh sách sản phẩm ─────────────────────────────────
  const productId = group('02. Get list Products', () => {
    const res = getProductList(token);
    const ok = check(res, {
      'productList: status 200': (r) => r.status === 200,
      'productList: có sản phẩm': (r) => {
        if (r.status !== 200) return false;
        const products = r.json('data.content');
        return Array.isArray(products) && products.length > 0;
      },
    });
    if (!ok) return null;
    return randomItem(res.json('data.content')).id;
  });
  if (!productId) return;
  sleep(1);

  // ── Bước 3: Xem chi tiết, chọn variant còn hàng ────────────────────
  const variantId = group('03. Get Product Detail', () => {
    const res = getProductbyID(token, productId);
    const ok = check(res, {
      'productDetail: status 200': (r) => r.status === 200,
      'productDetail: đúng sản phẩm': (r) => r.status === 200 && r.json('data.id') === productId,
      'productDetail: có variant': (r) => {
        if (r.status !== 200) return false;
        const variants = r.json('data.variants');
        return Array.isArray(variants) && variants.length > 0;
      },
    });
    if (!ok) return null;

    const available = res.json('data.variants').filter((v) => v.active && v.stockQuantity > 0);
    if (available.length === 0) return null;
    return randomItem(available).id;
  });
  if (!variantId) return;
  sleep(1);

  // ── Bước 4: Thêm vào giỏ ───────────────────────────────────────────
  const added = group('04. Add Item', () => {
    const res = addItem(token, variantId, 1);
    return check(res, {
      'addItem: status 200': (r) => r.status === 200,
      'addItem: giỏ có sản phẩm vừa thêm': (r) =>
        r.status === 200 && (r.json('data.items') || []).some((i) => i.variantId === variantId),
    });
  });
  if (!added) return;
  sleep(1);

  // ── Bước 5: Đặt hàng từ giỏ ────────────────────────────────────────
  const orderId = group('05. Place Order', () => {
    const res = placeOrderFromCart(token, { addressId, variantIds: [variantId] });
    const ok = check(res, {
      'placeOrder: status 201': (r) => r.status === 201,
      'placeOrder: có order id': (r) => r.status === 201 && !!r.json('data.id'),
    });
    return ok ? res.json('data.id') : null;
  });
  if (!orderId) return;
  sleep(1);
}   // ← dấu } đóng hàm buyProduct nằm ở CUỐI CÙNG