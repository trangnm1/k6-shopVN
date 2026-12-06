# Kết nối k6 → Prometheus → Grafana

> Hướng dẫn dựng hệ thống giám sát cho project k6, **đã chạy thử và kiểm chứng** trên macOS với Docker Desktop.
> Cập nhật lần cuối: 2026-12-06
>
> **Máy mới clone repo về?** Cấu hình đã có sẵn, chỉ cần làm theo [mục 11](#11-chạy-trên-một-máy-khác).

## Mục lục

0. [Tổng quan](#0-tổng-quan)
1. [Kiểm tra điều kiện](#1-kiểm-tra-điều-kiện)
2. [Dựng Prometheus](#2-dựng-prometheus)
3. [Cho k6 đẩy dữ liệu vào Prometheus](#3-cho-k6-đẩy-dữ-liệu-vào-prometheus)
4. [Dựng Grafana và kết nối Prometheus](#4-dựng-grafana-và-kết-nối-prometheus)
5. [Nạp dashboard k6 có sẵn](#5-nạp-dashboard-k6-có-sẵn)
6. [Chuẩn hoá cách chạy: .env và run.sh](#6-chuẩn-hoá-cách-chạy-env-và-runsh)
7. [Sử dụng hằng ngày](#7-sử-dụng-hằng-ngày)
8. [Tự tạo biểu đồ bằng PromQL](#8-tự-tạo-biểu-đồ-bằng-promql)
9. [Lệnh Docker thường dùng](#9-lệnh-docker-thường-dùng)
10. [Xử lý sự cố](#10-xử-lý-sự-cố)
11. [Chạy trên một máy khác](#11-chạy-trên-một-máy-khác)

---

## 0. Tổng quan

```
┌──────┐  remote write (đẩy)  ┌────────────┐   PromQL (hỏi)  ┌─────────┐
│  k6  │ ───────────────────► │ Prometheus │ ◄────────────── │ Grafana │
└──────┘   :9090/api/v1/write │   :9090    │                 │  :3001  │
 chạy trên máy thật           └────────────┘                 └─────────┘
                                    └──── cả hai chạy trong Docker ────┘
```

| Thành phần | Vai trò |
|---|---|
| **k6** | Chạy test và **tự đẩy** metrics sang Prometheus (output `experimental-prometheus-rw`, có sẵn trong k6) |
| **Prometheus** | Lưu metrics theo thời gian, nên so sánh được nhiều lần chạy với nhau |
| **Grafana** | Vẽ biểu đồ **realtime**, cho thấy *lúc nào* hệ thống bắt đầu chậm, điều mà bảng tóm tắt cuối test không cho thấy |

k6 chạy **trên máy thật**, không chạy trong container. Lý do là API cần test nằm ở `localhost` của máy, còn `localhost` bên trong container lại là chính container đó.

### Cấu trúc file

```
K6_SHOP_VN/
├── docker-compose.yml
├── .env.example                                    ← commit lên git
├── .env                                            ← KHÔNG commit (đã có trong .gitignore)
├── scripts/run.sh
├── reports/                                        ← kết quả JSON của từng lần chạy
└── infra/
    ├── prometheus/prometheus.yml
    └── grafana/
        ├── provisioning/
        │   ├── datasources/datasource.yml
        │   └── dashboards/dashboards.yml           ← phải nằm TRONG provisioning/
        └── dashboards/k6-dashboard.json
```

---

## 1. Kiểm tra điều kiện

```bash
docker info --format '{{.ServerVersion}}'
```

Lệnh in ra số phiên bản là được. Nếu báo lỗi, hãy mở Docker Desktop lên.

```bash
lsof -i :9090 -i :3001
```

Lệnh **không in ra gì** nghĩa là hai cổng còn trống.

> Project này dùng cổng **3001** cho Grafana vì cổng 3000 trên máy đã có một Grafana khác (cài bằng Homebrew) chiếm. Nếu máy bạn còn trống cổng 3000 thì dùng 3000 cũng được.

---

## 2. Dựng Prometheus

### 2.1. `infra/prometheus/prometheus.yml`

```yaml
global:
  scrape_interval: 15s

scrape_configs:
  # Prometheus tự theo dõi chính nó (để kiểm tra nó sống)
  - job_name: prometheus
    static_configs:
      - targets: ['localhost:9090']
```

File này **không cần khai báo gì cho k6**. Thông thường Prometheus tự **đi lấy** dữ liệu (scrape), nhưng với k6 thì ngược lại: k6 **tự đẩy** dữ liệu vào qua remote write.

### 2.2. Service `prometheus` trong `docker-compose.yml`

```yaml
services:
  prometheus:
    image: prom/prometheus:v3.0.1
    container_name: k6-prometheus
    command:
      - --config.file=/etc/prometheus/prometheus.yml
      - --web.enable-remote-write-receiver   # BẮT BUỘC: cho phép k6 đẩy metrics vào
      - --storage.tsdb.retention.time=30d    # giữ dữ liệu 30 ngày
    ports:
      - "9090:9090"
    volumes:
      - ./infra/prometheus/prometheus.yml:/etc/prometheus/prometheus.yml:ro
      - prometheus-data:/prometheus
    restart: unless-stopped
```

| Dòng | Ý nghĩa |
|---|---|
| `image: ...:v3.0.1` | **Ghim phiên bản cụ thể**, không dùng `latest`, để cả team chạy giống nhau |
| `--web.enable-remote-write-receiver` | Mở cổng nhận dữ liệu do k6 đẩy vào. **Thiếu cờ này thì k6 báo lỗi 404** |
| `"9090:9090"` | `cổng máy thật : cổng trong container` |
| `...:ro` | Gắn file cấu hình vào container ở chế độ chỉ đọc (read-only) |
| `prometheus-data:/prometheus` | **Volume**: dữ liệu vẫn còn khi tắt hoặc xoá container |
| `restart: unless-stopped` | Tự khởi động lại cùng Docker, trừ khi bạn chủ động tắt |

### 2.3. Khởi động và kiểm tra

```bash
docker compose up -d prometheus
```

```bash
curl -s http://localhost:9090/-/ready
```

✅ Kết quả mong đợi: `Prometheus Server is Ready.`

---

## 3. Cho k6 đẩy dữ liệu vào Prometheus

Nên làm bước này **trước khi dựng Grafana**, để chắc chắn đường từ k6 sang Prometheus đã thông.

```bash
K6_PROMETHEUS_RW_SERVER_URL=http://localhost:9090/api/v1/write K6_PROMETHEUS_RW_TREND_STATS="p(90),p(95),p(99),avg,min,max" k6 run -o experimental-prometheus-rw --tag testid=thu-nghiem-1 src/tests/profile.test.js
```

| Thành phần | Ý nghĩa |
|---|---|
| `K6_PROMETHEUS_RW_SERVER_URL` | Địa chỉ mà k6 đẩy dữ liệu tới |
| `K6_PROMETHEUS_RW_TREND_STATS` | Các chỉ số thời gian cần gửi. **Thiếu biến này thì không có p95/p99** |
| `-o experimental-prometheus-rw` | Bật output Prometheus |
| `--tag testid=...` | Gắn nhãn cho lần chạy này để lọc trên Grafana |

✅ Phần đầu output của k6 phải có dòng:

```
output: Prometheus remote write (http://localhost:9090/api/v1/write)
```

✅ Vào http://localhost:9090, mở tab **Query**, chạy truy vấn sau và phải thấy có kết quả:

```promql
k6_http_reqs_total{testid="thu-nghiem-1"}
```

---

## 4. Dựng Grafana và kết nối Prometheus

### 4.1. `infra/grafana/provisioning/datasources/datasource.yml`

```yaml
apiVersion: 1
datasources:
  - name: Prometheus
    uid: prometheus              # ID cố định, dashboard sẽ tham chiếu tới ID này
    type: prometheus
    access: proxy
    url: http://prometheus:9090  # tên SERVICE trong docker-compose, không phải localhost
    isDefault: true
    editable: false
```

**Provisioning** nghĩa là Grafana đọc file này lúc khởi động và **tự tạo kết nối**, không cần bấm tay trên giao diện. Ai clone project về cũng có ngay cấu hình giống nhau.

**Vì sao dùng `prometheus:9090` mà không dùng `localhost:9090`?**

```
Máy thật                     Mạng Docker
  │                         ┌──────────────────────────────┐
  ├─ localhost:9090 ───────►│ prometheus (service)  :9090  │
  ├─ localhost:3001 ───────►│ grafana    (service)  :3000  │
  │                         │   └─► http://prometheus:9090 │
  k6 dùng localhost         └──────────────────────────────┘
```

Grafana chạy **trong container**, nên `localhost` đối với nó là chính container Grafana. Các container trong cùng một `docker-compose` gọi nhau bằng **tên service**.

### 4.2. Service `grafana` trong `docker-compose.yml`

```yaml
  grafana:
    image: grafana/grafana:11.3.0
    container_name: k6-grafana
    ports:
      - "3001:3000"   # 3000 đã bị Grafana Homebrew chiếm
    environment:
      GF_AUTH_ANONYMOUS_ENABLED: "true"      # vào không cần đăng nhập
      GF_AUTH_ANONYMOUS_ORG_ROLE: Admin      # ⚠️ chỉ dùng cho máy local!
      GF_SECURITY_ADMIN_PASSWORD: admin
    volumes:
      - ./infra/grafana/provisioning:/etc/grafana/provisioning:ro
      - ./infra/grafana/dashboards:/var/lib/grafana/dashboards:ro
      - grafana-data:/var/lib/grafana
    depends_on:
      - prometheus
    restart: unless-stopped

volumes:
  prometheus-data:
  grafana-data:
```

| Dòng | Ý nghĩa |
|---|---|
| `"3001:3000"` | Trên máy thật vào cổng **3001**; bên trong container Grafana vẫn chạy ở 3000 |
| `./infra/grafana/provisioning → /etc/grafana/provisioning` | Nơi Grafana đọc cấu hình datasource và danh sách dashboard |
| `./infra/grafana/dashboards → /var/lib/grafana/dashboards` | Nơi chứa file JSON của dashboard |

> ⚠️ `GF_AUTH_ANONYMOUS_ORG_ROLE: Admin` cho **bất kỳ ai truy cập được cổng này** quyền quản trị. Cấu hình này chỉ dành cho máy cá nhân. Khi dựng trên server dùng chung, hãy xoá hai dòng `ANONYMOUS` và đặt mật khẩu mạnh.

### 4.3. Khởi động và kiểm tra

```bash
docker compose up -d
```

```bash
curl -s http://localhost:3001/api/health
```

✅ Kết quả phải có `"database": "ok"` và `"version": "11.3.0"`. Nếu ra phiên bản khác, bạn đang gọi nhầm vào một Grafana khác.

```bash
curl -s http://localhost:3001/api/datasources/uid/prometheus/health
```

✅ Kết quả mong đợi: `"message":"Successfully queried the Prometheus API."`

Trên giao diện, bạn cũng có thể kiểm tra ở **Connections → Data sources → Prometheus → Test**.

---

## 5. Nạp dashboard k6 có sẵn

Grafana Labs có dashboard chính thức tên **"k6 Prometheus"**, ID **19665**.

### Cách A: Import qua giao diện (nhanh, nhưng chỉ có trên máy bạn)

Vào **Dashboards → New → Import**, nhập `19665`, bấm **Load**, chọn data source **Prometheus**, rồi bấm **Import**.

### Cách B: Lưu vào project (cả team dùng chung)

**5.1. `infra/grafana/provisioning/dashboards/dashboards.yml`**

```yaml
apiVersion: 1
providers:
  - name: k6
    folder: k6                              # thư mục hiển thị trong Grafana
    type: file
    disableDeletion: true
    options:
      path: /var/lib/grafana/dashboards     # nơi Grafana tìm file .json
```

> ⚠️ File này phải nằm **trong `provisioning/dashboards/`**, không phải trong `dashboards/`. Đặt sai chỗ thì Grafana không đọc tới, và thư mục `k6` sẽ không xuất hiện.

**5.2. Tải JSON**

Vào https://grafana.com/grafana/dashboards/19665, bấm **Download JSON**, rồi lưu thành `infra/grafana/dashboards/k6-dashboard.json`.

**5.3. Thay biến data source**

File tải về có biến `${DS_PROMETHEUS}`. Grafana chỉ tự thay biến này khi bạn import qua giao diện. Khi nạp bằng provisioning thì **không có ai thay**, nên mọi panel sẽ báo "Datasource not found". Hãy thay bằng `uid` đã khai báo ở bước 4.1:

```bash
sed -i '' 's/\${DS_PROMETHEUS}/prometheus/g' infra/grafana/dashboards/k6-dashboard.json
```

`-i ''` là cú pháp của `sed` trên macOS. Trên Linux chỉ cần `-i`.

Kiểm tra lại. Phải tìm **đúng dạng biến**, tức là có `$` và dấu ngoặc nhọn:

```bash
grep -c '\${DS_PROMETHEUS}' infra/grafana/dashboards/k6-dashboard.json
```

✅ Kết quả phải là `0`.

> Nếu gõ `grep -c 'DS_PROMETHEUS'` (thiếu `${}`) thì kết quả sẽ là **2**. Đó là hai dòng `"name": "DS_PROMETHEUS"`, chỉ là **tên khai báo** chứ không phải biến cần thay. Kết quả 2 như vậy là bình thường.

**5.4. Nạp lại**

```bash
docker compose restart grafana
```

```bash
curl -s 'http://localhost:3001/api/search?type=dash-db'
```

✅ Kết quả phải có `"title":"k6 Prometheus"` và `"folderTitle":"k6"`.

---

## 6. Chuẩn hoá cách chạy: .env và run.sh

### 6.1. `.env.example` (commit lên git)

```bash
ENV=local
K6_PROMETHEUS_RW_SERVER_URL=http://localhost:9090/api/v1/write
K6_PROMETHEUS_RW_TREND_STATS="p(90),p(95),p(99),avg,min,max"   # phải có dấu nháy vì có ký tự ( )
```

Tạo file `.env` thật từ mẫu:

```bash
cp .env.example .env
```

> ⚠️ **Phải có dấu nháy** quanh `p(90),...`. `run.sh` nạp `.env` bằng lệnh `source`, tức là bash đọc file đó như một đoạn script, mà với bash thì `(` là ký tự đặc biệt. Thiếu dấu nháy sẽ gây lỗi `syntax error near unexpected token '('`, và script **dừng trước khi chạy k6**, nên không có dữ liệu nào lên Grafana.
>
> Quy tắc: giá trị có ký tự đặc biệt như `( ) & | ; $` hoặc dấu cách thì phải bọc trong dấu nháy.

Kiểm tra nhanh xem `.env` có hợp lệ không:

```bash
bash -c 'set -a; source .env; set +a; echo "OK: $K6_PROMETHEUS_RW_TREND_STATS"'
```

### 6.2. `scripts/run.sh`

```bash
#!/usr/bin/env bash
set -euo pipefail

TEST=${1:?"Cách dùng: ./scripts/run.sh <file-test> [profile]"}
PROFILE=${2:-smoke}

# Nạp biến từ .env nếu có
set -a; [ -f .env ] && source .env; set +a

# testid duy nhất cho mỗi lần chạy → lọc được trên Grafana
TESTID="$(basename "$TEST" .test.js)-${PROFILE}-$(date +%Y%m%d-%H%M%S)"
mkdir -p reports

echo "▶ $TEST | profile=$PROFILE | env=${ENV:-local} | testid=$TESTID"

k6 run \
  -e PROFILE="$PROFILE" \
  -e ENV="${ENV:-local}" \
  --tag testid="$TESTID" \
  -o experimental-prometheus-rw \
  --summary-export "reports/${TESTID}.json" \
  "$TEST"
```

| Dòng | Ý nghĩa |
|---|---|
| `set -euo pipefail` | Dừng ngay khi có lệnh lỗi hoặc khi dùng biến chưa khai báo |
| `${1:?"..."}` | Thiếu tham số thứ nhất thì in hướng dẫn và dừng |
| `${2:-smoke}` | Không truyền tham số thứ hai thì dùng `smoke` |
| `set -a; source .env; set +a` | Nạp mọi biến trong `.env` thành biến môi trường |
| `TESTID=...$(date ...)` | Ví dụ `profile-smoke-20261206-222602`; mỗi lần chạy có một tên riêng |
| `--summary-export` | Lưu kết quả tổng hợp ra file JSON để so sánh về sau |

Cấp quyền chạy cho script (chỉ cần làm một lần):

```bash
chmod +x scripts/run.sh
```

---

## 7. Sử dụng hằng ngày

**1. Bật hệ thống giám sát** (nếu chưa bật):

```bash
docker compose up -d
```

**2. Chạy test:**

```bash
./scripts/run.sh src/tests/profile.test.js smoke
```

✅ Output phải có dòng `output: Prometheus remote write (...)`, và có thêm file mới trong `reports/`.

**3. Xem kết quả:**

1. Mở http://localhost:3001
2. Vào **Dashboards → k6 → k6 Prometheus**
3. Ở ô **testid**, chọn lần chạy vừa xong (tên mà `run.sh` in ra ở dòng `▶ ...`)
4. Ở góc trên bên phải, chọn khoảng thời gian bao trùm lúc test chạy, ví dụ **Last 15 minutes**

> File test **tự khai báo scenario riêng**, như `buy-product-flow.js` dùng `per-vu-iterations`, sẽ bỏ qua tham số `PROFILE`.

---

## 8. Tự tạo biểu đồ bằng PromQL

Vào **Dashboards → New → Add visualization → Prometheus**, chuyển ô truy vấn sang chế độ **Code**.

| Biểu đồ | PromQL | Unit |
|---|---|---|
| Số VU | `sum(k6_vus{testid="$testid"})` | none |
| Số request mỗi giây | `sum(rate(k6_http_reqs_total{testid="$testid"}[$__rate_interval]))` | req/s |
| p95 theo API | `max by (name) (k6_http_req_duration_p95{testid="$testid"})` | seconds |
| Tỉ lệ lỗi | `avg(k6_http_req_failed_rate{testid="$testid"})` | percent (0.0–1.0) |
| Tỉ lệ check đạt, theo từng check | `avg by (check) (k6_checks_rate{testid="$testid"})` | percent (0.0–1.0) |

- **`$testid`** là biến của dashboard. Tạo ở **Dashboard settings → Variables → New variable**: Type chọn **Query**, Query nhập `label_values(k6_vus, testid)`.
- **`rate(...[...])`** tính tốc độ tăng mỗi giây của một bộ đếm. `k6_http_reqs_total` là tổng cộng dồn, nên phải dùng `rate` thì mới ra RPS.
- **`max by (name)`** gom dữ liệu theo tag `name` (gắn trong `lib/http.js`), mỗi API thành một đường trên biểu đồ.
- Metrics thời gian có đơn vị **giây**. Ví dụ `0.027` = 27ms.

---

## 9. Lệnh Docker thường dùng

| Mục đích | Lệnh |
|---|---|
| Bật | `docker compose up -d` |
| Xem trạng thái | `docker compose ps` |
| Xem log | `docker compose logs -f grafana` |
| Nạp lại sau khi sửa cấu hình | `docker compose restart grafana` |
| Áp dụng thay đổi trong `docker-compose.yml` (cổng, image, biến môi trường) | `docker compose up -d` |
| Tắt, **giữ** dữ liệu | `docker compose down` |
| Tắt và **xoá hết** dữ liệu | `docker compose down -v` ⚠️ mất toàn bộ lịch sử test |

---

## 10. Xử lý sự cố

| Triệu chứng | Nguyên nhân | Cách sửa |
|---|---|---|
| `run.sh` báo `syntax error near unexpected token '('` và không có dữ liệu | Thiếu dấu nháy trong `.env` | Bọc giá trị `p(90),...` trong dấu nháy kép (mục 6.1) |
| k6 báo `remote write ... 404` | Prometheus thiếu cờ `--web.enable-remote-write-receiver` | Thêm cờ này vào `docker-compose.yml`, rồi chạy `docker compose up -d` |
| k6 báo `connection refused` tới cổng 9090 | Prometheus chưa chạy | Chạy `docker compose ps` và xem log |
| Output của k6 **không có** dòng `output: Prometheus remote write` | Thiếu `-o experimental-prometheus-rw` | Chạy qua `run.sh` thay vì gõ `k6 run` trực tiếp |
| Có `k6_vus` nhưng **không có** `k6_http_req_duration_p95` | Thiếu `K6_PROMETHEUS_RW_TREND_STATS` | Kiểm tra lại `.env` |
| `ports are not available ... address already in use` | Cổng đang bị một chương trình khác chiếm | Dùng `lsof -nP -iTCP:<cổng> -sTCP:LISTEN` để xem chương trình nào, rồi đổi cổng bên trái (ví dụ `"3001:3000"`) |
| Vào Grafana thấy không có dashboard k6 và datasource | Đang mở **nhầm Grafana**, ví dụ bản Homebrew ở cổng 3000 | Gọi `/api/health` để xem phiên bản, và nhớ dùng đúng cổng 3001 |
| Không có thư mục `k6` trong Dashboards | `dashboards.yml` nằm sai chỗ | Chuyển file vào `infra/grafana/provisioning/dashboards/`, rồi chạy `docker compose restart grafana` |
| Nút Test của data source báo lỗi | `datasource.yml` dùng `localhost:9090` | Đổi thành `http://prometheus:9090` |
| Panel báo **"Datasource not found"** | Biến `${DS_PROMETHEUS}` chưa được thay | Làm lại mục 5.3 |
| Panel báo **"No data"** | Khoảng thời gian không trùng lúc test chạy, hoặc chưa chọn `testid` | Chỉnh khoảng thời gian và chọn lại `testid` |
| Sửa file cấu hình nhưng không thấy thay đổi | Container chưa nạp lại cấu hình | `docker compose restart <service>` |

Một số dòng `level=error` trong log Grafana **không ảnh hưởng** và có thể bỏ qua:

- `provisioning/plugins` và `provisioning/alerting`: `no such file or directory`. Project không dùng hai loại cấu hình này.
- `plugin xychart is already registered`: lỗi có sẵn của bản 11.3.0.

### Checklist cuối cùng

```
✅ docker compose ps                         → k6-prometheus Up, k6-grafana Up
✅ curl localhost:9090/-/ready                → Prometheus Server is Ready.
✅ curl localhost:3001/api/health             → "database": "ok", "version": "11.3.0"
✅ Datasource health                          → Successfully queried the Prometheus API.
✅ ./scripts/run.sh ...                       → có dòng "output: Prometheus remote write"
✅ Dashboards → k6 → k6 Prometheus → testid   → có biểu đồ
```

---

## 11. Chạy trên một máy khác

Mọi cấu hình đã nằm sẵn trong repo: `docker-compose.yml`, provisioning, dashboard JSON (đã thay `${DS_PROMETHEUS}`) và `run.sh` (đã có quyền chạy). Vì vậy, ở máy mới bạn **không phải làm lại các mục 2–6**. Chỉ cần làm các bước dưới đây.

### 11.1. Cài phần mềm (một lần)

| Phần mềm | macOS | Windows | Kiểm tra |
|---|---|---|---|
| Git | Có sẵn | git-scm.com (kèm **Git Bash**) | `git --version` |
| k6 | `brew install k6` | `winget install k6 --source winget` | `k6 version` |
| Docker Desktop | docker.com, cài xong **mở ứng dụng lên** | docker.com | `docker info --format '{{.ServerVersion}}'` |

> Trên Windows, chạy các lệnh bên dưới trong **Git Bash** hoặc **WSL**, vì `run.sh` là script bash.

### 11.2. Lấy code về

```bash
git clone git@github.com:trangnm1/k6-shopVN.git
```

```bash
cd k6-shopVN
```

Địa chỉ trên dùng SSH, nên máy mới cần có SSH key đã thêm vào GitHub. Nếu chưa có, dùng HTTPS: `https://github.com/trangnm1/k6-shopVN.git`.

### 11.3. Tạo file `.env`

`.env` không được đẩy lên git, nên phải tạo lại từ file mẫu:

```bash
cp .env.example .env
```

Nếu backend ShopVN **không chạy trên chính máy đó**, thêm vào cuối `.env` địa chỉ của backend:

```bash
BASE_URL="http://<IP-máy-chạy-backend>:8086"
```

`src/config/env.js` đã hỗ trợ sẵn `BASE_URL`. Vì `run.sh` nạp `.env` thành biến môi trường, k6 sẽ tự đọc được giá trị này.

### 11.4. Bật Prometheus và Grafana

```bash
docker compose up -d
```

Lần đầu chạy, Docker sẽ tải hai image `prom/prometheus:v3.0.1` và `grafana/grafana:11.3.0`, mất vài phút.

```bash
docker compose ps
```

```bash
curl -s http://localhost:3001/api/health
```

✅ Hai container đều `Up`, và kết quả health có `"database": "ok"`, `"version": "11.3.0"`.

### 11.5. Kiểm tra backend và tài khoản test

Thay `localhost:8086` bằng `BASE_URL` nếu bạn đã đặt ở mục 11.3:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8086/api/products
```

| Kết quả | Ý nghĩa |
|---|---|
| `200` hoặc `401` | Backend đang chạy |
| `000` | Backend chưa chạy, hoặc sai địa chỉ |

> ⚠️ Tài khoản trong `src/data/users.json` **phải tồn tại trong database** của backend mà máy mới gọi tới. Nếu không, `setup()` đăng nhập thất bại và test dừng ngay. Khi đó, tạo tài khoản đó trên backend, hoặc sửa `users.json` theo một tài khoản có sẵn.

### 11.6. Chạy test và xem dashboard

```bash
./scripts/run.sh src/tests/profile.test.js smoke
```

✅ Output có dòng `output: Prometheus remote write (...)`.

Sau đó mở http://localhost:3001 → **Dashboards → k6 → k6 Prometheus** → chọn `testid` mà `run.sh` in ra.

### 11.7. Lưu ý

| Tình huống | Cách xử lý |
|---|---|
| Máy mới còn trống cổng 3000 | Vẫn nên dùng 3001, để mọi máy giống nhau và tài liệu luôn đúng |
| Cổng 3001 hoặc 9090 bị chiếm | Xem chương trình đang dùng cổng bằng `lsof -nP -iTCP:3001 -sTCP:LISTEN`, rồi đổi cổng bên trái trong `docker-compose.yml` |
| Muốn thấy dữ liệu test cũ từ máy kia | **Không mang sang được.** Dữ liệu Prometheus nằm trong Docker volume riêng của từng máy, nên máy mới bắt đầu với dashboard trống |
| Muốn cả team xem **chung một** dashboard | Chỉ một máy hoặc server chạy `docker compose`. Các máy khác đặt `K6_PROMETHEUS_RW_SERVER_URL=http://<IP-máy-đó>:9090/api/v1/write` trong `.env`. Nhớ tắt quyền Admin ẩn danh của Grafana (xem mục 4.2) |
| Lấy code mới về | `git pull`, sau đó chạy `docker compose restart grafana` nếu có thay đổi trong `infra/` |
| Repo để **public** | `src/data/users.json` chứa tài khoản test, ai cũng đọc được. Nên đặt repo private nếu tài khoản đó dùng ở môi trường dùng chung |

### 11.8. Tóm tắt lệnh

```bash
git clone git@github.com:trangnm1/k6-shopVN.git && cd k6-shopVN && cp .env.example .env && docker compose up -d
```

```bash
./scripts/run.sh src/tests/profile.test.js smoke
```
