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