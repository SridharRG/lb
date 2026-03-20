/**
 * k6 Load Test Script — Traefik Load Balancer Demo
 *
 * Run with Docker:
 *   docker compose --profile load-test up k6
 *
 * Run manually (custom params):
 *   docker run --rm --network traefik-net \
 *     -e TARGET_URL=http://traefik \
 *     -v $(pwd)/k6:/scripts \
 *     grafana/k6:latest run \
 *     --vus 50 --duration 3m \
 *     /scripts/load-test.js
 *
 * Environment variables:
 *   TARGET_URL   — Base URL to target  (default: http://traefik)
 *   K6_VUS       — Number of VUs       (default: 50, overridden by CLI)
 *   K6_DURATION  — Test duration       (default: 3m, overridden by CLI)
 */

import http       from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend, Gauge } from "k6/metrics";
import { randomIntBetween, randomItem } from "https://jslib.k6.io/k6-utils/1.4.0/index.js";

// ── Custom Metrics ────────────────────────────────────────────────────────────
const errorRate       = new Rate("custom_error_rate");
const requestDuration = new Trend("custom_request_duration_ms");
const successCount    = new Counter("custom_success_requests");
const errorCount      = new Counter("custom_error_requests");
const backendTracker  = new Counter("custom_backend_requests");

// ── Test Options ──────────────────────────────────────────────────────────────
export const options = {
  // Realistic traffic pattern: warm-up → sustain → spike → cool-down
  stages: [
    { duration: "30s", target: 10  },   // Ramp up slowly
    { duration: "30s", target: 30  },   // Build load
    { duration: "60s", target: 50  },   // Sustained load
    { duration: "30s", target: 100 },   // Spike (demonstrates pressure)
    { duration: "30s", target: 50  },   // Back to normal
    { duration: "30s", target: 20  },   // Wind down
    { duration: "10s", target: 0   },   // Ramp down
  ],

  // SLO thresholds — test fails if these are breached
  thresholds: {
    // 95% of requests must complete in under 500ms
    http_req_duration: ["p(95)<500", "p(99)<1000"],
    // Error rate must stay below 5%
    custom_error_rate: ["rate<0.05"],
    // At least 95% of requests must succeed
    http_req_failed: ["rate<0.05"],
  },
};

// ── Configuration ─────────────────────────────────────────────────────────────
const BASE_URL = __ENV.TARGET_URL || "http://traefik";

// Endpoints to hit, with relative weights
const ENDPOINTS = [
  { path: "/",           weight: 70 },  // 70% — main endpoint
  { path: "/health",     weight: 15 },  // 15% — health check
  { path: "/info",       weight: 10 },  // 10% — info endpoint
  { path: "/slow?delay=0.1", weight: 3 },  // 3%  — slightly slow
  { path: "/error",      weight: 2  },  // 2%  — intentional errors (for graph demo)
];

// Pre-compute cumulative weights for weighted random selection
const totalWeight = ENDPOINTS.reduce((sum, e) => sum + e.weight, 0);

function weightedRandomEndpoint() {
  let r = Math.random() * totalWeight;
  for (const ep of ENDPOINTS) {
    r -= ep.weight;
    if (r <= 0) return ep.path;
  }
  return "/";
}

// ── Common Headers ────────────────────────────────────────────────────────────
const DEFAULT_HEADERS = {
  "Accept": "application/json",
  "X-Load-Test": "k6",
};

// ── Helper: parse backend name from response body ─────────────────────────────
function extractBackend(body) {
  try {
    const json = JSON.parse(body);
    return json.service || json.hostname || "unknown";
  } catch (_) {
    return "unknown";
  }
}

// ── Virtual User Scenario ─────────────────────────────────────────────────────
export default function () {
  const path  = weightedRandomEndpoint();
  const url   = `${BASE_URL}${path}`;
  const start = Date.now();

  const response = http.get(url, {
    headers: DEFAULT_HEADERS,
    timeout: "10s",
    tags: { endpoint: path },
  });

  const duration = Date.now() - start;
  const success  = response.status >= 200 && response.status < 400;

  // ── Assertions ─────────────────────────────────────────────────────────────
  const checks = check(response, {
    "status is 2xx or 3xx": (r) => r.status >= 200 && r.status < 400,
    "response time < 2000ms": (r) => r.timings.duration < 2000,
    "response has body": (r) => r.body && r.body.length > 0,
  });

  // ── Custom Metrics ─────────────────────────────────────────────────────────
  errorRate.add(!success);
  requestDuration.add(duration, { endpoint: path });

  if (success) {
    successCount.add(1);
    // Track which backend served this request (for distribution visibility)
    const backend = extractBackend(response.body);
    backendTracker.add(1, { backend });
  } else {
    errorCount.add(1, { status: String(response.status) });
  }

  // ── Think Time ─────────────────────────────────────────────────────────────
  // Simulates real users: pause between requests (0.2s – 1.5s)
  sleep(Math.random() * 1.3 + 0.2);
}

// ── Setup ─────────────────────────────────────────────────────────────────────
export function setup() {
  console.log(`[k6] Starting load test against: ${BASE_URL}`);
  console.log(`[k6] Stages: ramp-up → sustained → spike → cool-down`);

  // Warm-up: single request to verify connectivity
  const r = http.get(`${BASE_URL}/health`);
  if (r.status !== 200) {
    console.warn(`[k6] WARNING: Health check returned ${r.status} — is Traefik running?`);
  } else {
    console.log(`[k6] Health check passed ✓`);
  }

  return { baseUrl: BASE_URL };
}

// ── Teardown ──────────────────────────────────────────────────────────────────
export function teardown(data) {
  console.log(`[k6] Load test complete. Target was: ${data.baseUrl}`);
  console.log(`[k6] Check Grafana at http://HOST:3000 to review metrics`);
}

// ── Smoke Test Scenario (quick validation, 1 VU, 30s) ─────────────────────────
// To run smoke test instead: k6 run --env SMOKE=true load-test.js
export function handleSummary(data) {
  const totalReqs   = data.metrics.http_reqs?.values?.count || 0;
  const errorRate_  = (data.metrics.http_req_failed?.values?.rate * 100 || 0).toFixed(2);
  const p95         = (data.metrics.http_req_duration?.values?.["p(95)"] || 0).toFixed(0);
  const rps         = (data.metrics.http_reqs?.values?.rate || 0).toFixed(1);

  const summary = `
╔══════════════════════════════════════════════════════════╗
║              k6 Load Test Summary                        ║
╠══════════════════════════════════════════════════════════╣
║  Target URL   : ${BASE_URL.padEnd(41)}║
║  Total Reqs   : ${String(totalReqs).padEnd(41)}║
║  RPS          : ${String(rps + " req/s").padEnd(41)}║
║  Error Rate   : ${String(errorRate_ + "%").padEnd(41)}║
║  P95 Latency  : ${String(p95 + " ms").padEnd(41)}║
╠══════════════════════════════════════════════════════════╣
║  View results : http://HOST:3000 (Grafana)               ║
╚══════════════════════════════════════════════════════════╝
`;

  console.log(summary);

  // Return nothing — do not write to file (just print to stdout)
  return {};
}
