// Tiêu chí PASS/FAIL dùng chung cho mọi test (nên lấy từ SLO thật của team).
export const thresholds = {
  http_req_failed: ['rate<0.01'], // lỗi < 1%
  http_req_duration: ['p(95)<500', 'p(99)<1000'], // toàn bộ request
  checks: ['rate>0.99'],

  // Ngưỡng riêng cho từng endpoint (lọc theo tag "name")
  'http_req_duration{name:GET /api/profile}': ['p(95)<300'],
};
