// Cấu hình theo môi trường. Chọn bằng: k6 run -e ENV=staging ...
// BASE_URL (nếu truyền) sẽ ghi đè baseUrl của môi trường.
const ENVIRONMENTS = {
  local: { baseUrl: 'http://localhost:8086' },
  // staging: { baseUrl: 'https://staging-api.example.com' },
};

const envName = __ENV.ENV || 'local';
if (!ENVIRONMENTS[envName]) {
  throw new Error(`ENV "${envName}" không tồn tại. Chọn: ${Object.keys(ENVIRONMENTS).join(', ')}`);
}

export const config = {
  env: envName,
  baseUrl: __ENV.BASE_URL || ENVIRONMENTS[envName].baseUrl,
};
