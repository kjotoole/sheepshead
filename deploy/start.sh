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

# Wait for the loopback Auth API before binding nginx on $PORT so Cloud Run's
# startup probe doesn't mark the container ready (and throttle CPU) before Node listens.
i=0
while [ "$i" -lt 40 ]; do
  if wget -q -T 1 -O /dev/null http://127.0.0.1:8787/api/health 2>/dev/null; then
    break
  fi
  i=$((i + 1))
  sleep 0.25
done

# Render nginx template using PORT only (preserve nginx $uri, $host, etc.)
envsubst '${PORT}' < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf

exec nginx -g 'daemon off;'
