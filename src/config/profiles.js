// Các kịch bản tải chuẩn. Chọn bằng: k6 run -e PROFILE=load ...
// Con số VU/thời gian là ví dụ — chỉnh theo lượng user đồng thời thực tế.
const PROFILES = {
  // Kiểm tra script chạy đúng, tải tối thiểu
  smoke: {
    executor: 'constant-vus',
    vus: 1,
    duration: '30s',
  },
  // Tải bình thường giờ cao điểm
  load: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '2m', target: 50 },
      { duration: '5m', target: 50 },
      { duration: '1m', target: 0 },
    ],
  },
  // Tăng dần theo bậc để tìm điểm gãy
  stress: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '2m', target: 100 },
      { duration: '3m', target: 100 },
      { duration: '2m', target: 200 },
      { duration: '3m', target: 200 },
      { duration: '2m', target: 300 },
      { duration: '3m', target: 300 },
      { duration: '2m', target: 0 },
    ],
  },
  // Tải tăng đột ngột (flash sale)
  spike: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '30s', target: 10 },
      { duration: '10s', target: 500 },
      { duration: '1m', target: 500 },
      { duration: '10s', target: 10 },
      { duration: '1m', target: 10 },
    ],
  },
  // Tải vừa phải trong thời gian dài: phát hiện memory/connection leak
  soak: {
    executor: 'constant-vus',
    vus: 30,
    duration: '2h',
  },
};

export function buildScenarios() {
  const name = __ENV.PROFILE || 'smoke';
  const profile = PROFILES[name];
  if (!profile) {
    throw new Error(`PROFILE "${name}" không tồn tại. Chọn: ${Object.keys(PROFILES).join(', ')}`);
  }
  return { [name]: { ...profile, tags: { profile: name } } };
}
