import assert from 'node:assert/strict';
import test from 'node:test';
import { isLocalhostUrl, resolveAuthApiUrl, sanitizeApiUrl } from '../authConfigCore';

test('sanitizeApiUrl accepts https URLs and strips trailing slashes', () => {
  assert.equal(sanitizeApiUrl('https://app.example.com/'), 'https://app.example.com');
  assert.equal(sanitizeApiUrl('  https://app.example.com///  '), 'https://app.example.com');
  assert.equal(sanitizeApiUrl('https://service.example.run.app/api/'), 'https://service.example.run.app/api');
  assert.equal(sanitizeApiUrl('https://service.example.run.app/api///'), 'https://service.example.run.app/api');
});

test('sanitizeApiUrl allows http only on localhost, 127.0.0.1, and ::1', () => {
  assert.equal(sanitizeApiUrl('http://localhost:8787/'), 'http://localhost:8787');
  assert.equal(sanitizeApiUrl('http://127.0.0.1:4173'), 'http://127.0.0.1:4173');
  assert.equal(sanitizeApiUrl('http://[::1]:8081/'), 'http://[::1]:8081');
  assert.equal(sanitizeApiUrl('http://app.example.com'), '');
  assert.equal(sanitizeApiUrl('http://evil.example.com:8787'), '');
});

test('sanitizeApiUrl rejects empty, invalid, and non-http(s) URLs', () => {
  assert.equal(sanitizeApiUrl(undefined), '');
  assert.equal(sanitizeApiUrl('   '), '');
  assert.equal(sanitizeApiUrl('not-a-url'), '');
  assert.equal(sanitizeApiUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeApiUrl('ftp://app.example.com'), '');
  assert.equal(sanitizeApiUrl('ftp://localhost:8081'), '');
});

test('isLocalhostUrl identifies loopback hostnames accurately', () => {
  assert.equal(isLocalhostUrl('http://localhost:8081'), true);
  assert.equal(isLocalhostUrl('https://localhost:8443'), true);
  assert.equal(isLocalhostUrl('http://127.0.0.1:8787'), true);
  assert.equal(isLocalhostUrl('http://[::1]:8081'), true);
  assert.equal(isLocalhostUrl('https://app.example.com'), false);
  assert.equal(isLocalhostUrl('https://service.example.run.app'), false);
  assert.equal(isLocalhostUrl(''), false);
  assert.equal(isLocalhostUrl('not-a-url'), false);
});

test('resolveAuthApiUrl keeps custom domain web origin same-origin', () => {
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: 'https://service.example.run.app',
      webOrigin: 'https://app.example.com',
    }),
    'https://app.example.com',
  );
});

test('resolveAuthApiUrl keeps run.app and candidate web origins same-origin', () => {
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: 'https://app.example.com',
      webOrigin: 'https://service.example.run.app',
    }),
    'https://service.example.run.app',
  );
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: 'https://app.example.com',
      webOrigin: 'https://candidate---service.example.run.app',
    }),
    'https://candidate---service.example.run.app',
  );
});

test('resolveAuthApiUrl uses envApiUrl on localhost web dev when provided', () => {
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: 'http://localhost:8787',
      webOrigin: 'http://localhost:8081',
    }),
    'http://localhost:8787',
  );
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: 'http://localhost:8787',
      webOrigin: 'https://localhost:8443',
    }),
    'http://localhost:8787',
  );
});

test('resolveAuthApiUrl falls back to localhost webOrigin when envApiUrl is empty or invalid', () => {
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: '',
      webOrigin: 'http://127.0.0.1:4173',
    }),
    'http://127.0.0.1:4173',
  );
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: 'http://insecure.example.com',
      webOrigin: 'http://localhost:8081',
    }),
    'http://localhost:8081',
  );
});

test('resolveAuthApiUrl falls back to envApiUrl when webOrigin is missing or insecure non-localhost', () => {
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: 'https://app.example.com',
      webOrigin: undefined,
    }),
    'https://app.example.com',
  );
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'web',
      envApiUrl: 'https://app.example.com',
      webOrigin: 'http://app.example.com',
    }),
    'https://app.example.com',
  );
});

test('resolveAuthApiUrl ignores webOrigin on native platforms and returns sanitized envApiUrl', () => {
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'android',
      envApiUrl: 'https://app.example.com/',
      webOrigin: 'https://other.example.com',
    }),
    'https://app.example.com',
  );
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'ios',
      envApiUrl: 'https://service.example.run.app/',
      webOrigin: 'https://other.example.com',
    }),
    'https://service.example.run.app',
  );
  assert.equal(
    resolveAuthApiUrl({
      platformOs: 'android',
      envApiUrl: 'http://insecure.example.com',
      webOrigin: 'https://app.example.com',
    }),
    '',
  );
});
