# Sổ tay k6 — Performance Testing từ cơ bản đến thực hành

> Tài liệu tổng hợp lý thuyết và kinh nghiệm thực tế khi xây dựng bộ test hiệu năng cho một hệ thống thương mại điện tử (ShopVN) bằng **k6**, tích hợp giám sát bằng **Prometheus + Grafana**.
>
> Phiên bản k6 dùng khi viết: **v1.2.3** · Cập nhật lần cuối: **2026-12-06**

---

## Mục lục

1. [k6 là gì, chạy như thế nào](#1-k6-là-gì-chạy-như-thế-nào)
2. [Giải phẫu một script k6](#2-giải-phẫu-một-script-k6)
3. [Truyền biến môi trường](#3-truyền-biến-môi-trường)
4. [Gửi request và đọc response](#4-gửi-request-và-đọc-response)
5. [Check và Threshold](#5-check-và-threshold)
6. [Các loại kiểm thử tải](#6-các-loại-kiểm-thử-tải)
7. [Executor — 7 cách điều khiển tải](#7-executor--7-cách-điều-khiển-tải)
8. [Tổ chức project chuyên nghiệp](#8-tổ-chức-project-chuyên-nghiệp)
9. [Viết một flow nhiều bước](#9-viết-một-flow-nhiều-bước)
10. [JavaScript cần biết khi viết k6](#10-javascript-cần-biết-khi-viết-k6)
11. [Debug — đọc lỗi và sửa lỗi](#11-debug--đọc-lỗi-và-sửa-lỗi)
12. [Đọc báo cáo kết quả](#12-đọc-báo-cáo-kết-quả)
13. [Giám sát với Prometheus + Grafana](#13-giám-sát-với-prometheus--grafana)
14. [Nguyên tắc chuyên nghiệp](#14-nguyên-tắc-chuyên-nghiệp)
15. [Bài học thực tế](#15-bài-học-thực-tế)
16. [Thuật ngữ](#16-thuật-ngữ)

---

## 1. k6 là gì, chạy như thế nào

**k6** là công cụ kiểm thử hiệu năng của Grafana Labs. Script viết bằng **JavaScript**, nhưng engine chạy bằng Go nên một máy có thể giả lập hàng nghìn người dùng.

### 1.1. Virtual User (VU) và Iteration

- **VU (Virtual User)** — người dùng ảo. Mỗi VU giống một người đang dùng app, chạy độc lập và song song với các VU khác.
- **Iteration (vòng lặp)** — một lần VU chạy hết hàm chính (`default` hoặc hàm trong `exec`). Chạy xong, VU bắt đầu vòng mới.

### 1.2. Bốn giai đoạn (lifecycle)

| Giai đoạn | Code tương ứng | Chạy bao nhiêu lần | Được gửi HTTP? |
|---|---|---|---|
| 1. **Init** | Code ngoài cùng file (`import`, `const`, `options`) | 1 lần **cho mỗi VU** | ❌ Không |
| 2. **Setup** | `export function setup()` | **Đúng 1 lần** trước khi test | ✅ Có |
| 3. **VU code** | `export default function` (hoặc hàm trong `exec`) | **Lặp liên tục** | ✅ Có |
| 4. **Teardown** | `export function teardown(data)` | 1 lần sau khi test xong | ✅ Có |

```
k6 run test.js
   │
   ├─ init      : nạp file, đọc options
   ├─ setup()   : ví dụ đăng nhập lấy token        (1 lần)
   ├─ default() : N VU chạy song song, lặp lại    (nhiều lần)
   └─ teardown(): dọn dẹp                         (1 lần)
```

- Giá trị `return` của `setup()` được **truyền vào** `default(data)` và `teardown(data)`.
- Đặt đăng nhập trong `setup()` khi mục tiêu là đo API khác — nếu login mỗi vòng, bạn vô tình tạo tải lên cả API login và kết quả bị lẫn.

### 1.3. Dữ liệu từ `setup()` đến VU

```js
export function setup() {
  return { sessions: loginAll(users) };   // bọc trong object có tên trường → dễ đọc, dễ thêm trường
}

export function buyProduct({ sessions }) { // destructuring: lấy trường sessions ngay khi nhận tham số
  // tương đương: function buyProduct(data) { const sessions = data.sessions; ... }
}
```

```
setup()  ──return──►  { sessions: [...] }
                            │  (chuyển sang JSON, gửi bản sao)
            ┌───────────────┼───────────────┐
            ▼               ▼               ▼
         VU 1             VU 2             VU 3      ← mỗi vòng lặp đều nhận
```

| Đặc điểm | Hệ quả |
|---|---|
| Dữ liệu được **chuyển qua JSON** | Chỉ chứa dữ liệu thuần (chuỗi, số, mảng, object) — **hàm bị mất** |
| Mỗi VU nhận **bản sao riêng** | VU này sửa `data` thì VU khác không thấy |
| `setup()` chạy **1 lần** | Token lấy 1 lần, dùng cho **toàn bộ** test → xem [token hết hạn](#156-token-hết-hạn-trong-test-dài) |

- Hàm VU có thể là `default` hoặc hàm khai báo trong `exec` của scenario — cả hai đều nhận dữ liệu từ `setup()`.
- `setup()` chỉ được trả về **một giá trị**; cần nhiều thứ thì gom vào một object: `{ sessions, productIds }`.

---

## 2. Giải phẫu một script k6

```js
import http from 'k6/http';                     // gửi request
import { check, fail, sleep } from 'k6';         // kiểm tra, dừng, nghỉ

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8086';

export const options = {                         // kịch bản tải + tiêu chí PASS/FAIL
  stages: [
    { duration: '30s', target: 10 },
    { duration: '1m',  target: 10 },
    { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_failed:   ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    checks:            ['rate>0.99'],
  },
};

export function setup() {                        // chạy 1 lần
  const res = http.post(`${BASE_URL}/api/auth/login`,
    JSON.stringify({ phone: __ENV.PHONE, password: __ENV.PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } });

  if (res.status !== 200) fail(`Login failed: ${res.status} ${res.body}`);
  return { token: res.json('data.access_token') };
}

export default function (data) {                 // mỗi VU lặp lại
  const res = http.get(`${BASE_URL}/api/profile`, {
    headers: { Authorization: `Bearer ${data.token}` },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    'đúng phone':    (r) => r.status === 200 && r.json('data.phone') === __ENV.PHONE,
  });

  sleep(1);                                      // think time
}
```

| Thành phần | Vai trò |
|---|---|
| `http` | `http.get`, `http.post`, `http.del`, ... |
| `check` | Kiểm tra từng response (như assertion), **sai không dừng test** |
| `fail` | Dừng ngay lập tức kèm thông báo lỗi |
| `sleep(n)` | Nghỉ n giây — mô phỏng thời gian người dùng đọc/thao tác |
| `options` | Cấu hình tải (`stages` / `scenarios`) và ngưỡng (`thresholds`) |

> **Luôn có `sleep()`** trong vòng lặp. Thiếu nó, mỗi VU bắn request liên tục — tải không giống người thật.

---

## 3. Truyền biến môi trường

Trong script đọc qua `__ENV.TEN_BIEN`. Có 3 cách truyền:

| Cách | Lệnh | Ghi chú |
|---|---|---|
| **1. Cờ `-e`** (khuyên dùng) | `k6 run -e PROFILE=load test.js` | Rõ ràng, nhìn lệnh là biết cấu hình. Đặt **trước** tên file |
| **2. Biến shell** | `PROFILE=load k6 run test.js` hoặc `export PROFILE=load` | `k6 run` đọc được, **`k6 inspect` thì không** |
| **3. File `.env`** | `set -a; source .env; set +a; k6 run test.js` | k6 **không tự đọc** `.env` |

**Thứ tự ưu tiên:** `-e` > biến shell > giá trị mặc định trong code.

```js
const PROFILE = __ENV.PROFILE || 'smoke';   // || = "nếu không truyền thì dùng mặc định"
```

- Không hardcode mật khẩu trong code — đọc từ `__ENV` và **không commit** file `.env` (thêm vào `.gitignore`).
- Biến shell đã `export` tồn tại tới khi đóng terminal → dễ quên. Xoá bằng `unset PROFILE`.
- Xem trước cấu hình mà không gửi request:

  ```bash
  k6 inspect -e PROFILE=stress src/tests/profile.test.js
  ```

---

## 4. Gửi request và đọc response

### 4.1. Gửi request

```js
http.get(url, params)
http.post(url, body, params)
http.del(url, body, params)     // "delete" là từ khoá JS nên k6 dùng "del"
```

- **Body** gửi qua HTTP phải là chuỗi → dùng `JSON.stringify(object)`.
- **Header** `Content-Type: application/json` báo server body là JSON.
- **Xác thực**: `Authorization: Bearer <token>` (tương đương tab *Authorization → Bearer Token* của Postman). Một số API dùng scheme khác (ví dụ QuickPizza dùng `Token <token>`) — luôn kiểm tra với backend.

### 4.2. Query string (tab *Params* của Postman)

```js
const params = { page: 0, size: 20, keyword: 'điện thoại' };
const query = Object.keys(params)
  .filter((k) => params[k] !== undefined && params[k] !== null)
  .map((k) => `${k}=${encodeURIComponent(params[k])}`)   // mã hoá ký tự đặc biệt
  .join('&');
http.get(`${BASE_URL}/api/products?${query}`);
```

> Trên Postman, param **không tick** thì không được gửi. Trong k6, cái gì bạn truyền thì được gửi.

### 4.3. Đối tượng response

| Thuộc tính | Ý nghĩa |
|---|---|
| `res.status` | HTTP status code (`200`, `201`, `401`, ...). `0` = không kết nối được |
| `res.body` | Body dạng chuỗi |
| `res.json(path)` | Đọc body JSON theo đường dẫn |
| `res.timings.duration` | Thời gian phản hồi (ms) |

### 4.4. Đường dẫn trong `res.json()` (cú pháp GJSON)

```json
{ "data": { "content": [ { "id": "a1" }, { "id": "b2" } ], "variants": [ ... ] } }
```

| Đường dẫn | Kết quả |
|---|---|
| `res.json('data')` | cả object `data` |
| `res.json('data.content')` | mảng sản phẩm |
| `res.json('data.content.0.id')` | `"a1"` (phần tử đầu) |
| `res.json('data.content.#.id')` | `["a1", "b2"]` — `#` = duyệt mọi phần tử |
| `res.json('data.content.id')` | `undefined` ❌ — mảng không có thuộc tính `id` |

> **Quy tắc vàng:** nhìn response trên Postman — `{ }` là **object** (đọc tiếp bằng dấu chấm), `[ ]` là **mảng** (phải chọn phần tử trước).

> ⚠️ `res.json()` **ném lỗi** nếu body không phải JSON (ví dụ trang lỗi HTML). Luôn kiểm tra `status` trước khi đọc JSON.

---

## 5. Check và Threshold

### 5.1. So sánh

| | `check()` | `threshold` |
|---|---|---|
| Kiểm tra | **Từng response** | **Kết quả tổng** sau khi chạy |
| Khi sai | **Không dừng** test, chỉ đếm tỉ lệ | Đánh dấu cả test **FAIL**, exit code ≠ 0 (CI biết test rớt) |
| Tương đương Postman | Tab *Tests* (`pm.test`) | Không có |

Hai thứ nối với nhau qua threshold `checks: ['rate>0.99']`.

### 5.2. Check

```js
const ok = check(res, {
  'status 200': (r) => r.status === 200,
  'có token':   (r) => r.status === 200 && !!r.json('data.access_token'),
});
// ok === true  khi TẤT CẢ check đúng
// ok === false khi có ÍT NHẤT 1 check sai
```

- **Mẫu bảo vệ:** `r.status === 200 && r.json(...)` — `&&` dừng ngay khi vế trái sai, nên không gọi `r.json()` trên body lỗi.
- **Check nội dung**, không chỉ status: server lưu đúng cái mình gửi chưa? trả đúng bản ghi mình hỏi chưa?
- Check cần nhiều bước → viết arrow function có `{ }` và `return` rõ ràng:

  ```js
  'có sản phẩm': (r) => {
    if (r.status !== 200) return false;
    const products = r.json('data.content');
    return Array.isArray(products) && products.length > 0;
  },
  ```

### 5.3. Threshold

```js
thresholds: {
  http_req_failed:   ['rate<0.01'],                // lỗi < 1%
  http_req_duration: ['p(95)<500', 'p(99)<1000'],  // toàn bộ request
  checks:            ['rate>0.99'],                // > 99% check đúng

  // Theo 1 API (lọc theo tag name)
  'http_req_duration{name:GET /api/profile}': ['p(95)<300'],

  // Theo 1 bước (group) — chú ý 3 dấu hai chấm: "group:" + "::tên"
  'group_duration{group:::02. Recommend pizza}': ['p(95)<1500'],

  // Theo cả 1 vòng flow (gồm cả sleep)
  iteration_duration: ['p(95)<8000'],
}
```

**Percentile — p(95)**: xếp mọi request từ nhanh → chậm, p95 là giá trị mà 95% request nhanh hơn. Đáng tin hơn **trung bình** vì trung bình bị các request rất nhanh "che" mất request chậm.

> Các ngưỡng phải lấy từ **SLO thật** (hỏi product/backend), không tự đoán.

> Lưu ý: "tất cả request" gồm cả request trong `setup()` (ví dụ login) — có thể kéo p99 chung lên.

### 5.4. `http_req_failed` hoạt động thế nào?

k6 coi status **200–399 là thành công**. Vì vậy `http_req_failed = 0%` nhưng check `status 200` fail ⇒ server trả **2xx/3xx khác 200** (thường là `201 Created`).

---

## 6. Các loại kiểm thử tải

| Loại | Mục đích | Hình dạng tải |
|---|---|---|
| **Smoke** | Script chạy đúng chưa, tải tối thiểu | 1–2 VU, ~30 giây |
| **Load** | Tải bình thường giờ cao điểm | Tăng lên N → giữ → giảm |
| **Stress** | Tìm giới hạn, hệ thống gãy ở đâu | Tăng theo **bậc thang** |
| **Spike** | Tải tăng đột ngột (flash sale) | Nhảy vọt rồi giảm ngay |
| **Soak** | Phát hiện memory/connection leak | Tải vừa phải, **nhiều giờ** |
| **Breakpoint** | Tìm năng lực tối đa | Tăng liên tục không giữ |

```
Load                     Stress                   Spike
VU                       VU        ┌──            VU    ┌─┐
 │   ┌──────┐             │     ┌──┘               │    │ │
 │  /        \            │  ┌──┘                  │    │ │
 │_/          \_          │__┘                     │____┘ └____
```

> **Luôn chạy smoke trước** — script sai mà chạy thẳng load 10 phút là phí thời gian và làm bẩn dữ liệu.

---

## 7. Executor — 7 cách điều khiển tải

Executor khai báo trong `options.scenarios`:

```js
export const options = {
  scenarios: {
    ten_scenario: { executor: '...', /* cấu hình */ },
  },
};
```

### 7.1. Nhóm theo số vòng lặp — kết thúc khi đủ số vòng

| Executor | Ý nghĩa | Trường bắt buộc | Dùng khi |
|---|---|---|---|
| `shared-iterations` | Các VU **chia nhau** tổng N vòng | `vus`, `iterations` | Tạo đúng N bản ghi |
| `per-vu-iterations` | **Mỗi VU** chạy đúng N vòng | `vus`, `iterations` | Debug flow (1 VU × 1 vòng) |

### 7.2. Nhóm theo số VU — *closed model*

| Executor | Ý nghĩa | Trường bắt buộc | Dùng khi |
|---|---|---|---|
| `constant-vus` | N VU cố định trong một khoảng thời gian | `vus`, `duration` | Smoke, soak |
| `ramping-vus` | Số VU thay đổi theo `stages` | `stages` | Load, stress, spike (phổ biến nhất) |

### 7.3. Nhóm theo tốc độ — *open model*

| Executor | Ý nghĩa | Trường bắt buộc | Dùng khi |
|---|---|---|---|
| `constant-arrival-rate` | X vòng mới mỗi đơn vị thời gian | `rate`, `timeUnit`, `duration`, `preAllocatedVUs` | "Chịu được 20 đơn/giây" |
| `ramping-arrival-rate` | Tốc độ thay đổi theo `stages` | `startRate`, `timeUnit`, `stages`, `preAllocatedVUs` | Stress, spike, flash sale |

### 7.4. Điều khiển tay

| Executor | Ý nghĩa |
|---|---|
| `externally-controlled` | Đổi số VU khi đang chạy bằng `k6 scale --vus 50` |

### 7.5. Closed model vs Open model

Giả sử server đột nhiên chậm từ 100ms lên 2s:

| | Closed (`*-vus`) | Open (`*-arrival-rate`) |
|---|---|---|
| Cơ chế | VU **chờ** response rồi mới gửi tiếp | Request mới **vẫn đến đúng giờ**, k6 thêm VU |
| Khi server chậm | RPS **tự giảm** → che giấu vấn đề | RPS **giữ nguyên** → phơi bày vấn đề |
| Giống thực tế | Hệ thống có số user giới hạn | Web bán hàng, khách đến liên tục |

- Với `arrival-rate`, `target`/`rate` là **số vòng lặp mỗi `timeUnit`**, không phải số VU.
- Số VU cần ≈ `rate × thời gian 1 vòng`. Ví dụ 100 vòng/giây × 5 giây/vòng ≈ 500 VU → `maxVUs` phải đủ lớn.
- Thiếu VU → cảnh báo `Insufficient VUs` và metric `dropped_iterations` tăng = tải không đạt như mong muốn.

### 7.6. Chọn executor như thế nào?

```
Loại tải      → quyết định  constant hay ramping
Yêu cầu SLO   → quyết định  vus hay arrival-rate  ("500 user" hay "50 đơn/giây")
Quá tải?      → nghiêng về  arrival-rate
```

| Loại tải | Khuyên dùng | Thay thế |
|---|---|---|
| Smoke | `constant-vus` (1–2 VU) | `per-vu-iterations` |
| Load | `ramping-vus` | `ramping-arrival-rate` nếu SLO tính theo RPS |
| Stress | `ramping-arrival-rate` ⭐ | `ramping-vus` |
| Spike | `ramping-arrival-rate` ⭐ | `ramping-vus` |
| Soak | `constant-vus` / `constant-arrival-rate` | |
| Breakpoint | `ramping-arrival-rate` ⭐ | |

⭐ = open model cho kết quả đáng tin hơn hẳn vì đây là tình huống quá tải.

### 7.7. Trường dùng chung cho mọi executor

```js
{
  exec: 'buyProduct',     // hàm sẽ chạy (mặc định 'default')
  startTime: '30s',       // chờ rồi mới bắt đầu
  gracefulStop: '30s',    // cho vòng đang dở thời gian kết thúc
  tags: { flow: 'buy' },  // gắn tag cho mọi metric của scenario
  env: { KEY: 'value' },  // biến môi trường riêng
}
```

> Mỗi executor chỉ nhận **một số trường nhất định**. Ví dụ `constant-vus` + `iterations` → lỗi `json: unknown field "iterations"`.

### 7.8. Nhiều scenario song song (mô phỏng thực tế)

```js
scenarios: {
  browse: { executor: 'ramping-vus', exec: 'browseProducts',
            stages: [{ duration: '5m', target: 90 }] },          // 90% chỉ xem
  buy:    { executor: 'constant-arrival-rate', exec: 'buyProduct',
            rate: 2, timeUnit: '1s', duration: '5m',
            preAllocatedVUs: 10, maxVUs: 50 },                   // 10% mua hàng
}
```

---

## 8. Tổ chức project chuyên nghiệp

### 8.1. Cấu trúc thư mục

```
project/
├── docker-compose.yml          # Prometheus + Grafana
├── .env.example                # mẫu biến môi trường (commit)
├── .env                        # biến thật (KHÔNG commit)
├── .gitignore                  # .env, reports/
├── infra/
│   ├── prometheus/prometheus.yml
│   └── grafana/
│       ├── provisioning/{datasources,dashboards}/
│       └── dashboards/k6-dashboard.json
├── src/
│   ├── config/
│   │   ├── env.js              # baseUrl theo môi trường
│   │   ├── profiles.js         # smoke/load/stress/spike/soak
│   │   └── thresholds.js       # tiêu chí PASS/FAIL dùng chung
│   ├── lib/
│   │   ├── http.js             # wrapper: baseUrl, header, token, tag
│   │   ├── auth.js             # đăng nhập, lấy token
│   │   └── utils.js            # randomItem, ...
│   ├── apis/                   # mỗi file = 1 nhóm API backend
│   ├── data/users.json         # tài khoản test
│   └── tests/                  # mỗi file = 1 bài test chạy được
├── scripts/run.sh
└── reports/
```

### 8.2. Trách nhiệm từng lớp

| Lớp | Trả lời câu hỏi | Lợi ích |
|---|---|---|
| `tests/` | **Làm gì?** (kịch bản nghiệp vụ) | Ngắn, đọc như mô tả nghiệp vụ |
| `apis/` | **Gọi URL nào, body gì?** | Backend đổi URL → sửa 1 chỗ |
| `lib/http.js` | **Gửi như thế nào?** (header, token, baseUrl) | Thêm header → sửa 1 file |
| `config/` | **Bao nhiêu, ở đâu, ngưỡng nào?** | Đổi môi trường/tải không sửa test |
| `data/` | **Dữ liệu gì?** | Thêm user không đụng code |

Giống mô hình **Page Object** trong test UI. Có thể hình dung `apis/` như **Postman collection**, còn `lib/http.js` là những gì Postman tự làm phía sau.

### 8.3. Ai gọi ai

```
tests/profile.test.js
├─ setup()
│   └─ loginAll(users)                 → lib/auth.js
│       └─ login(phone, password)      → apis/auth.api.js
│           └─ post(...)               → lib/http.js → http.post (request thật)
└─ default()
    ├─ getProfile(token)               → apis/profile.api.js
    │   └─ get(...)                    → lib/http.js (tự gắn Bearer)
    └─ check(...)
```

Mẹo: chỉ cần đọc file test; muốn xem chi tiết thì **Cmd + click** tên hàm trong VS Code.

### 8.4. Mẫu các lớp

**`lib/http.js`**

```js
import http from 'k6/http';
import { config } from '../config/env.js';

function buildParams(name, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { headers, tags: { name } };
}

export function get(path, { name, token } = {}) {
  return http.get(`${config.baseUrl}${path}`, buildParams(name || `GET ${path}`, token));
}

export function post(path, body, { name, token } = {}) {
  return http.post(`${config.baseUrl}${path}`, JSON.stringify(body),
    buildParams(name || `POST ${path}`, token));
}
```

**`apis/*.api.js`** — chuyển từ Postman: mỗi `{{biến}}` thành **tham số**, giá trị cố định thành **giá trị mặc định**:

```js
import { post } from '../lib/http.js';

// Postman body: { addressId, paymentMethod: "COD", items: [...], couponCode: null, note: "" }
export function placeOrder(token, {
  addressId,
  items,                  // [{ variantId, quantity }]
  paymentMethod = 'COD',
  couponCode = null,
  note = '',
}) {
  return post('/api/orders', { addressId, paymentMethod, items, couponCode, note },
    { name: 'POST /api/orders', token });
}
```

> Hàm có ≥ 2 giá trị thì dùng **object có tên trường** thay vì nhiều tham số rời — tránh truyền nhầm thứ tự (JavaScript **không báo lỗi** khi đảo tham số).

> Thứ tự tham số của `post`: **đường dẫn → body → { name, token }**.

**`config/profiles.js`** — chọn bằng `-e PROFILE=...`:

```js
const PROFILES = {
  smoke:  { executor: 'constant-vus', vus: 1, duration: '30s' },
  load:   { executor: 'ramping-vus', startVUs: 0, stages: [
            { duration: '2m', target: 50 }, { duration: '5m', target: 50 },
            { duration: '1m', target: 0 } ] },
  // stress, spike, soak ...
};

export function buildScenarios() {
  const name = __ENV.PROFILE || 'smoke';
  const profile = PROFILES[name];
  if (!profile) throw new Error(`PROFILE "${name}" không tồn tại`);
  return { [name]: { ...profile, tags: { profile: name } } };
}
```

**Dữ liệu test dùng chung — `SharedArray`**

```js
import { SharedArray } from 'k6/data';
const users = new SharedArray('users', () => JSON.parse(open('../data/users.json')));
// nạp 1 lần, mọi VU dùng chung → tiết kiệm RAM

// Mỗi VU dùng 1 user, xoay vòng nếu VU nhiều hơn user:
const { phone, token } = sessions[(__VU - 1) % sessions.length];
```

**Giải thích công thức chia tài khoản** `sessions[(__VU - 1) % sessions.length]`:

| Phần | Ý nghĩa |
|---|---|
| `__VU` | Số thứ tự VU hiện tại, có sẵn trong k6, **đánh số từ 1**, cố định suốt test |
| `__VU - 1` | Đổi sang index mảng (bắt đầu từ 0) |
| `% sessions.length` | Chia lấy dư → kết quả luôn trong `0 … length-1` → **không bao giờ vượt index** |
| `const { token } = ...` | Destructuring: lấy riêng trường `token` (= `sessions[i].token`) |

Ví dụ 3 tài khoản, 7 VU:

| `__VU` | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|
| `(__VU - 1) % 3` | 0 | 1 | 2 | 0 ↺ | 1 | 2 | 0 ↺ |

- Bỏ `%` → VU 4 đọc `sessions[3]` = `undefined` → crash khi đọc `.token`.
- Mỗi VU luôn dùng **cùng một tài khoản** qua mọi vòng lặp (vì `__VU` không đổi).
- Biến liên quan: `__ITER` = số thứ tự vòng lặp của VU hiện tại (bắt đầu từ 0).

> Dùng **nhiều tài khoản**: 100 VU chung 1 tài khoản → backend có thể cache hoặc khoá dòng → kết quả không thực tế. Với flow có trạng thái theo user (giỏ hàng, đơn hàng), nên có **số tài khoản ≥ số VU** — xem [nhiều VU chung tài khoản](#157-nhiều-vu-dùng-chung-một-tài-khoản).

### 8.5. Tag `name` và cardinality

URL động (`/api/products/1`, `/2`, ...) mà không gắn tag → mỗi URL thành một chuỗi metric riêng → **cardinality explosion** (Prometheus chậm, Grafana rối). Gắn tag gom về một dòng:

```js
get(`/api/products/${id}`, { name: 'GET /api/products/:id' });
```

### 8.6. Quy ước đặt tên

- Biến/hàm: **camelCase** — `productId`, `getProductById`.
- File API theo nhóm nghiệp vụ, thống nhất một kiểu: `product.api.js`, `cart.api.js`, `order.api.js`.
- Tên check có tiền tố bước: `'placeOrder: status 201'`.

---

## 9. Viết một flow nhiều bước

### 9.1. Khuôn mẫu một bước

```js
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
  if (!ok) return null;                         // hỏng → trả null
  return randomItem(res.json('data.content')).id;
});
if (!productId) return;                         // null → bỏ vòng này
sleep(1);
```

### 9.2. Bốn kỹ thuật cốt lõi

| Kỹ thuật | Cách làm | Vì sao |
|---|---|---|
| **1. Chia bước bằng `group()`** | `group('01. Login', () => {...})` | Đo thời gian từng bước (`group_duration`), báo cáo rõ ràng |
| **2. Truyền dữ liệu** | `group()` trả về giá trị hàm bên trong `return` | Kết quả bước trước (id) là đầu vào bước sau |
| **3. Dừng sớm** | `return null` trong group + `if (!x) return;` ngoài group | Tránh lỗi "giả" dây chuyền ở các bước sau |
| **4. Dọn dẹp + xác minh** | Xoá/huỷ dữ liệu test, rồi **gọi lại** để chắc đã xoá thật | Không để rác; bắt được bug "trả 200 nhưng không làm" |

`return null` vs `return`:

| Vị trí | Câu lệnh | Thoát khỏi |
|---|---|---|
| Trong group | `return null` | Hàm trong group → gán `null` cho biến |
| Ngoài group | `return` | Hàm chính → kết thúc vòng, k6 tự bắt đầu vòng mới |

### 9.3. Chọn dữ liệu ngẫu nhiên

```js
// src/lib/utils.js
export function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
```

| Biểu thức | Ví dụ (20 phần tử) |
|---|---|
| `Math.random()` | `0.734` (0 ≤ x < 1) |
| `* arr.length` | `14.68` |
| `Math.floor(...)` | `14` (index 0–19) |

Dùng `floor`, **không** dùng `round` (`19.6` → `20` → vượt index).

**Lọc dữ liệu hợp lệ trước khi chọn** — tránh lỗi do *dữ liệu* bị hiểu nhầm là lỗi *server*:

```js
const available = res.json('data.variants').filter((v) => v.active && v.stockQuantity > 0);
if (available.length === 0) return null;   // hết hàng: không phải lỗi server → không dùng check
return randomItem(available).id;
```

**Hai cách lấy dữ liệu ngẫu nhiên:**

| | Mỗi vòng gọi API danh sách | Lấy 1 lần trong `setup()` |
|---|---|---|
| Request/vòng | Nhiều hơn | Ít hơn |
| Giống user thật | ✅ | ❌ |
| Dùng khi | Test **flow** | Test riêng 1 API |

> Không dùng `size` lớn (ví dụ 100) trong vòng lặp tải — response nặng, lệch so với user thật (app thường hiển thị 12–20 sp/trang).

### 9.4. Ví dụ flow mua hàng hoàn chỉnh

```
setup()  POST /api/auth/login         → token
01       GET  /api/addresses          → addressId   (ưu tiên isDefault)
02       GET  /api/products           → productId   (ngẫu nhiên)
03       GET  /api/products/:id       → variantId   (lọc còn hàng, ngẫu nhiên)
04       POST /api/cart/items         → kiểm tra giỏ có variant vừa thêm
05       POST /api/orders/from-cart   → orderId     (status 201)
06       POST /api/orders/:id/cancel  → dọn dẹp     (nên có)
```

```js
// Bước 1: địa chỉ mặc định, không có thì lấy cái đầu
const addresses = res.json('data');
const address = addresses.find((a) => a.isDefault) || addresses[0];

// Bước 4: xác nhận giỏ có món vừa thêm
'addItem: giỏ có sản phẩm vừa thêm': (r) =>
  r.status === 200 && (r.json('data.items') || []).some((i) => i.variantId === variantId),

// Bước 5: chỉ đặt đúng món vừa thêm
placeOrderFromCart(token, { addressId, variantIds: [variantId] });
```

> ⚠️ API tạo dữ liệu (đặt hàng, thanh toán) **tạo bản ghi thật** và có thể **trừ tồn kho**. Chỉ chạy trên DB local/test, luôn có bước dọn dẹp, chọn sản phẩm tồn kho đủ lớn. **Không bao giờ** chạy trên production khi chưa được phép.

### 9.5. Debug flow trước khi chạy tải

```js
buy: { executor: 'per-vu-iterations', exec: 'buyProduct', vus: 1, iterations: 1 }
```

---

## 10. JavaScript cần biết khi viết k6

| Cú pháp | Ví dụ | Ý nghĩa |
|---|---|---|
| Arrow function 1 dòng | `(r) => r.status === 200` | Tự `return` kết quả |
| Arrow function có `{ }` | `(r) => { ...; return x; }` | Phải viết `return` |
| Toán tử ba ngôi | `ok ? res.json('token') : null` | `if/else` gọn 1 dòng |
| Giá trị mặc định | `__ENV.X \|\| 'smoke'` | Vế trái rỗng → dùng vế phải |
| `&&` ngắn mạch | `r.status === 200 && r.json(...)` | Vế trái sai → không chạy vế phải |
| `!!x` | `!!r.json('token')` | Ép về `true`/`false` |
| `===` | `a === b` | So sánh cả giá trị và kiểu (dùng thay `==`) |
| Template string | `` `${BASE_URL}/api/x` `` | Ghép chuỗi có biến |
| Destructuring | `function ({ sessions }) {...}` | Lấy trường từ object |
| Tham số mặc định | `function f({ a, b = 'COD' })` | Không truyền thì dùng mặc định |
| `Array.isArray(x)` | | Có phải mảng không |
| `.filter(fn)` | `arr.filter((v) => v.active)` | Giữ phần tử thoả điều kiện |
| `.find(fn)` | `arr.find((a) => a.isDefault)` | Phần tử **đầu tiên** thoả, không có → `undefined` |
| `.some(fn)` | `arr.some((x) => x.id === id)` | Có **ít nhất 1** phần tử thoả → `true` |
| `.map(fn)` | `arr.map((u) => u.phone)` | Biến đổi từng phần tử |

**Import/export:** tên trong `{ }` khi import phải **trùng chính xác** tên sau `export function`; đường dẫn file phải đúng từng ký tự, **kể cả đuôi `.js`**.

```js
// apis/order.api.js
export function placeOrderFromCart(...) {}
// tests/flow.test.js
import { placeOrderFromCart } from '../apis/order.api.js';
```

---

## 11. Debug — đọc lỗi và sửa lỗi

### 11.1. Lỗi xuất hiện theo từng lớp

| Lớp | Thời điểm | Ví dụ thông báo | Nguyên nhân thường gặp |
|---|---|---|---|
| 1. Nạp file | Ngay khi chạy | `open .../x.js: no such file or directory` | Sai tên/đường dẫn file, thiếu `.js` |
| 2. Import | Ngay khi chạy | `No matching export in "x.js" for import "y"` | Tên import ≠ tên export |
| 3. Cú pháp | Ngay khi chạy | `Illegal return statement`, `ReferenceError: x is not defined` | Ngoặc `{}` đóng sai chỗ, biến chưa khai báo |
| 4. Cấu hình | Trước khi chạy | `json: unknown field "iterations"` | Trường không hợp lệ với executor |
| 5. Runtime | Khi chạy | `fail(...)` trong setup, request lỗi | Login sai, server không chạy |
| 6. Kỳ vọng | Sau khi chạy | Check ✗, threshold ✗ | Check sai (ví dụ 200 thay vì 201), dữ liệu sai |

> Đọc **dòng `level=error` đầu tiên** — luôn chỉ ra file, dòng và nguyên nhân.

### 11.2. Công cụ

```bash
k6 inspect src/tests/flow.test.js     # kiểm tra import/cú pháp/options, không gửi request
```

```js
console.log(`status=${res.status} body=${res.body}`);   // xem giá trị thật — XOÁ khi chạy tải
console.log(`VU ${__VU} - vòng ${__ITER}: id = ${id}`);
```

### 11.3. Lỗi hay gặp

- **Code nằm ngoài hàm**: dấu `}` đóng hàm quá sớm → các bước sau chạy ở init context (k6 cấm gửi HTTP ở đó). Dùng **Shift + Option + F** để format, click vào `{` để thấy `}` tương ứng.
- **Đảo thứ tự tham số**: `getProduct(productId, token)` thay vì `(token, productId)` → URL chứa token, header chứa id.
- **Import nhầm**: import `post` nhưng dùng `get`.
- **Đọc mảng như object**: `data.variants.id` → `undefined`.
- **Copy code từ ví dụ khác** mà quên đổi cấu trúc request/response (body, vị trí token, scheme xác thực).

---

## 12. Đọc báo cáo kết quả

```
█ THRESHOLDS
  checks              ✓ 'rate>0.99'  rate=100.00%
  http_req_duration   ✓ 'p(95)<500'  p(95)=128.81ms
  http_req_failed     ✓ 'rate<0.01'  rate=0.00%

█ TOTAL RESULTS
  ✓ placeOrder: status 201
  ✗ some check
    ↳ 80% — ✓ 8 / ✗ 2

  http_req_duration....: avg=51ms min=18ms med=29ms max=152ms p(90)=105ms p(95)=128ms
  http_reqs............: 6
  iteration_duration...: avg=5.16s
  iterations...........: 1
  vus_max..............: 1
```

| Chỉ số | Ý nghĩa |
|---|---|
| `checks` | Tỉ lệ check đúng |
| `http_req_duration` | Thời gian phản hồi (avg/min/med/max/p90/p95) |
| `http_req_failed` | Tỉ lệ request lỗi (ngoài 200–399) |
| `http_reqs` | Tổng số request (gồm cả setup) |
| `iteration_duration` | Thời gian 1 vòng (gồm cả `sleep`) |
| `iterations` | Số vòng đã chạy |
| `vus` / `vus_max` | Số VU đang chạy / tối đa |
| `dropped_iterations` | Vòng không chạy được (thiếu VU với arrival-rate) |

- ✓ = đạt, ✗ = không đạt. Bất kỳ threshold nào ✗ → test **FAIL**, exit code ≠ 0.
- Threshold khai báo cho API mà test không gọi sẽ hiện `p(95)=0s` — vô hại, nhưng nên tách threshold theo từng test cho gọn.

---

## 13. Giám sát với Prometheus + Grafana

> Đã triển khai và kiểm chứng trong project. Hướng dẫn cài đặt chi tiết từng bước, cách kiểm tra sau mỗi bước và bảng xử lý sự cố nằm trong file riêng: **[prometheus-grafana-setup.md](prometheus-grafana-setup.md)**. Mục này chỉ tóm tắt phần lý thuyết cần nắm.

### 13.1. Kiến trúc

```
┌──────┐  remote write (đẩy)  ┌────────────┐   PromQL (hỏi)  ┌─────────┐
│  k6  │ ───────────────────► │ Prometheus │ ◄────────────── │ Grafana │
└──────┘   :9090/api/v1/write │   :9090    │                 │  :3001  │
 chạy trên máy thật           └────────────┘                 └─────────┘
                                    └──── cả hai chạy trong Docker ────┘
```

- **k6** tự đẩy metrics qua output `experimental-prometheus-rw` (có sẵn trong k6).
- **Prometheus** lưu dữ liệu theo thời gian, nhờ đó so sánh được giữa các lần chạy.
- **Grafana** vẽ biểu đồ **realtime**, cho thấy *lúc nào* hệ thống bắt đầu chậm, điều mà bảng tóm tắt cuối test không cho thấy.
- **k6 chạy trên máy thật**, không chạy trong container. API nằm ở `localhost` của máy, còn `localhost` bên trong container lại là chính container đó.

### 13.2. Các file cấu hình

| File | Vai trò |
|---|---|
| `docker-compose.yml` | Dựng `prometheus` (cổng 9090) và `grafana` (cổng 3001 trên máy, 3000 trong container) |
| `infra/prometheus/prometheus.yml` | Cấu hình tối thiểu. **Không cần khai báo k6**, vì k6 tự đẩy dữ liệu vào |
| `infra/grafana/provisioning/datasources/datasource.yml` | Tự tạo data source Prometheus với `uid: prometheus` |
| `infra/grafana/provisioning/dashboards/dashboards.yml` | Chỉ cho Grafana biết thư mục chứa dashboard JSON |
| `infra/grafana/dashboards/k6-dashboard.json` | Dashboard "k6 Prometheus" (grafana.com, ID **19665**) |
| `.env.example` / `.env` | URL remote write và danh sách trend stats |
| `scripts/run.sh` | Chạy test với `testid` riêng, bật output Prometheus, lưu kết quả JSON vào `reports/` |

**Provisioning** nghĩa là Grafana đọc file cấu hình lúc khởi động và tự tạo data source và dashboard, không cần bấm tay trên giao diện. Ai clone project về cũng có cấu hình giống hệt.

### 13.3. Bốn điều bắt buộc phải có

| Điều kiện | Thiếu thì sao |
|---|---|
| Prometheus chạy với cờ `--web.enable-remote-write-receiver` | k6 báo lỗi `404` khi đẩy dữ liệu |
| Biến môi trường `K6_PROMETHEUS_RW_TREND_STATS="p(90),p(95),p(99),avg,min,max"` | Không có p95/p99 để vẽ biểu đồ |
| Data source dùng `url: http://prometheus:9090` (**tên service**) | Grafana không kết nối được. Trong container, `localhost` là chính container Grafana |
| Mỗi lần chạy có `--tag testid=<duy nhất>` | Không phân biệt được các lần chạy trên dashboard |

### 13.4. Chạy hằng ngày

```bash
docker compose up -d
```

```bash
./scripts/run.sh src/tests/profile.test.js smoke
```

Sau đó mở http://localhost:3001 → **Dashboards → k6 → k6 Prometheus** → chọn `testid` mà `run.sh` in ra → chọn khoảng thời gian bao trùm lúc test chạy.

### 13.5. Metric trong Prometheus

| Metric | Ý nghĩa | PromQL ví dụ |
|---|---|---|
| `k6_vus` | Số VU | `sum(k6_vus{testid="$testid"})` |
| `k6_http_reqs_total` | Tổng request (cộng dồn) | `sum(rate(k6_http_reqs_total{testid="$testid"}[$__rate_interval]))` → RPS |
| `k6_http_req_duration_p95` | p95 (đơn vị **giây**) | `max by (name) (k6_http_req_duration_p95{testid="$testid"})` |
| `k6_http_req_failed_rate` | Tỉ lệ lỗi | `avg(k6_http_req_failed_rate{testid="$testid"})` |
| `k6_checks_rate` | Tỉ lệ check đạt | `avg by (check) (k6_checks_rate{testid="$testid"})` |

- `rate(...)` đổi một bộ đếm cộng dồn thành tốc độ mỗi giây.
- `max by (name)` tách mỗi API thành một đường, nhờ tag `name` gắn trong `lib/http.js`.

### 13.6. Những lỗi đã gặp khi dựng

| Lỗi | Nguyên nhân | Bài học |
|---|---|---|
| `run.sh` dừng ngay với lỗi `syntax error near unexpected token '('`, không có dữ liệu trên Grafana | `.env` thiếu dấu nháy quanh `p(90),...` | `source .env` đọc file như script bash. Giá trị có `( ) & \| ; $` hoặc dấu cách phải bọc trong dấu nháy |
| Grafana báo `port is already allocated` | Cổng 3000 đã bị một Grafana Homebrew chiếm | Dùng `lsof` để xem chương trình đang chiếm cổng, rồi đổi cổng bên trái (`"3001:3000"`). Gọi `/api/health` để chắc đang mở đúng Grafana |
| Không thấy thư mục `k6` trong Dashboards | `dashboards.yml` đặt trong `dashboards/` thay vì `provisioning/dashboards/` | Grafana chỉ đọc cấu hình provisioning trong `provisioning/` |
| Panel báo "Datasource not found" | JSON tải từ grafana.com chứa `${DS_PROMETHEUS}` | Biến này chỉ được tự thay khi import qua giao diện. Nạp bằng provisioning thì phải dùng `sed` để thay bằng `uid` của data source |

### 13.7. Bước nâng cao

k6 chỉ cho biết API **chậm**. Muốn biết **vì sao** chậm, cần xem CPU, RAM và DB connection của backend: cho Prometheus scrape thêm metrics của backend (Spring Boot Actuator, node-exporter), rồi đặt cạnh metrics k6 trên cùng một dashboard.

---

## 14. Nguyên tắc chuyên nghiệp

1. **Smoke trước, load sau.**
2. **Mỗi lần chạy một `testid`** để so sánh trước/sau tối ưu.
3. **Gắn tag `name`** cho mọi request có tham số động trong URL.
4. **Ngưỡng lấy từ SLO thật**, không tự đoán.
5. **Không test production** khi chưa được phép; có profile riêng và giới hạn chặt.
6. **Theo dõi cả phía server** (CPU, RAM, DB), không chỉ số liệu k6.
7. **Máy chạy k6 cũng là nút thắt** — CPU máy k6 > ~80% thì kết quả không còn tin cậy.
8. **Có think time** (`sleep`) để tải giống người thật.
9. **Nhiều tài khoản test**, không dồn mọi VU vào một tài khoản.
10. **Check nội dung**, không chỉ status code.
11. **Dọn dữ liệu test** và **xác minh** đã dọn thật.
12. **Không hardcode bí mật**; dùng `__ENV` + `.env` (gitignore).
13. **Không để `console.log`** khi chạy tải.
14. **Server công cộng** (ví dụ app demo) chỉ chạy tải nhỏ; tải lớn thì dựng local.

---

## 15. Bài học thực tế

### 15.1. API trả "thành công" nhưng không làm gì

`DELETE /api/cart/items/{variantId}` trả **200** nhưng item **vẫn còn** trong giỏ (thử cả `variantId` lẫn `cartItemId`). Bài học: sau thao tác xoá/cập nhật, **gọi lại API đọc** để xác minh. Đây đúng là loại bug mà test có check nội dung sẽ bắt được.

### 15.2. Tài liệu Swagger không khớp thực tế

`POST /api/orders/from-cart` — Swagger ghi **200**, server thật trả **201 Created**. Dấu hiệu nhận biết: check `status 200` fail nhưng `http_req_failed = 0%`. Bài học: xác nhận status thật bằng Postman hoặc `console.log`, và báo backend sửa tài liệu.

### 15.3. Dùng Swagger để tra API

Backend Spring thường có `/v3/api-docs` (JSON) và `/swagger-ui/index.html`. Dùng để tra: endpoint, body schema (trường bắt buộc, enum), query params — trước khi viết file `apis/`.

### 15.4. Hai endpoint đặt hàng khác body

| Endpoint | Body |
|---|---|
| `POST /api/orders` (mua ngay) | `{ addressId, paymentMethod, items: [{ variantId, quantity }], couponCode, note }` |
| `POST /api/orders/from-cart` (mua từ giỏ) | `{ addressId, paymentMethod, variantIds: [...], couponCode, note }` |

Gửi nhầm body sang endpoint kia → **400**.

### 15.5. Test tạo dữ liệu thật

Mỗi vòng flow mua hàng tạo 1 đơn và trừ tồn kho. Chạy tải không có bước huỷ → DB đầy đơn rác, sản phẩm dần hết hàng → test fail vì **hết hàng** chứ không phải vì server chậm.

### 15.6. Token hết hạn trong test dài

Token lấy trong `setup()` được dùng suốt bài test. Với test dài (soak nhiều giờ), token có thể **hết hạn giữa chừng** → request bắt đầu trả **401** hàng loạt, dễ bị hiểu nhầm là server lỗi. Hỏi backend thời hạn token; nếu ngắn hơn thời gian test thì cần cơ chế đăng nhập lại (ví dụ VU tự login lại khi gặp 401).

### 15.7. Nhiều VU dùng chung một tài khoản

Với công thức xoay vòng, khi số VU > số tài khoản, nhiều VU dùng **chung một tài khoản** → thao tác trên **cùng một giỏ hàng**: VU này thêm món A, VU kia thêm món B vào cùng giỏ; cùng đặt hàng từ giỏ có thể gây **tranh chấp (race condition)**. Kết quả test bị nhiễu bởi chính cách chia dữ liệu. Trước khi tăng tải flow có trạng thái theo user, tạo đủ tài khoản test (ví dụ qua API đăng ký) sao cho **số tài khoản ≥ số VU**.

---

## 16. Thuật ngữ

| Thuật ngữ | Giải thích |
|---|---|
| **VU** | Virtual User — người dùng ảo |
| **Iteration** | Một lần chạy hết hàm chính |
| **`__VU`** | Số thứ tự VU hiện tại (bắt đầu từ 1) |
| **`__ITER`** | Số thứ tự vòng lặp của VU hiện tại (bắt đầu từ 0) |
| **Session** | Phiên đăng nhập — cặp tài khoản + token |
| **Race condition** | Tranh chấp khi nhiều luồng cùng thao tác một dữ liệu |
| **Think time** | Thời gian nghỉ giữa các thao tác (`sleep`) |
| **RPS** | Requests Per Second — số request mỗi giây |
| **Throughput** | Thông lượng — lượng công việc xử lý được trên đơn vị thời gian |
| **Latency** | Độ trễ — thời gian phản hồi |
| **Percentile (p95, p99)** | Giá trị mà 95%/99% mẫu nhỏ hơn |
| **SLO** | Service Level Objective — mục tiêu chất lượng dịch vụ (ví dụ p95 < 300ms) |
| **Check** | Kiểm tra từng response |
| **Threshold** | Tiêu chí PASS/FAIL cho cả bài test |
| **Scenario** | Một kịch bản tải trong `options.scenarios` |
| **Executor** | Cách k6 phân bổ VU/vòng lặp cho scenario |
| **Closed model** | Tải điều khiển theo số VU |
| **Open model** | Tải điều khiển theo tốc độ đến (arrival rate) |
| **Group** | Nhóm request thành một bước có tên |
| **Tag** | Nhãn gắn vào metric để lọc (`name`, `testid`, ...) |
| **Cardinality** | Số chuỗi metric khác nhau; quá nhiều → Prometheus chậm |
| **Init context** | Giai đoạn nạp file, không được gửi HTTP |
| **Remote write** | Cơ chế đẩy metrics vào Prometheus |
| **Provisioning** | Cấu hình Grafana tự động bằng file |
