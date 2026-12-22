# Multi-stage build for The Sheepshead Fold (Expo Web SPA on Google Cloud Run)
FROM node:22-alpine AS builder

WORKDIR /app
ENV CI=1
ENV EXPO_NO_TELEMETRY=1

# Install dependencies using the lockfile for reproducible builds
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source and export static web bundle to dist/
COPY . .
RUN npx expo export --platform web

# Lightweight nginx runtime (~25MB, scales cleanly to zero on Cloud Run free tier)
FROM nginx:1.27-alpine AS runtime

ENV PORT=8080
ENV NGINX_ENVSUBST_FILTER=PORT

# Remove default nginx config and copy Cloud Run template + security headers
RUN rm -f /etc/nginx/conf.d/default.conf
COPY deploy/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template

# Copy built Expo web bundle and drop hosting-specific metadata files
COPY --from=builder /app/dist /usr/share/nginx/html
RUN rm -f /usr/share/nginx/html/_headers /usr/share/nginx/html/metadata.json

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
