FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    JIBRIL_DATA_DIR=/data \
    YTDLP_PATH=/opt/yt-dlp/bin/yt-dlp

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates \
       git \
       ffmpeg \
       gosu \
       fonts-dejavu-core \
       fonts-noto-core \
       python3 \
       python3-venv \
       build-essential \
       pkg-config \
       libcairo2-dev \
       libpango1.0-dev \
       libjpeg-dev \
       libsqlite3-dev \
       libgif-dev \
       librsvg2-dev \
    && git clone --filter=blob:none --no-checkout https://github.com/cybersifat050/sifat-goat-bot.git /opt/sifat-goat-bot \
    && cd /opt/sifat-goat-bot \
    && git sparse-checkout init --no-cone \
    && git sparse-checkout set --no-cone '/scripts/cmds/' '/scripts/events/' '/func/' '/languages/' '/database/' '/logger/' '/bot/handler/' '/bot/autoUptime.js' '/bot/custom.js' \
    && git checkout 1b8c799814424cd2b6fdfb8416a1273565a89216 \
    && cd /app \
    && python3 -m venv /opt/yt-dlp \
    && /opt/yt-dlp/bin/pip install --no-cache-dir --upgrade "yt-dlp[default]" \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --package-lock-only --ignore-scripts --no-audit --no-fund \
    && npm ci --omit=dev --no-audit --no-fund

COPY . .
RUN ln -s /app/utils.js /opt/sifat-goat-bot/utils.js \
    && mkdir -p /data && chown -R node:node /app /data

EXPOSE 3000
CMD ["sh", "-c", "chown -R node:node \"$JIBRIL_DATA_DIR\" && exec gosu node node index.js"]
