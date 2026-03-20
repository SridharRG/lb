# Traefik Load Balancer Demo — Complete Guide

> **Live demo showcasing Traefik v3 as a load balancer with Prometheus metrics, Grafana dashboards, and k6 load testing.**

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Folder Structure](#2-folder-structure)
3. [Prerequisites](#3-prerequisites)
4. [Quick Start (one command)](#4-quick-start)
5. [Access the Services](#5-access-the-services)
6. [Run the Load Test](#6-run-the-load-test)
7. [Interpret the Grafana Graphs](#7-interpret-the-grafana-graphs)
8. [Simulate Backend Failure (Failover Demo)](#8-simulate-backend-failure)
9. [Caddy Integration (VPS)](#9-caddy-integration-vps)
10. [How Traefik Routing Works (Deep Dive)](#10-how-traefik-routing-works)
11. [How Health Checks Work Internally](#11-how-health-checks-work)
12. [How Prometheus Metrics Reflect Load Balancing](#12-prometheus-metrics-explained)
13. [Extend to More Backends](#13-extend-to-more-backends)
14. [Common Pitfalls](#14-common-pitfalls)
15. [Troubleshooting](#15-troubleshooting)

---

## 1. Architecture Overview

```
Internet / Browser
        │
        ▼
┌──────────────────┐
│   Caddy (host)   │  ← TLS termination, port 80/443
│  your-domain.com │
└────────┬─────────┘
         │ reverse_proxy localhost:9080
         ▼
┌──────────────────────────────────────────────────────┐
│                   Docker Network: traefik-net         │
│                                                       │
│  ┌───────────────────────────────────────────────┐   │
│  │           Traefik v3  (:80 internal)          │   │
│  │        Dashboard + Metrics  (:8080)           │   │
│  └──────────┬──────────────────────────────────┘   │
│             │  Round-Robin Load Balancing             │
│      ┌──────┼──────────────────┐                     │
│      ▼      ▼                  ▼                     │
│  backend1  backend2        backend3                  │
│  (:8000)   (:8000)          (:8000)                  │
│  Python    Python           Python                   │
│  Flask     Flask            Flask                    │
│                                                       │
│  ┌────────────┐   ┌────────────┐                     │
│  │ Prometheus │   │  Grafana   │                     │
│  │  (:9090)   │   │  (:3000)   │                     │
│  └────────────┘   └────────────┘                     │
└──────────────────────────────────────────────────────┘
```

**Data Flow:**
- Client → Caddy (SSL/TLS) → Traefik (port 9080) → backend (round-robin)
- Prometheus scrapes: Traefik `:8080/metrics` + each backend `:8000/metrics`
- Grafana reads from Prometheus and displays real-time graphs

---

## 2. Folder Structure

```
lb/
├── docker-compose.yml          # All services orchestrated here
├── Caddyfile                   # Sample Caddy config (merge into your existing one)
├── instructions.md             # This file
│
├── traefik/
│   └── traefik.yml             # Traefik static config (API, entrypoints, metrics)
│
├── backend/
│   ├── Dockerfile              # Multi-stage Python image
│   ├── requirements.txt        # Flask + prometheus-client
│   └── app.py                  # Flask app with /metrics endpoint
│
├── prometheus/
│   └── prometheus.yml          # Scrape targets: traefik + all 3 backends
│
├── grafana/
│   ├── provisioning/
│   │   ├── datasources/
│   │   │   └── datasource.yml  # Auto-configure Prometheus datasource
│   │   └── dashboards/
│   │       └── dashboard.yml   # Auto-load dashboards from disk
│   └── dashboards/
│       └── traefik-lb.json     # Full Grafana dashboard (12 panels)
│
└── k6/
    └── load-test.js            # Realistic load test script
```

---

## 3. Prerequisites

| Requirement | Version | Check |
|-------------|---------|-------|
| Docker Engine | 24+ | `docker --version` |
| Docker Compose | v2+ | `docker compose version` |
| Available Ports | 9080, 8080, 3000, 9090 | `ss -tlnp \| grep -E '9080\|8080\|3000\|9090'` |
| Disk Space | ~1 GB | `df -h .` |

**Port usage:**

| Port | Service | Purpose |
|------|---------|---------|
| `9080` | Traefik | HTTP entrypoint (Caddy forwards here) |
| `8080` | Traefik | Dashboard + Prometheus metrics |
| `3000` | Grafana | Web UI |
| `9090` | Prometheus | Web UI + API |

> **Note:** Backends (port 8000) are NOT exposed to the host — they are only reachable inside the Docker network. Traefik routes to them internally.

---

## 4. Quick Start

### Step 1 — Clone / Enter the directory

```bash
cd lb/
```

### Step 2 — Build and start everything

```bash
docker compose up -d --build
```

This command:
- Builds the `lb-backend:latest` image from `./backend/`
- Starts: Traefik, backend1, backend2, backend3, Prometheus, Grafana
- Creates the `traefik-net` Docker network
- Grafana auto-provisions the Prometheus datasource and dashboard

### Step 3 — Verify all containers are running

```bash
docker compose ps
```

Expected output:
```
NAME         STATUS          PORTS
traefik      Up (healthy)    0.0.0.0:9080->80/tcp, 0.0.0.0:8080->8080/tcp
backend1     Up (healthy)
backend2     Up (healthy)
backend3     Up (healthy)
prometheus   Up (healthy)    0.0.0.0:9090->9090/tcp
grafana      Up (healthy)    0.0.0.0:3000->3000/tcp
```

### Step 4 — Verify load balancing works

Send 9 requests — you should see round-robin distribution (each backend responds ~3 times):

```bash
for i in $(seq 1 9); do
  curl -s http://localhost:9080/ | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['service'])"
done
```

Expected output (order will vary):
```
backend-1
backend-2
backend-3
backend-1
backend-2
backend-3
backend-1
backend-2
backend-3
```

---

## 5. Access the Services

### Traefik Dashboard
```
http://YOUR_VPS_IP:8080/dashboard/
```
- Shows all routers, services, middleware
- Click on "HTTP Services" → "app@docker" to see all 3 backends
- Green = healthy, Red = failing health check
- **Note:** The trailing slash after `dashboard/` is required

### Grafana
```
http://YOUR_VPS_IP:3000
Username: admin
Password: demo1234
```
- The dashboard "Traefik Load Balancer — Live Demo" is pre-loaded
- Auto-refreshes every 5 seconds
- Anonymous view access is enabled (no login required for viewing)

### Prometheus
```
http://YOUR_VPS_IP:9090
```
- Try these queries in the "Graph" tab:
  - `rate(backend_requests_total[1m])` — request rate per backend
  - `up{job="backends"}` — which backends are alive
  - `traefik_service_requests_total` — Traefik's own counters

### Individual Backends (direct)
The backends are not exposed to the host. To test one directly:
```bash
docker exec -it backend1 curl localhost:8000/
docker exec -it backend2 curl localhost:8000/info
docker exec -it backend3 curl localhost:8000/metrics
```

---

## 6. Run the Load Test

### Option A — Using Docker Compose profile (recommended)

```bash
docker compose --profile load-test up k6
```

This runs the k6 container with:
- **50 virtual users** (concurrent)
- **~3 minute** staged ramp-up/sustain/spike/cool-down pattern
- Targets: `http://traefik` (internal Docker network)

### Option B — Custom parameters

```bash
docker run --rm \
  --network traefik-net \
  -e TARGET_URL=http://traefik \
  -v "$(pwd)/k6:/scripts" \
  grafana/k6:0.51.0 run \
    --vus 100 \
    --duration 5m \
    /scripts/load-test.js
```

### Option C — Quick smoke test (5 VUs, 30 seconds)

```bash
docker run --rm \
  --network traefik-net \
  -v "$(pwd)/k6:/scripts" \
  grafana/k6:0.51.0 run \
    --vus 5 \
    --duration 30s \
    /scripts/load-test.js
```

### k6 Output Explained

```
✓ status is 2xx or 3xx    ←  All checks passing
✓ response time < 2000ms

http_req_duration p(95)=45ms   ← 95% of requests under 45ms
http_req_failed   rate=0.02%   ← 0.02% error rate (from /error endpoint)
http_reqs         12430 / 69.1/s ← Total requests / requests per second
```

---

## 7. Interpret the Grafana Graphs

Open Grafana → **Traefik Load Balancer — Live Demo** dashboard.

### Panel: "Request Rate per Backend (req/s)"
**What to look for:** Three roughly equal lines (green=backend-1, blue=backend-2, orange=backend-3).  
**Good sign:** Lines stay close together → round-robin is working perfectly.  
**Alert sign:** One line drops to zero → that backend is down or unhealthy.

### Panel: "Traffic Distribution %"
**What to look for:** Donut chart showing ~33% per slice when all backends are healthy.  
**Demo tip:** Kill backend2, watch the orange slice disappear and the remaining two grow to ~50% each.

### Panel: "Error Rate per Backend"
**What to look for:** Flat at 0 normally.  
**Demo tip:** Hit `http://YOUR_VPS_IP:9080/error` repeatedly → spikes appear.

### Panel: "P50/P95/P99 Latency"
**What to look for:** P95 < 100ms under normal load, P50 < 30ms.  
**Demo tip:** Hit `http://YOUR_VPS_IP:9080/slow?delay=0.5` → watch P95 spike.

### Panel: "Backend Scrape Up/Down History"
**What to look for:** All three lines at 1 (green).  
**Demo tip:** `docker stop backend2` → that backend's line drops to 0.

### Panel: "Traefik Service P95 Latency"
**What it shows:** Latency as measured by Traefik (adds its own routing overhead, usually < 1ms).

### Panel: "Traefik — Response Code Distribution"
**What to look for:** Mostly "200" bar. Red bars = errors being proxied by Traefik.

---

## 8. Simulate Backend Failure

This is the most impressive part of the demo.

### Scenario: Kill one backend and watch automatic failover

**Terminal 1 — Watch live traffic:**
```bash
watch -n 0.5 'curl -s http://localhost:9080/ | python3 -c "import sys,json; d=json.load(sys.stdin); print(d[\"service\"])"'
```

**Terminal 2 — Kill backend2:**
```bash
docker stop backend2
```

**What you'll observe:**
1. Terminal 1: `backend-2` disappears from the output within ~10 seconds
2. Grafana: Traffic distribution shifts from 33%/33%/33% to 50%/50%
3. Grafana: "Backend Scrape Up/Down History" → backend2 line drops to 0
4. Traefik dashboard: backend2 turns red under "app@docker" service

**Bring it back:**
```bash
docker start backend2
```

Traefik will detect it passing health checks within 10 seconds and route to it again.

### Scenario: Trigger errors on one backend

```bash
# Make backend1 return 500 errors
for i in $(seq 1 50); do curl -s http://localhost:9080/error > /dev/null; done
```

Watch the "Error Rate per Backend" panel spike.

### Scenario: Simulate high latency on one backend

```bash
# Repeatedly hit the slow endpoint
for i in $(seq 1 20); do curl -s "http://localhost:9080/slow?delay=1.5" > /dev/null & done
```

Watch P95/P99 latency spike in Grafana.

---

## 9. Caddy Integration (VPS)

If you already run Caddy on your VPS host:

### Step 1 — Edit your Caddyfile

Add these blocks to your existing `/etc/caddy/Caddyfile` (replace `YOUR_DOMAIN`):

```
your-app.example.com {
    reverse_proxy localhost:9080 {
        header_up X-Real-IP {remote_host}
        header_up X-Forwarded-For {remote_host}
        header_up X-Forwarded-Proto {scheme}
    }
}

traefik.example.com {
    reverse_proxy localhost:8080
}

grafana.example.com {
    reverse_proxy localhost:3000
}
```

### Step 2 — Reload Caddy

```bash
caddy reload --config /etc/caddy/Caddyfile
# OR
systemctl reload caddy
```

### Step 3 — Test

```bash
curl https://your-app.example.com/health
```

### Port Mapping Clarification

```
Caddy host → port 9080 → Traefik container (mapped 9080:80)
                          Traefik routes to backends on traefik-net
```

Traefik's Docker containers communicate on the **internal Docker network** (`traefik-net`). Caddy on the host communicates with Traefik via the **published port** `9080`.

---

## 10. How Traefik Routing Works

### 1. Service Discovery via Docker Labels

When Traefik starts, it connects to the Docker socket and watches for container events. For every running container with `traefik.enable=true`, it reads the labels.

```yaml
# Example labels on backend1
traefik.enable=true
traefik.http.routers.app.rule=PathPrefix(`/`)       # Match all paths
traefik.http.routers.app.entrypoints=web             # Use port 80
traefik.http.routers.app.service=app                 # Route to service "app"
traefik.http.services.app.loadbalancer.server.port=8000
```

When backend1, backend2, and backend3 **all declare the same service name** (`app`), Traefik automatically creates a load balancer with all three as **servers in the pool**.

### 2. Router → Service → Load Balancer

```
Request arrives at entrypoint "web" (:80)
        │
        ▼
   ROUTER "app"
   Rule: PathPrefix("/")  → matches ALL requests
        │
        ▼
   SERVICE "app" (load balancer)
   ┌────────────────────────┐
   │ server: backend1:8000  │ ← weight: 1
   │ server: backend2:8000  │ ← weight: 1
   │ server: backend3:8000  │ ← weight: 1
   └────────────────────────┘
        │
        ▼
   Chosen backend (round-robin)
```

### 3. Round-Robin Algorithm

Traefik uses **weighted round-robin** by default:
- Each backend starts with weight=1
- Requests are distributed in sequence: 1→2→3→1→2→3→...
- When a backend fails health checks, it is removed from rotation
- When it recovers, it re-enters the rotation

### 4. Live Reconfiguration

Traefik watches Docker events in real-time (`watch: true` in config). When you:
- `docker stop backend2` → Traefik removes it from the pool within seconds
- `docker start backend2` → Traefik adds it back after it passes health checks

**No restart of Traefik required.**

---

## 11. How Health Checks Work

### Configuration

```yaml
# Labels on backend containers
traefik.http.services.app.loadbalancer.healthcheck.path=/health
traefik.http.services.app.loadbalancer.healthcheck.interval=10s
traefik.http.services.app.loadbalancer.healthcheck.timeout=5s
```

### Health Check Lifecycle

```
Every 10 seconds, Traefik sends:
  GET http://backend1:8000/health

If response is 200 → backend is HEALTHY → included in load balancer
If response is non-200 OR timeout → backend is UNHEALTHY

After 1 failed check → backend removed from rotation
After 1 successful check → backend re-added
```

### The /health Endpoint

Our Flask backend returns:
```json
{
  "status": "healthy",
  "service": "backend-1",
  "hostname": "abc123def456",
  "timestamp": "2024-01-15T10:30:00Z"
}
```

**Important:** The `/health` endpoint is intentionally NOT instrumented with Prometheus metrics, so health-check traffic doesn't pollute request rate graphs.

### Traefik Dashboard — Health Status

In the Traefik dashboard at `http://HOST:8080/dashboard/`:
- Go to **HTTP** → **Services** → **app@docker**
- Each backend URL shows a green/red indicator
- Green = passing health checks, Red = failing

### Prometheus Health Metric

Prometheus tracks backend reachability separately with:
```
up{job="backends", instance="backend1"} = 1   # backend1 is reachable
up{job="backends", instance="backend2"} = 0   # backend2 is down
```

This is set by Prometheus itself when the scrape succeeds/fails (not by Traefik).

---

## 12. Prometheus Metrics Explained

### Metrics from Traefik (`job="traefik"`)

| Metric | Labels | Meaning |
|--------|--------|---------|
| `traefik_service_requests_total` | service, code, method | Total requests handled by service "app@docker" |
| `traefik_service_request_duration_seconds` | service, le | Latency histogram at service level |
| `traefik_entrypoint_requests_total` | entrypoint, code, method | Requests entering through port 80 |
| `traefik_router_requests_total` | router, code, method, service | Requests processed by router "app@docker" |

### Metrics from Backends (`job="backends"`)

| Metric | Labels | Meaning |
|--------|--------|---------|
| `backend_requests_total` | service, method, endpoint, http_status | Per-backend request count |
| `backend_request_duration_seconds` | service, method, endpoint, le | Per-backend latency histogram |
| `backend_requests_in_progress` | service, method, endpoint | Current concurrent requests |

### Key Queries for Load Balancing Visibility

**Per-backend request rate:**
```promql
sum by (service) (rate(backend_requests_total{endpoint="/"}[1m]))
```

**Traffic distribution as percentage:**
```promql
sum by (service) (rate(backend_requests_total[5m])) 
/ ignoring(service) group_left 
sum(rate(backend_requests_total[5m]))
```

**P95 latency per backend:**
```promql
histogram_quantile(0.95, sum by (service, le) (
  rate(backend_request_duration_seconds_bucket{endpoint="/"}[5m])
))
```

**How round-robin is reflected in metrics:**
Under steady load, each backend should show the same request rate. The `sum by (service)` query will show 3 nearly identical lines — this is visual proof of round-robin working.

---

## 13. Extend to More Backends

### Add a 4th backend

In `docker-compose.yml`, copy the `backend3` block and add:

```yaml
  backend4:
    build:
      context: ./backend
      dockerfile: Dockerfile
    image: lb-backend:latest
    container_name: backend4
    restart: unless-stopped
    environment:
      SERVICE_NAME: backend-4
      PORT: "8000"
      COLOR: "#9C27B0"   # Purple
    networks:
      - traefik-net
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.app.rule=PathPrefix(`/`)"
      - "traefik.http.routers.app.entrypoints=web"
      - "traefik.http.routers.app.service=app"
      - "traefik.http.services.app.loadbalancer.server.port=8000"
      - "traefik.http.services.app.loadbalancer.healthcheck.path=/health"
      - "traefik.http.services.app.loadbalancer.healthcheck.interval=10s"
      - "traefik.http.services.app.loadbalancer.healthcheck.timeout=5s"
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')"]
      interval: 10s
      timeout: 5s
      retries: 3
      start_period: 15s
```

Add to `prometheus/prometheus.yml` under backends targets:
```yaml
- "backend4:8000"
```

Apply:
```bash
docker compose up -d backend4
```

Traefik auto-discovers the new backend. **No restart needed.**

### Scale using `--scale`

Alternatively, rename the service to `backend` and scale it:
```bash
docker compose up -d --scale backend=5
```

Each replica gets its own container name like `lb-backend-1`, `lb-backend-2`, etc.

---

## 14. Common Pitfalls

### Pitfall 1: Sticky Sessions Break Round-Robin

**Problem:** If you enable sticky sessions (session affinity), all requests from one client always go to the same backend. Traffic distribution will look uneven.

**Solution for demo:** Ensure no sticky sessions. Traefik label to avoid:
```yaml
# DON'T add this for load balancing demo:
- "traefik.http.services.app.loadbalancer.sticky.cookie=true"
```

### Pitfall 2: Health Checks Too Slow

**Problem:** If `interval=60s`, it takes up to 60 seconds for Traefik to detect a dead backend.

**Our config:** `interval=10s` → failover within ~10 seconds.

### Pitfall 3: Prometheus Scrape Misses

**Problem:** Backends start after Prometheus, causing `up=0` at launch.

**Solution:** Our Prometheus config uses `start_period: 15s` on backend healthchecks. Wait 30 seconds after `docker compose up` before starting the load test.

### Pitfall 4: Network Name Mismatch

**Problem:** Traefik can't reach backends if they're on different Docker networks.

**Solution:** All containers share `traefik-net` (fixed name via `name: traefik-net` in compose). The Traefik config references `network: traefik-net`.

### Pitfall 5: Same Router Defined on Multiple Containers

**Problem:** Multiple containers defining the same `traefik.http.routers.app.rule` might cause conflicts.

**Behavior in Traefik v3:** The router is deduplicated. Only the service (load balancer pool) is merged. This is the intended use case and works correctly.

### Pitfall 6: Uneven Load Due to Long-Lived Connections

**Problem:** If clients use HTTP keep-alive with many requests per connection, round-robin happens per **connection**, not per request. A client with a persistent connection always hits the same backend.

**Solution for demo:** k6 uses short connections by default. Browser testing may show uneven distribution — this is normal behavior.

### Pitfall 7: `traefik.yml` Network Must Match Compose Network

**Problem:** If `network: traefik-net` in `traefik.yml` doesn't match the actual Docker network name, backends are unreachable.

**Solution:** We use `name: traefik-net` in docker-compose.yml to give the network a fixed, predictable name.

---

## 15. Troubleshooting

### Traefik shows no backends

```bash
# Check Traefik logs
docker logs traefik

# Check if backends are on the right network
docker network inspect traefik-net
```

### Requests return 502 Bad Gateway

```bash
# Check if backends are running
docker compose ps

# Test backend directly
docker exec traefik wget -qO- http://backend1:8000/health
```

### Grafana shows "No data"

```bash
# Check Prometheus is scraping successfully
curl http://localhost:9090/api/v1/targets

# Check backend metrics are exposed
curl http://localhost:9080/metrics  # through Traefik
docker exec backend1 curl localhost:8000/metrics
```

### k6 shows connection refused

```bash
# Ensure k6 is on the same network
docker run --rm --network traefik-net grafana/k6:0.51.0 run - <<< 'import http from "k6/http"; export default () => { http.get("http://traefik/health"); }'
```

### Port conflicts

```bash
# Find what's using a port
ss -tlnp | grep 9080
lsof -i :8080
```

### Reset everything

```bash
# Stop and remove all containers + volumes
docker compose down -v

# Rebuild from scratch
docker compose up -d --build
```

---

## Quick Reference Card

```bash
# Start everything
docker compose up -d --build

# Stop everything
docker compose down

# View logs
docker compose logs -f traefik
docker compose logs -f backend1

# Run load test
docker compose --profile load-test up k6

# Kill a backend (failover demo)
docker stop backend2

# Restart a backend
docker start backend2

# Scale backends (alternative approach)
docker compose up -d --scale backend=5

# Check Prometheus targets
curl http://localhost:9090/api/v1/targets | python3 -m json.tool

# Watch live request distribution
watch -n 1 'curl -s http://localhost:9080/ | python3 -c "import sys,json; print(json.load(sys.stdin)[\"service\"])"'
```

---

## Access URLs Summary

| Service | URL | Credentials |
|---------|-----|-------------|
| App (via Traefik) | `http://YOUR_VPS_IP:9080/` | — |
| Traefik Dashboard | `http://YOUR_VPS_IP:8080/dashboard/` | — |
| Grafana | `http://YOUR_VPS_IP:3000` | admin / demo1234 |
| Prometheus | `http://YOUR_VPS_IP:9090` | — |
| App health | `http://YOUR_VPS_IP:9080/health` | — |
| App metrics | `http://YOUR_VPS_IP:9080/metrics` | — |
| Slow endpoint | `http://YOUR_VPS_IP:9080/slow?delay=1` | — |
| Error endpoint | `http://YOUR_VPS_IP:9080/error` | — |
