import http from 'k6/http';
import { config } from '../config/env.js';

// Tag "name" gom các URL động (vd /api/products/1, /2, ...) về 1 chuỗi metric,
// tránh cardinality explosion trên Prometheus/Grafana.
function buildParams(name, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { headers, tags: { name } };
}

export function get(path, { name, token } = {}) {
  return http.get(`${config.baseUrl}${path}`, buildParams(name || `GET ${path}`, token));
}

export function post(path, body, { name, token } = {}) {
  return http.post(
    `${config.baseUrl}${path}`,
    JSON.stringify(body),
    buildParams(name || `POST ${path}`, token),
  );
}
