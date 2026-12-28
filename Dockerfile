FROM node:22-slim AS node_runtime

# Stamp build_info.json from git (or build-args) and strip .git so the final
# image reports the exact commit date and hash without shipping git metadata.
FROM python:3.12-slim AS source
RUN apt-get update -qq >/dev/null \
    && apt-get install --no-install-recommends -y -qq git >/dev/null \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY . ./
ARG RAINY_VERSION=""
ARG RAINY_COMMIT=""
ARG RAINY_COMMIT_DATE=""
RUN python3 utils/about.py --write-build-info \
    && rm -rf .git

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MALLOC_ARENA_MAX=2 \
    OMP_NUM_THREADS=2 \
    OPENBLAS_NUM_THREADS=2 \
    MKL_NUM_THREADS=2 \
    NUMEXPR_NUM_THREADS=2

WORKDIR /app

# ffmpeg is required by yt-dlp and Remotion for audio/video processing.
# fpcalc (Chromaprint) powers acoustic-fingerprint duplicate detection.
# The remaining shared libraries power Remotion's Chrome Headless Shell for Wrapped videos.
RUN apt-get update -qq >/dev/null \
    && apt-get install --no-install-recommends -y -qq \
        ca-certificates \
        ffmpeg \
        libchromaprint-tools \
        libnss3 \
        libnspr4 \
        libatk1.0-0 \
        libatk-bridge2.0-0 \
        libcups2 \
        libdrm2 \
        libdbus-1-3 \
        libxkbcommon0 \
        libxcomposite1 \
        libxdamage1 \
        libxfixes3 \
        libxrandr2 \
        libgbm1 \
        libpango-1.0-0 \
        libcairo2 \
        libexpat1 \
        fonts-liberation \
        >/dev/null \
    && (apt-get install --no-install-recommends -y -qq libasound2t64 >/dev/null 2>&1 \
        || apt-get install --no-install-recommends -y -qq libasound2 >/dev/null) \
    && rm -rf /var/lib/apt/lists/*

# Deno: the JavaScript runtime yt-dlp uses to solve YouTube's player
# challenges. Without one, most formats fail with HTTP 403.
COPY --from=denoland/deno:bin /deno /usr/local/bin/deno

# Node.js 22 LTS: powers the Remotion Wrapped video renderer.
COPY --from=node_runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node_runtime /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Install Remotion renderer dependencies & pre-fetch Chrome Headless Shell
# in its own cached layer so Wrapped videos work out-of-the-box in Docker.
COPY wrapped-video/package.json wrapped-video/package-lock.json ./wrapped-video/
RUN cd /app/wrapped-video \
    && npm ci --no-audit --no-fund \
    && npx remotion browser ensure

COPY --from=source /src ./
RUN chmod +x /app/docker-entrypoint.sh

EXPOSE 6969

ENTRYPOINT ["/app/docker-entrypoint.sh"]
# Threads: every Rainy Connect device holds one request open (its command
# stream) and so does every chat client, on top of the audio streams, so a
# handful per worker is not enough.
CMD ["gunicorn", "--bind", "0.0.0.0:6969", "--workers", "1", "--threads", "32", "--timeout", "120", "--keep-alive", "20", "app:app"]
