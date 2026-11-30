# Single production image serving api (gunicorn), worker (celery), and beat (celery beat).
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Minimal OCR runtime: OCRmyPDF v17 uses pypdfium2 + Tesseract (no Ghostscript, no unpaper).
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tesseract-ocr \
        tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python dependencies first for layer caching.
COPY requirements.txt constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt -c constraints.txt

# Copy backend source.
COPY . .

# Create non-root user and collect static assets (Django admin + DRF) for WhiteNoise.
# Dummy build-only values satisfy settings.py fail-fast checks without baking real secrets.
RUN addgroup --system --gid 10001 paperpal \
    && adduser --system --uid 10001 --ingroup paperpal --no-create-home paperpal \
    && SECRET_KEY="build-only-collectstatic-placeholder-key-not-for-runtime-0000" \
       DATABASE_URL="postgres://build:build@localhost:5432/build" \
       DEBUG="False" \
       USE_R2="0" \
       SENTRY_DSN="" \
       python manage.py collectstatic --noinput \
    && chown -R paperpal:paperpal /app

USER paperpal

EXPOSE 8000

# gthread workers let concurrent SSE streams (AI chat) run without blocking the worker pool.
# Gunicorn reads its worker count from WEB_CONCURRENCY (set it in deploy/.env.prod to change it).
ENV WEB_CONCURRENCY=2
CMD ["gunicorn", "config.wsgi:application", \
     "--bind", "0.0.0.0:8000", \
     "--worker-class", "gthread", \
     "--threads", "4", \
     "--timeout", "120", \
     "--graceful-timeout", "30", \
     "--access-logfile", "-", \
     "--error-logfile", "-"]
