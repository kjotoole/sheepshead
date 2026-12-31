#!/bin/sh
set -eu

render_nginx_config() {
  # Render nginx template using PORT only (preserve nginx $uri, $host, etc.)
  envsubst '${PORT}' < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf

  # Render optional canonical www -> apex and non-candidate *.run.app -> apex 301 redirects
  # when CANONICAL_HOST is set at runtime. Uses a strict hostname allowlist (and excludes
  # *.run.app to prevent self-redirect loops) so no arbitrary nginx directives can be injected.
  rm -f /etc/nginx/conf.d/www-redirect.conf /etc/nginx/conf.d/canonical-redirect.conf /etc/nginx/conf.d/z-canonical-redirect.conf
  if [ -n "${CANONICAL_HOST:-}" ] \
    && printf '%s' "$CANONICAL_HOST" | grep -Eq '^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$' \
    && ! printf '%s' "$CANONICAL_HOST" | grep -Eq '^www\.' \
    && ! printf '%s' "$CANONICAL_HOST" | grep -Eq '(^|\.)run\.app$'; then
    cat > /etc/nginx/conf.d/z-canonical-redirect.conf <<EOF
server {
  listen ${PORT};
  server_name www.${CANONICAL_HOST};
  server_tokens off;
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
  return 301 https://${CANONICAL_HOST}\$request_uri;
}

server {
  listen ${PORT};
  server_name "~^(?!candidate---).+\.run\.app\$";
  server_tokens off;
  access_log /dev/stdout cloud_json;

  location ~ ^/healthz?\$ {
    access_log off;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    rewrite ^ /api/health break;
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_connect_timeout 2s;
    proxy_read_timeout 2s;
    proxy_send_timeout 2s;
  }

  location / {
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    return 301 https://${CANONICAL_HOST}\$request_uri;
  }
}
EOF
  fi
}

if [ "${1:-}" = "--render-only" ]; then
  render_nginx_config
  exit 0
fi

# Run the loopback-only Auth & Profile Sync API and nginx under the unprivileged container USER.
# Secrets (SESSION_SECRET, GOOGLE_CLIENT_SECRET) are mounted at runtime via Cloud Run Secret Manager.
export AUTH_HOST=127.0.0.1
export AUTH_PORT=8787
export DATA_DIR="${DATA_DIR:-/tmp/sheepshead-auth}"
export ALLOW_DEGRADED_AUTH="${ALLOW_DEGRADED_AUTH:-0}"
export TRUST_PROXY_HOPS="${TRUST_PROXY_HOPS:-2}"

mkdir -p "$DATA_DIR"
chmod 700 "$DATA_DIR" 2>/dev/null || true

node /app/server/index.mjs &
AUTH_PID=$!
NGINX_PID=""

cleanup() {
  if [ -n "$NGINX_PID" ]; then
    kill -TERM "$NGINX_PID" 2>/dev/null || true
  fi
  kill -TERM "$AUTH_PID" 2>/dev/null || true
  wait "$AUTH_PID" 2>/dev/null || true
  if [ -n "$NGINX_PID" ]; then
    wait "$NGINX_PID" 2>/dev/null || true
  fi
}
trap 'cleanup; exit 0' TERM INT

# Wait for the loopback Auth API before binding nginx on $PORT so Cloud Run's
# startup probe doesn't mark the container ready before Node listens.
READY=0
i=0
while [ "$i" -lt 40 ]; do
  if ! kill -0 "$AUTH_PID" 2>/dev/null; then
    echo "Auth API exited prematurely during startup" >&2
    exit 1
  fi
  if wget -q -T 1 -O /dev/null http://127.0.0.1:8787/api/health 2>/dev/null; then
    READY=1
    break
  fi
  i=$((i + 1))
  sleep 0.25
done

if [ "$READY" -ne 1 ]; then
  echo "Auth API failed readiness check within 10s; aborting startup" >&2
  cleanup
  exit 1
fi

render_nginx_config

nginx -g 'daemon off;' &
NGINX_PID=$!

# Supervise both processes: if either exits unexpectedly, terminate the other and exit non-zero.
while kill -0 "$AUTH_PID" 2>/dev/null && kill -0 "$NGINX_PID" 2>/dev/null; do
  sleep 1
done

echo "Supervised process exited unexpectedly; shutting down container" >&2
cleanup
exit 1
