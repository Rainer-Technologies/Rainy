# Layer order matters here: the slow steps (PyTorch, pip, npm) come before
# anything that changes often (the Deno and Node images, the source code), so a
# normal update only rebuilds the last few layers.

FROM node:22-slim AS node_runtime

# Remotion renderer dependencies & Chrome Headless Shell, so Wrapped videos work
# out-of-the-box in Docker. A separate stage: it builds in parallel with the
# Python packages and neither one invalidates the other.
FROM node_runtime AS wrapped_deps
WORKDIR /app/wrapped-video
COPY wrapped-video/package.json wrapped-video/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund \
    && npx remotion browser ensure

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

# PyTorch (needed by stable-ts) is over 90% of the Python download, so it gets its
# own pinned layer: changing requirements.txt does not reinstall it. RAINY_TORCH
# is the PyTorch build: cu130 (NVIDIA GPU), cu126 (older GPUs such as the Tesla
# V100) or cpu (no GPU, about 3 GB less to download). See docs/GPU.md.
# The cache mounts keep the downloaded packages on the build host, out of the image.
ARG RAINY_TORCH=cu130
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --index-url "https://download.pytorch.org/whl/${RAINY_TORCH}" \
        "torch==2.14.1+${RAINY_TORCH}" "torchaudio==2.11.0+${RAINY_TORCH}"

COPY requirements.txt ./
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

# For the yt-dlp updates at runtime; the build steps above do want the cache.
ENV PIP_NO_CACHE_DIR=1

COPY --from=wrapped_deps /app/wrapped-video/node_modules ./wrapped-video/node_modules

# Deno: the JavaScript runtime yt-dlp uses to solve YouTube's player
# challenges. Without one, most formats fail with HTTP 403.
COPY --from=denoland/deno:bin /deno /usr/local/bin/deno

# Node.js 22 LTS: powers the Remotion Wrapped video renderer.
COPY --from=node_runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node_runtime /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

COPY --from=source /src ./
RUN chmod +x /app/docker-entrypoint.sh

EXPOSE 6969

ENTRYPOINT ["/app/docker-entrypoint.sh"]
# Threads: every Rainy Connect device holds one request open (its command
# stream) and so does every chat client, on top of the audio streams, so a
# handful per worker is not enough.
CMD ["gunicorn", "--bind", "0.0.0.0:6969", "--workers", "1", "--threads", "32", "--timeout", "120", "--keep-alive", "20", "app:app"]
