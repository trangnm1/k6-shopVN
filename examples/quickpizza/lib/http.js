import http from 'k6/http';

// QuickPizza: app mẫu của Grafana để học k6.
// Có thể chạy local bằng Docker rồi truyền -e BASE_URL=http://localhost:3333
export const BASE_URL = __ENV.BASE_URL || 'https://quickpizza.grafana.com';

// Lưu ý: QuickPizza dùng scheme "Token <token>", KHÔNG phải "Bearer" như ShopVN
function buildParams(name, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Token ${token}`;
  return { headers, tags: { name } };
}

export function get(path, { name, token } = {}) {
  return http.get(`${BASE_URL}${path}`, buildParams(name || `GET ${path}`, token));
}

export function post(path, body, { name, token } = {}) {
  return http.post(`${BASE_URL}${path}`, JSON.stringify(body), buildParams(name || `POST ${path}`, token));
}

// http.del là tên hàm DELETE của k6 (vì "delete" là từ khoá của JavaScript)
export function del(path, { name, token } = {}) {
  return http.del(`${BASE_URL}${path}`, null, buildParams(name || `DELETE ${path}`, token));
}
