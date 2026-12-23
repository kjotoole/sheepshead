# Multi-stage build for The Sheepshead Fold (Expo Web SPA + same-origin Auth API on Google Cloud Run)
FROM node:22-alpine AS builder

WORKDIR /app
ENV CI=1
ENV EXPO_NO_TELEMETRY=1

# Optional PUBLIC client config (safe to expose in bundle).
# NEVER pass GOOGLE_CLIENT_SECRET or SESSION_SECRET as build ARGs or ENVs!
ARG EXPO_PUBLIC_GOOGLE_CLIENT_ID=""
ARG EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=""
ARG EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID=""
ARG EXPO_PUBLIC_GOOGLE_PLAY_GAMES_APP_ID=""
ARG EXPO_PUBLIC_AUTH_API_URL=""

ENV EXPO_PUBLIC_GOOGLE_CLIENT_ID=$EXPO_PUBLIC_GOOGLE_CLIENT_ID
ENV EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID=$EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID
ENV EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID=$EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID
ENV EXPO_PUBLIC_GOOGLE_PLAY_GAMES_APP_ID=$EXPO_PUBLIC_GOOGLE_PLAY_GAMES_APP_ID
ENV EXPO_PUBLIC_AUTH_API_URL=$EXPO_PUBLIC_AUTH_API_URL

# Install dependencies using the lockfile for reproducible builds
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source, compile pure TS engine for server, and export static web bundle to dist/
COPY . .
RUN npm run build:server && npx expo export --platform web

# Lightweight nginx + Node.js runtime (scales cleanly to zero on Cloud Run free tier)
# Serves static SPA on $PORT and reverse-proxies /api/* to loopback-only Node Auth API (127.0.0.1:8787)
FROM nginx:1.27-alpine AS runtime

RUN apk add --no-cache nodejs

ENV PORT=8080
ENV NODE_ENV=production
ENV NGINX_ENVSUBST_FILTER=PORT

# Remove default nginx config and copy Cloud Run template + security headers
RUN rm -f /etc/nginx/conf.d/default.conf
COPY deploy/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/start.sh /app/start.sh
RUN sed -i 's/\r$//' /app/start.sh && chmod 755 /app/start.sh

# Copy zero-dependency Auth & Multiplayer API + compiled pure TS engine (read-only owned by root, run as nobody)
COPY server/authServer.mjs server/firestoreStore.mjs server/logger.mjs server/index.mjs server/engineLoader.mjs server/roomService.mjs /app/server/
COPY --from=builder /app/.server-dist /app/.server-dist
RUN chmod -R a+rX /app/server /app/.server-dist

# Copy built Expo web bundle and drop hosting-specific metadata files
COPY --from=builder /app/dist /usr/share/nginx/html
RUN rm -f /usr/share/nginx/html/_headers /usr/share/nginx/html/metadata.json

EXPOSE 8080

CMD ["/app/start.sh"]
