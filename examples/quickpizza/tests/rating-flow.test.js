// ============================================================================
// DEMO FLOW: Đăng nhập → Gợi ý pizza → Đánh giá → Xem đánh giá → Xoá đánh giá
//
// Chạy:   k6 run examples/quickpizza/tests/rating-flow.test.js
// Local:  k6 run -e BASE_URL=http://localhost:3333 examples/quickpizza/tests/rating-flow.test.js
//
// Những kỹ thuật minh hoạ (áp dụng y hệt cho ShopVN):
//   1. group()            chia flow thành từng bước, đo thời gian từng bước
//   2. Truyền dữ liệu     kết quả bước trước (pizzaId, ratingId) là đầu vào bước sau
//   3. Dừng sớm           bước trước hỏng thì bỏ các bước sau của vòng lặp đó
//   4. Dọn dẹp            xoá dữ liệu test tạo ra, và check là đã xoá THẬT
// ============================================================================
import { check, fail, group, sleep } from 'k6';
import { register, login } from '../apis/user.api.js';
import { recommendPizza } from '../apis/pizza.api.js';
import { createRating, listRatings, deleteRating } from '../apis/rating.api.js';

export const options = {
  scenarios: {
    rating_flow: {
      executor: 'constant-vus',
      // Server công cộng dùng chung với mọi người học k6 → giữ tải NHỎ.
      // Muốn chạy tải lớn thì chạy QuickPizza local bằng Docker.
      vus: Number(__ENV.VUS || 1),
      duration: __ENV.DURATION || '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],

    // Ngưỡng cho 1 API cụ thể (lọc theo tag name)
    'http_req_duration{name:POST /api/pizza}': ['p(95)<1000'],

    // Ngưỡng cho cả 1 BƯỚC (group) — tên group có tiền tố "::"
    'group_duration{group:::02. Recommend pizza}': ['p(95)<1500'],

    // Ngưỡng cho TOÀN BỘ flow 1 vòng (gồm cả sleep giữa các bước)
    iteration_duration: ['p(95)<8000'],
  },
};

// Hàm tiện ích: số nguyên ngẫu nhiên trong [min, max]
function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// --------------------------------------------------------------------------
// SETUP: chạy 1 lần — tạo 1 user riêng cho lần test này
// --------------------------------------------------------------------------
export function setup() {
  const username = `k6_demo_${Date.now()}_${randomInt(1000, 9999)}`;
  const password = 'k6-demo-password';

  const res = register(username, password);
  if (res.status !== 201) fail(`Tạo user thất bại: status=${res.status} body=${res.body}`);

  return { username, password };
}

// --------------------------------------------------------------------------
// FLOW: mỗi VU chạy lặp lại toàn bộ hàm này
// --------------------------------------------------------------------------
export default function ({ username, password }) {
  // ── Bước 1: Đăng nhập ─────────────────────────────────────────────────
  // group() trả về giá trị mà hàm bên trong return → dùng để truyền token ra ngoài
  const token = group('01. Login', () => {
    const res = login(username, password);
    const ok = check(res, {
      'login: status 200': (r) => r.status === 200,
      'login: có token': (r) => r.status === 200 && !!r.json('token'),
    });
    return ok ? res.json('token') : null;
  });
  if (!token) return; // không có token thì các bước sau vô nghĩa → bỏ vòng này

  sleep(1); // "think time": người dùng thật không bấm liên tục

  // ── Bước 2: Xin gợi ý pizza ───────────────────────────────────────────
  const pizzaId = group('02. Recommend pizza', () => {
    const res = recommendPizza(token, {
      maxCaloriesPerSlice: randomInt(500, 1000), // dữ liệu ngẫu nhiên → giống thực tế hơn
      mustBeVegetarian: false,
      excludedIngredients: [],
      excludedTools: [],
      maxNumberOfToppings: 6,
      minNumberOfToppings: 2,
    });
    const ok = check(res, {
      'pizza: status 200': (r) => r.status === 200,
      'pizza: có id': (r) => r.status === 200 && !!r.json('pizza.id'),
      'pizza: có tên': (r) => r.status === 200 && !!r.json('pizza.name'),
    });
    return ok ? res.json('pizza.id') : null;
  });
  if (!pizzaId) return;

  sleep(1);

  // ── Bước 3: Đánh giá pizza vừa nhận (dùng pizzaId của bước 2) ────────
  const stars = randomInt(1, 5);
  const ratingId = group('03. Rate pizza', () => {
    const res = createRating(token, pizzaId, stars);
    const ok = check(res, {
      'rating: status 201': (r) => r.status === 201,
      // Check NỘI DUNG: server lưu đúng cái mình gửi lên chưa?
      'rating: đúng pizza_id': (r) => r.status === 201 && r.json('pizza_id') === pizzaId,
      'rating: đúng số sao': (r) => r.status === 201 && r.json('stars') === stars,
    });
    return ok ? res.json('id') : null;
  });
  if (!ratingId) return;

  sleep(1);

  // ── Bước 4: Xem danh sách đánh giá, phải thấy cái vừa tạo ────────────
  group('04. List ratings', () => {
    const res = listRatings(token);
    check(res, {
      'list: status 200': (r) => r.status === 200,
      'list: có rating vừa tạo': (r) =>
        r.status === 200 && (r.json('ratings') || []).some((x) => x.id === ratingId),
    });
  });

  // ── Bước 5: Dọn dẹp — xoá rating, rồi kiểm tra là đã xoá THẬT ────────
  group('05. Cleanup', () => {
    const delRes = deleteRating(token, ratingId);
    check(delRes, {
      'delete: status 204': (r) => r.status === 204,
    });

    // Bài học từ ShopVN: API trả 200/204 chưa chắc đã xoá thật.
    // Gọi lại danh sách để xác nhận.
    const after = listRatings(token);
    check(after, {
      'delete: rating đã biến mất': (r) =>
        r.status === 200 && !(r.json('ratings') || []).some((x) => x.id === ratingId),
    });
  });

  sleep(randomInt(1, 3));
}
