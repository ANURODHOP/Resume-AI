# ─── Stage 1: Builder ────────────────────────────────────────────────────────
# Use the slim variant to minimise image size.  We install gcc for any C-extension
# wheels (e.g. cryptography) then discard it in the runtime stage.
FROM python:3.11-slim AS builder

WORKDIR /build

# Install build dependencies — kept minimal to reduce attack surface.
# gcc is required by the cryptography wheel; no other native deps needed.
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .

# --user installs packages into /root/.local which we copy to the runtime stage.
# --no-cache-dir avoids storing the pip cache in the image layer.
RUN pip install --no-cache-dir --user -r requirements.txt


# ─── Stage 2: Runtime ────────────────────────────────────────────────────────
# Start from a clean slim base — no build tools, no pip cache.
FROM python:3.11-slim AS runtime

# Security: run as a non-root user.
# --no-create-home avoids writing a home directory into the container FS.
RUN groupadd --gid 1001 appgroup \
    && useradd --uid 1001 --gid appgroup --no-create-home appuser

WORKDIR /app

# Copy the Python packages installed in the builder stage into the non-root
# user's local directory so they are on the PATH without needing root.
COPY --from=builder /root/.local /home/appuser/.local

# Copy application source code, owned by the non-root user.
COPY --chown=appuser:appgroup . .

# Ensure the package directories exist (they are created at build time from
# the COPY above, but this guards against an accidentally empty context).
RUN mkdir -p middleware services

# Switch to non-root user before any runtime commands.
USER appuser

# Add the user-local bin directory to PATH so uvicorn is found.
ENV PATH=/home/appuser/.local/bin:$PATH

# PYTHONPATH=/app allows imports like `from config import settings` to resolve
# correctly regardless of the working directory uvicorn starts in.
ENV PYTHONPATH=/app

# Prevent .pyc files from being written (saves disk I/O, irrelevant in containers).
ENV PYTHONDONTWRITEBYTECODE=1

# Disable output buffering so logs appear in real-time in `docker logs`.
ENV PYTHONUNBUFFERED=1

EXPOSE 8000

# Docker health-check using the /health endpoint.
# --start-period gives the service 20 seconds to initialise before health
# checks count as failures (avoids false restarts during cold start).
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
    CMD python -c "import httpx; httpx.get('http://localhost:8000/health').raise_for_status()"

# 2 workers for a CPU-bound workload (pdfminer text extraction).
# For higher throughput, scale horizontally via container replicas instead of
# increasing workers, since each worker loads pdfminer into memory.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
