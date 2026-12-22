#!/bin/sh
set -eu

# Run the loopback-only Auth & Profile Sync API as unprivileged `nobody` user.
# Secrets (SESSION_SECRET, GOOGLE_CLIENT_SECRET) are mounted at runtime via Cloud Run Secret Manager.
export AUTH_HOST=127.0.0.1
export AUTH_PORT=8787
export DATA_DIR="${DATA_DIR:-/tmp/sheepshead-auth}"
export ALLOW_DEGRADED_AUTH="${ALLOW_DEGRADED_AUTH:-1}"

mkdir -p "$DATA_DIR"
chown nobody:nobody "$DATA_DIR" 2>/dev/null || true
chmod 700 "$DATA_DIR" 2>/dev/null || true

su -s /bin/sh nobody -c 'exec node /app/server/index.mjs' &
AUTH_PID=$!

cleanup() {
  kill "$AUTH_PID" 2>/dev/null || true
}
trap cleanup TERM INT

# Render nginx template using PORT only (preserve nginx $uri, $host, etc.)
envsubst '${PORT}' < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf

exec nginx -g 'daemon off;'
