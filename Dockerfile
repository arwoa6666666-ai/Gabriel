FROM node:20-bookworm-slim AS sifat-runtime
ARG SIFAT_COMMIT=1b8c799814424cd2b6fdfb8416a1273565a89216

COPY scripts/sanitize-sifat-source.cjs /tmp/sanitize-sifat-source.cjs
COPY scripts/patch-sifat-messenger.cjs /tmp/patch-sifat-messenger.cjs
COPY scripts/sifat-messenger-bridge.cjs /tmp/sifat-messenger-bridge.cjs

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates git build-essential python3 pkg-config \
       libcairo2-dev libpango1.0-dev libjpeg-dev libsqlite3-dev libgif-dev librsvg2-dev \
    && git clone https://github.com/cybersifat050/sifat-goat-bot.git /opt/sifat-source \
    && git -C /opt/sifat-source checkout --detach "$SIFAT_COMMIT" \
    && node /tmp/sanitize-sifat-source.cjs /opt/sifat-source \
    && node /tmp/patch-sifat-messenger.cjs /opt/sifat-source \
    && cd /opt/sifat-source \
    && npm pkg set "dependencies.nexus-fca=git+https://github.com/Nexus-016/Nexus-fCA.git#581826eaf7f6284f36362649aeee03f349e6fd71" \
    && npm install --package-lock-only --ignore-scripts --no-audit --no-fund \
    && npm ci --omit=dev --no-audit --no-fund --engine-strict=false \
    && node -e "const p=require('./node_modules/nexus-fca/package.json'); if(p.version !== '5.4.0') throw new Error('Unexpected Nexus-FCA version: '+p.version); console.log('Nexus-FCA '+p.version+' installed as Sifat primary FCA')" \
    && rm -rf /var/lib/apt/lists/*

FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    JIBRIL_DATA_DIR=/data \
    SIFAT_SOURCE_DIR=/opt/sifat-source \
    SIFAT_SOURCE_COMMIT=nexus-fca-5.4.0-messenger-bridge-2026-12-24-r6 \
    SIFAT_NODE_BINARY=/opt/node20/node \
    YTDLP_PATH=/opt/yt-dlp/bin/yt-dlp

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates ffmpeg gosu fonts-dejavu-core fonts-noto-core \
       python3 python3-venv build-essential pkg-config \
       libcairo2-dev libpango1.0-dev libjpeg-dev libsqlite3-dev libgif-dev librsvg2-dev \
    && python3 -m venv /opt/yt-dlp \
    && /opt/yt-dlp/bin/pip install --no-cache-dir --upgrade "yt-dlp[default]" \
    && mkdir -p /opt/node20 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=sifat-runtime /opt/sifat-source /opt/sifat-source
COPY --from=sifat-runtime /usr/local/bin/node /opt/node20/node
COPY package*.json ./
RUN npm install --package-lock-only --ignore-scripts --no-audit --no-fund \
    && npm ci --omit=dev --no-audit --no-fund
COPY . .
RUN mkdir -p /data /opt/sifat-source/node_modules/nexus-fca/Fca_Database \
    && chown -R node:node /app /data /opt/sifat-source/node_modules/nexus-fca/Fca_Database

EXPOSE 3000
CMD ["sh", "-c", "chown -R node:node \"$JIBRIL_DATA_DIR\" && exec gosu node node index.js"]
