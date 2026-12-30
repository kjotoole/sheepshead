# syntax=docker/dockerfile:1
# Multi-stage BuildKit build for The Sheepshead Fold (Expo Web SPA + same-origin Auth API on Google Cloud Run)

# 1. Dependency installation layer (isolated from EXPO_PUBLIC_* args so config changes never bust npm ci)
FROM node:26-alpine AS deps

WORKDIR /app
ENV CI=1 EXPO_NO_TELEMETRY=1

# Upgrade bundled npm 11 on Node 26 LTS to pinned npm 12 (cached separately from app deps)
RUN npm install -g npm@12.2.3 --ignore-scripts --no-audit --no-fund && npm cache clean --force

COPY .npmrc package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

# 2. Pure TypeScript engine build for the Node.js server (isolated from UI, server/*.mjs, and deploy/* edits)
FROM deps AS server-builder

COPY tsconfig.server.json ./
COPY src/engine ./src/engine
RUN npm run build:server

# 3. Expo Web SPA export (isolated from server/*.mjs and deploy/* edits)
FROM deps AS web-builder

COPY app.json app.config.js tsconfig.json ./
COPY assets ./assets
COPY public ./public
COPY src ./src

# Optional PUBLIC client config (safe to expose in bundle).
# NEVER pass GOOGLE_CLIENT_SECRET or SESSION_SECRET as build ARGs or ENVs!
ARG EXPO_PUBLIC_GOOGLE_CLIENT_ID=""
ARG EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=""
ARG EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID=""
ARG EXPO_PUBLIC_GOOGLE_PLAY_GAMES_APP_ID=""
ARG EXPO_PUBLIC_AUTH_API_URL=""
ARG EXPO_PUBLIC_APP_BUILD=""
ARG ANDROID_ASSETLINKS_SHA256=""

ENV EXPO_PUBLIC_GOOGLE_CLIENT_ID=$EXPO_PUBLIC_GOOGLE_CLIENT_ID \
    EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=$EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID \
    EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID=$EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID \
    EXPO_PUBLIC_GOOGLE_PLAY_GAMES_APP_ID=$EXPO_PUBLIC_GOOGLE_PLAY_GAMES_APP_ID \
    EXPO_PUBLIC_AUTH_API_URL=$EXPO_PUBLIC_AUTH_API_URL \
    EXPO_PUBLIC_APP_BUILD=$EXPO_PUBLIC_APP_BUILD

RUN npx expo export --platform web && rm -f dist/_headers dist/metadata.json \
    && if [ -n "$ANDROID_ASSETLINKS_SHA256" ] && [ -f dist/.well-known/assetlinks.json ]; then \
         node -e 'const fs=require("fs");const p="dist/.well-known/assetlinks.json";const fp=process.env.ANDROID_ASSETLINKS_SHA256.trim();if(!/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(fp)){throw new Error("Invalid ANDROID_ASSETLINKS_SHA256");}const d=JSON.parse(fs.readFileSync(p,"utf8"));d[0].target.sha256_cert_fingerprints=[fp.toUpperCase()];fs.writeFileSync(p,JSON.stringify(d,null,2)+"\n");'; \
       fi

# 4. Lightweight nginx + Node.js runtime (scales cleanly to zero on Cloud Run free tier)
# Serves static SPA on $PORT and reverse-proxies /api/* to loopback-only Node Auth API (127.0.0.1:8787)
FROM nginx:1.30-alpine AS runtime

# Keep apk add isolated from sed (which contains `;`) so KICS accurately verifies the version pin
RUN apk add --no-cache nodejs~=24

ENV PORT=8080 \
    NODE_ENV=production \
    NGINX_ENVSUBST_FILTER=PORT

RUN rm -f /etc/nginx/conf.d/default.conf \
    && sed -i -e '/^user /d' -e 's|^pid .*;|pid /tmp/nginx.pid;|' /etc/nginx/nginx.conf \
    && mkdir -p /var/cache/nginx /etc/nginx/conf.d /var/log/nginx /tmp/sheepshead-auth \
    && chown -R nginx:nginx /var/cache/nginx /etc/nginx/conf.d /var/log/nginx /tmp/sheepshead-auth

# Copy Cloud Run nginx template, security headers, and entrypoint script
COPY deploy/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/start.sh /app/start.sh
RUN sed -i 's/\r$//' /app/start.sh && chmod 755 /app/start.sh

# Copy zero-dependency Auth & Multiplayer API + compiled pure TS engine (read-only owned by root, run as nobody)
COPY package.json /app/package.json
COPY server/authServer.mjs server/firestoreStore.mjs server/logger.mjs server/index.mjs server/engineLoader.mjs server/oauthValidation.mjs server/roomService.mjs server/webSecurity.mjs /app/server/
COPY --from=server-builder /app/.server-dist /app/.server-dist
RUN chmod -R a+rX /app/package.json /app/server /app/.server-dist

# Copy built Expo web bundle
COPY --from=web-builder /app/dist /usr/share/nginx/html

ARG SERVER_BUILD=""
ENV SERVER_BUILD=$SERVER_BUILD

USER nginx

# Validate rendered nginx config at build time as the unprivileged runtime user
RUN envsubst '${PORT}' < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf && nginx -t

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -T 2 -O /dev/null http://127.0.0.1:8787/api/health || exit 1

EXPOSE 8080

CMD ["/app/start.sh"]
