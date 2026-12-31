# syntax=docker/dockerfile:1
# Multi-stage BuildKit build for The Sheepshead Fold (Expo Web SPA + same-origin Express/Auth.js API on Google Cloud Run)

# 1. Dependency installation layer (isolated from EXPO_PUBLIC_* args so config changes never bust npm ci)
FROM node:26-alpine AS deps

WORKDIR /app
ENV CI=1 EXPO_NO_TELEMETRY=1

# Upgrade bundled npm 11 on Node 26 LTS to pinned npm 12 (cached separately from app deps)
RUN npm install -g npm@12.2.3 --ignore-scripts --no-audit --no-fund && npm cache clean --force

COPY .npmrc package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

# 2. Pure TypeScript engine build + minimal production server node_modules closure
FROM deps AS server-builder

COPY tsconfig.server.json ./
COPY src/engine ./src/engine
RUN npm run build:server

# Extract only the exact transitive dependency closure needed by the Node.js Auth.js server
RUN node -e '\
  const fs = require("node:fs");\
  const path = require("node:path");\
  const roots = ["@auth/core", "@auth/express", "express", "@auth/firebase-adapter", "firebase-admin"];\
  const seen = new Set();\
  const queue = [...roots];\
  const outRoot = "/app/server-node_modules";\
  fs.mkdirSync(outRoot, { recursive: true });\
  function copyPkg(name, baseDir) {\
    let resolved = null;\
    let dir = baseDir;\
    while (dir && dir !== path.dirname(dir)) {\
      const candidate = path.join(dir, "node_modules", name);\
      if (fs.existsSync(path.join(candidate, "package.json"))) { resolved = candidate; break; }\
      dir = path.dirname(dir);\
    }\
    if (!resolved) {\
      const rootCandidate = path.join("/app/node_modules", name);\
      if (fs.existsSync(path.join(rootCandidate, "package.json"))) resolved = rootCandidate;\
    }\
    if (!resolved) return;\
    const rel = path.relative("/app/node_modules", resolved);\
    if (seen.has(rel)) return;\
    seen.add(rel);\
    const dest = path.join(outRoot, rel);\
    fs.mkdirSync(path.dirname(dest), { recursive: true });\
    fs.cpSync(resolved, dest, { recursive: true, dereference: true });\
    const pkg = JSON.parse(fs.readFileSync(path.join(resolved, "package.json"), "utf8"));\
    const deps = { ...(pkg.dependencies || {}), ...(pkg.optionalDependencies || {}) };\
    for (const dep of Object.keys(deps)) copyPkg(dep, resolved);\
  }\
  for (const r of queue) copyPkg(r, "/app");\
  console.log("Copied server dependency packages:", seen.size);\
'

# 3. Expo Web SPA export (isolated from server/*.mjs and deploy/* edits)
FROM deps AS web-builder

COPY app.json app.config.js tsconfig.json ./
COPY assets ./assets
COPY public ./public
COPY src ./src

# Optional PUBLIC client config (safe to expose in bundle).
# NEVER pass GOOGLE_CLIENT_SECRET, AUTH_SECRET, or SESSION_SECRET as build ARGs or ENVs!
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
# Serves static SPA on $PORT and reverse-proxies /api/* to loopback-only Node Express/Auth.js API (127.0.0.1:8787)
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

# Copy Express + Auth.js API, minimal server node_modules closure & compiled pure TS engine
COPY package.json /app/package.json
COPY server/authAdapter.mjs server/authConfig.mjs server/authServer.mjs server/firestoreReset.mjs server/firestoreStore.mjs server/logger.mjs server/index.mjs server/engineLoader.mjs server/oauthValidation.mjs server/roomService.mjs server/webSecurity.mjs /app/server/
COPY --from=server-builder /app/.server-dist /app/.server-dist
COPY --from=server-builder /app/server-node_modules /app/node_modules
RUN chmod -R a+rX /app/package.json /app/server /app/.server-dist /app/node_modules

# Copy built Expo web bundle
COPY --from=web-builder /app/dist /usr/share/nginx/html

ARG SERVER_BUILD=""
ENV SERVER_BUILD=$SERVER_BUILD

USER nginx

# Validate rendered nginx config (both default and canonical/run.app redirect blocks) at build time
RUN /app/start.sh --render-only && nginx -t \
    && CANONICAL_HOST=example.com /app/start.sh --render-only && nginx -t \
    && rm -f /etc/nginx/conf.d/z-canonical-redirect.conf

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -T 2 -O /dev/null http://127.0.0.1:8787/api/health || exit 1

EXPOSE 8080

CMD ["/app/start.sh"]
