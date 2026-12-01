import { fail } from 'k6';
import { login } from '../apis/auth.api.js';

// Đăng nhập toàn bộ user (gọi trong setup), trả về [{ phone, token }]
export function loginAll(users) {
  return users.map((u) => {
    const res = login(u.phone, u.password);
    if (res.status !== 200) {
      fail(`Login ${u.phone} thất bại: status=${res.status} body=${res.body}`);
    }

    // API bọc payload trong "data"; fallback về root nếu response khác
    const token = res.json('data.access_token') || res.json('access_token');
    if (!token) fail(`Không có access_token cho ${u.phone}: ${res.body}`);

    return { phone: u.phone, token };
  });
}
