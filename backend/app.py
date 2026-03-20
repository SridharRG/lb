"""
Backend HTTP service for the Traefik Load Balancer Demo.

Each instance identifies itself via SERVICE_NAME env var.
Exposes Prometheus metrics at /metrics.
"""

import datetime
import os
import socket
import time
from functools import wraps

from flask import Flask, jsonify, request
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    Counter,
    Gauge,
    Histogram,
    generate_latest,
)

app = Flask(__name__)

# ── Identity ──────────────────────────────────────────────────────────────────
SERVICE_NAME = os.environ.get("SERVICE_NAME", socket.gethostname())
COLOR        = os.environ.get("COLOR", "#607D8B")
VERSION      = os.environ.get("VERSION", "1.0.0")
HOSTNAME     = socket.gethostname()

# ── Prometheus Metrics ────────────────────────────────────────────────────────
REQUEST_COUNT = Counter(
    "backend_requests_total",
    "Total number of HTTP requests processed",
    ["service", "method", "endpoint", "http_status"],
)

REQUEST_LATENCY = Histogram(
    "backend_request_duration_seconds",
    "HTTP request latency in seconds",
    ["service", "method", "endpoint"],
    buckets=[0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0],
)

REQUESTS_IN_PROGRESS = Gauge(
    "backend_requests_in_progress",
    "Number of HTTP requests currently in progress",
    ["service", "method", "endpoint"],
)

# ── Decorator — auto-instrument any route ────────────────────────────────────
def track(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        endpoint = request.path
        method   = request.method
        REQUESTS_IN_PROGRESS.labels(
            service=SERVICE_NAME, method=method, endpoint=endpoint
        ).inc()
        start = time.time()
        status = "500"
        try:
            response = f(*args, **kwargs)
            # Flask routes can return (body, status_code) or just body
            status = str(response[1]) if isinstance(response, tuple) else "200"
            return response
        except Exception:
            status = "500"
            raise
        finally:
            duration = time.time() - start
            REQUEST_COUNT.labels(
                service=SERVICE_NAME,
                method=method,
                endpoint=endpoint,
                http_status=status,
            ).inc()
            REQUEST_LATENCY.labels(
                service=SERVICE_NAME, method=method, endpoint=endpoint
            ).observe(duration)
            REQUESTS_IN_PROGRESS.labels(
                service=SERVICE_NAME, method=method, endpoint=endpoint
            ).dec()
    return wrapper


# ── Routes ────────────────────────────────────────────────────────────────────

@app.route("/")
@track
def index():
    """Main endpoint — returns service identity + request info."""
    return jsonify(
        {
            "service":    SERVICE_NAME,
            "hostname":   HOSTNAME,
            "color":      COLOR,
            "version":    VERSION,
            "timestamp":  datetime.datetime.utcnow().isoformat() + "Z",
            "message":    f"Hello from {SERVICE_NAME}! 🚀",
            "request": {
                "method":     request.method,
                "path":       request.path,
                "remote_ip":  request.headers.get("X-Forwarded-For", request.remote_addr),
                "user_agent": request.headers.get("User-Agent", "unknown"),
                "request_id": request.headers.get("X-Request-Id", ""),
            },
        }
    )


@app.route("/health")
def health():
    """Health-check endpoint — used by Traefik's built-in health checks.

    IMPORTANT: This is intentionally NOT instrumented with @track so that
    health-check traffic does not pollute request metrics.
    """
    return (
        jsonify(
            {
                "status":    "healthy",
                "service":   SERVICE_NAME,
                "hostname":  HOSTNAME,
                "timestamp": datetime.datetime.utcnow().isoformat() + "Z",
            }
        ),
        200,
    )


@app.route("/info")
@track
def info():
    """Returns detailed service information."""
    safe_env = {
        k: v
        for k, v in os.environ.items()
        if k
        not in {
            "PATH",
            "LS_COLORS",
            "TERM",
            "HOME",
            "HOSTNAME",
            "PWD",
            "SHLVL",
            "_",
        }
    }
    return jsonify(
        {
            "service":  SERVICE_NAME,
            "hostname": HOSTNAME,
            "color":    COLOR,
            "version":  VERSION,
            "env":      safe_env,
        }
    )


@app.route("/slow")
@track
def slow():
    """Simulates a slow response. Pass ?delay=<seconds> (max 5s).

    Useful for demonstrating latency metrics in Grafana.
    """
    try:
        delay = float(request.args.get("delay", "0.5"))
    except ValueError:
        delay = 0.5
    delay = max(0.0, min(delay, 5.0))   # clamp between 0 and 5 seconds
    time.sleep(delay)
    return jsonify(
        {
            "service":   SERVICE_NAME,
            "hostname":  HOSTNAME,
            "delay_sec": delay,
            "message":   f"Slow response from {SERVICE_NAME} after {delay:.2f}s",
        }
    )


@app.route("/error")
@track
def error():
    """Simulates a 500 error. Useful for testing error-rate graphs."""
    return (
        jsonify(
            {
                "error":   "Simulated internal server error",
                "service": SERVICE_NAME,
                "code":    500,
            }
        ),
        500,
    )


@app.route("/status/<int:code>")
@track
def status(code: int):
    """Returns any HTTP status code on demand, e.g. /status/404."""
    if code not in range(100, 600):
        code = 400
    return jsonify({"service": SERVICE_NAME, "status_code": code}), code


@app.route("/metrics")
def metrics():
    """Prometheus metrics endpoint — scraped by prometheus every 15 s."""
    return generate_latest(), 200, {"Content-Type": CONTENT_TYPE_LATEST}


# ── Main ──────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    print(f"[{SERVICE_NAME}] Starting on :{port}")
    app.run(host="0.0.0.0", port=port, debug=False)
