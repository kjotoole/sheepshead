import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REALM_PATH = path.resolve(__dirname, '../e2e/keycloak/realm-export.json');

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadRealmFixture(realmPath = DEFAULT_REALM_PATH) {
  const raw = JSON.parse(fs.readFileSync(realmPath, 'utf8'));
  const client = raw.clients?.[0];
  const users = new Map();
  for (const u of raw.users || []) {
    const pwd = u.credentials?.[0]?.value || '';
    const record = {
      sub: `kc-user-${u.username}`,
      username: u.username,
      email: u.email,
      email_verified: Boolean(u.emailVerified),
      name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username,
      preferred_username: u.username,
      password: pwd,
    };
    users.set(u.username.toLowerCase(), record);
    if (u.email) {
      users.set(u.email.toLowerCase(), record);
    }
  }
  return {
    realm: raw.realm || 'sheepshead-test',
    clientId: client?.clientId || 'sheepshead-authjs',
    clientSecret: client?.secret || 'sheepshead-keycloak-test-secret',
    users,
  };
}

/**
 * Starts a lightweight, zero-dependency, OIDC-compliant mock Keycloak IdP for local
 * environments without Docker. Mirrors the exact Keycloak realm/client/user fixture in
 * `e2e/keycloak/realm-export.json` and renders Keycloak's standard login DOM selectors
 * (`#username`, `#password`, `#kc-login`).
 */
export function startMockKeycloakIdp(options = {}) {
  const realmData = loadRealmFixture(options.realmPath);
  const host = (options.host || '127.0.0.1').trim();
  const port = Number(options.port ?? 0);
  const realmPathPrefix = `/realms/${realmData.realm}`;

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid: 'mock-keycloak-rs256-1',
    use: 'sig',
    alg: 'RS256',
  };

  const pendingAuthRequests = new Map();
  const authCodes = new Map();
  const accessTokens = new Map();

  let issuer = '';

  function signIdToken({ user, nonce, clientId }) {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: jwk.kid }));
    const payload = base64UrlEncode(
      JSON.stringify({
        iss: issuer,
        sub: user.sub,
        aud: clientId,
        exp: nowSec + 3600,
        iat: nowSec,
        ...(nonce ? { nonce } : {}),
        email: user.email,
        email_verified: user.email_verified,
        name: user.name,
        preferred_username: user.preferred_username,
      }),
    );
    const signingInput = `${header}.${payload}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKey);
    return `${signingInput}.${base64UrlEncode(sig)}`;
  }

  function renderLoginPage({ reqId, error = '' }) {
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Sign in to ${escapeHtml(realmData.realm)}</title>
  </head>
  <body>
    <main>
      <h1>Sign in to your account</h1>
      ${error ? `<p role="alert">${escapeHtml(error)}</p>` : ''}
      <form id="kc-form-login" method="post" action="${realmPathPrefix}/protocol/openid-connect/login">
        <input type="hidden" name="reqId" value="${escapeHtml(reqId)}" />
        <div>
          <label for="username">Username or email</label>
          <input id="username" name="username" type="text" autocomplete="username" />
        </div>
        <div>
          <label for="password">Password</label>
          <input id="password" name="password" type="password" autocomplete="current-password" />
        </div>
        <button id="kc-login" name="login" type="submit">Sign In</button>
      </form>
    </main>
  </body>
</html>`;
  }

  async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${host}`);
    const pathname = reqUrl.pathname;

    if (pathname === '/health/ready' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'UP' }));
      return;
    }

    if (pathname === `${realmPathPrefix}/.well-known/openid-configuration` && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer,
          authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
          token_endpoint: `${issuer}/protocol/openid-connect/token`,
          userinfo_endpoint: `${issuer}/protocol/openid-connect/userinfo`,
          jwks_uri: `${issuer}/protocol/openid-connect/certs`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
          scopes_supported: ['openid', 'profile', 'email'],
        }),
      );
      return;
    }

    if (pathname === `${realmPathPrefix}/protocol/openid-connect/certs` && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }

    if (pathname === `${realmPathPrefix}/protocol/openid-connect/auth` && req.method === 'GET') {
      const clientId = reqUrl.searchParams.get('client_id') || '';
      const redirectUri = reqUrl.searchParams.get('redirect_uri') || '';
      const state = reqUrl.searchParams.get('state') || '';
      const nonce = reqUrl.searchParams.get('nonce') || '';
      const codeChallenge = reqUrl.searchParams.get('code_challenge') || '';
      const codeChallengeMethod = reqUrl.searchParams.get('code_challenge_method') || '';

      if (clientId !== realmData.clientId || !redirectUri) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Invalid client_id or redirect_uri');
        return;
      }

      const reqId = crypto.randomBytes(16).toString('base64url');
      pendingAuthRequests.set(reqId, {
        clientId,
        redirectUri,
        state,
        nonce,
        codeChallenge,
        codeChallengeMethod,
      });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderLoginPage({ reqId }));
      return;
    }

    if (pathname === `${realmPathPrefix}/protocol/openid-connect/login` && req.method === 'POST') {
      const form = new URLSearchParams(await readBody(req));
      const reqId = form.get('reqId') || '';
      const username = (form.get('username') || '').trim().toLowerCase();
      const password = form.get('password') || '';
      const pending = pendingAuthRequests.get(reqId);
      if (!pending) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Login session expired');
        return;
      }
      const user = realmData.users.get(username);
      if (!user || user.password !== password) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderLoginPage({ reqId, error: 'Invalid username or password.' }));
        return;
      }
      pendingAuthRequests.delete(reqId);
      const code = crypto.randomBytes(24).toString('base64url');
      authCodes.set(code, { ...pending, user });

      const dest = new URL(pending.redirectUri);
      dest.searchParams.set('code', code);
      if (pending.state) dest.searchParams.set('state', pending.state);
      res.writeHead(302, { Location: dest.toString() });
      res.end();
      return;
    }

    if (pathname === `${realmPathPrefix}/protocol/openid-connect/token` && req.method === 'POST') {
      const form = new URLSearchParams(await readBody(req));
      let clientId = form.get('client_id') || '';
      let clientSecret = form.get('client_secret') || '';

      const authHeader = req.headers.authorization || '';
      if (authHeader.startsWith('Basic ')) {
        const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
        const idx = decoded.indexOf(':');
        if (idx > 0) {
          clientId = decodeURIComponent(decoded.slice(0, idx));
          clientSecret = decodeURIComponent(decoded.slice(idx + 1));
        }
      }

      if (clientId !== realmData.clientId || clientSecret !== realmData.clientSecret) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_client' }));
        return;
      }

      const code = form.get('code') || '';
      const redirectUri = form.get('redirect_uri') || '';
      const codeVerifier = form.get('code_verifier') || '';
      const grant = authCodes.get(code);
      authCodes.delete(code);

      if (!grant || (redirectUri && grant.redirectUri !== redirectUri)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }

      if (grant.codeChallenge) {
        if (!codeVerifier) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Missing code_verifier' }));
          return;
        }
        const computed = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
        if (computed !== grant.codeChallenge) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid PKCE verifier' }));
          return;
        }
      }

      const accessToken = crypto.randomBytes(24).toString('base64url');
      accessTokens.set(accessToken, grant.user);
      const idToken = signIdToken({
        user: grant.user,
        nonce: grant.nonce,
        clientId: realmData.clientId,
      });

      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: 3600,
          id_token: idToken,
          scope: 'openid profile email',
        }),
      );
      return;
    }

    if (pathname === `${realmPathPrefix}/protocol/openid-connect/userinfo` && req.method === 'GET') {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const user = accessTokens.get(token);
      if (!user) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          sub: user.sub,
          email: user.email,
          email_verified: user.email_verified,
          name: user.name,
          preferred_username: user.preferred_username,
        }),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      issuer = `http://${host}:${addr.port}${realmPathPrefix}`;
      resolve({
        issuer,
        clientId: realmData.clientId,
        clientSecret: realmData.clientSecret,
        port: addr.port,
        close: () =>
          new Promise((resClose) => {
            server.closeAllConnections?.();
            server.close(() => resClose());
          }),
      });
    });
  });
}

const isMain =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const port = Number(process.env.MOCK_KEYCLOAK_PORT || 8085);
  startMockKeycloakIdp({ port }).then((idp) => {
    console.log(`[mock-keycloak] Listening at ${idp.issuer}`);
  });
}
