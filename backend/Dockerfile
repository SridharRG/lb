# ── Build Stage ───────────────────────────────────────────────────────────────
FROM python:3.12-slim AS builder

WORKDIR /install

COPY requirements.txt .
RUN pip install --no-cache-dir --prefix=/install/deps -r requirements.txt

# ── Runtime Stage ─────────────────────────────────────────────────────────────
FROM python:3.12-slim

# Non-root user for security
RUN useradd --create-home --shell /bin/sh appuser

WORKDIR /app

# Copy installed packages from builder
COPY --from=builder /install/deps /usr/local

# Copy application code
COPY app.py .

# Switch to non-root user
USER appuser

# Default env (overridden by docker-compose environment:)
ENV SERVICE_NAME=backend \
    PORT=8000 \
    COLOR="#607D8B" \
    VERSION="1.0.0"

EXPOSE 8000

# Use exec form so signals propagate correctly (clean shutdown)
CMD ["python", "app.py"]
