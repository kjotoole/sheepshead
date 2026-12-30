import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildDomainMappingBody,
  formatCloudflareDnsRows,
  isDomainVerified,
  normalizeDomainName,
  summarizeDomainMapping,
} from '../custom-domain-lib.mjs';

describe('custom-domain-lib', () => {
  describe('normalizeDomainName', () => {
    it('strips scheme, path, query, hash, and trailing dots', () => {
      assert.equal(normalizeDomainName('HTTPS://Example.COM/play?x=1#top'), 'example.com');
      assert.equal(normalizeDomainName('www.example.com.'), 'www.example.com');
      assert.equal(normalizeDomainName('  example.com  '), 'example.com');
    });

    it('rejects invalid domain names', () => {
      assert.throws(() => normalizeDomainName(''));
      assert.throws(() => normalizeDomainName('localhost'));
      assert.throws(() => normalizeDomainName('example.com:8080'));
      assert.throws(() => normalizeDomainName('bad domain.com'));
      assert.throws(() => normalizeDomainName('-bad.com'));
    });
  });

  describe('isDomainVerified', () => {
    it('matches exact and parent verified domains from gcloud output', () => {
      const verified = [{ id: 'example.com' }];
      assert.equal(isDomainVerified('example.com', verified), true);
      assert.equal(isDomainVerified('www.example.com', verified), true);
      assert.equal(isDomainVerified('other.com', verified), false);
      assert.equal(isDomainVerified('notexample.com', verified), false);
    });

    it('supports plain string lists and ignores malformed entries', () => {
      assert.equal(isDomainVerified('www.example.org', ['example.org', { id: 'bad' }]), true);
      assert.equal(isDomainVerified('example.org', []), false);
    });
  });

  describe('buildDomainMappingBody', () => {
    it('builds valid domains.cloudrun.com/v1 payload', () => {
      assert.deepEqual(
        buildDomainMappingBody({
          domain: 'HTTPS://example.com/',
          serviceName: 'my-service',
          projectId: 'my-gcp-project',
        }),
        {
          apiVersion: 'domains.cloudrun.com/v1',
          kind: 'DomainMapping',
          metadata: {
            name: 'example.com',
            namespace: 'my-gcp-project',
          },
          spec: {
            routeName: 'my-service',
          },
        },
      );
      assert.throws(() =>
        buildDomainMappingBody({ domain: 'example.com', serviceName: '', projectId: 'proj' }),
      );
      assert.throws(() =>
        buildDomainMappingBody({ domain: 'example.com', serviceName: 'svc', projectId: '' }),
      );
    });
  });

  describe('summarizeDomainMapping & formatCloudflareDnsRows', () => {
    it('summarizes readiness, cert state, and deduplicates Cloudflare DNS rows', () => {
      const apex = summarizeDomainMapping({
        metadata: { name: 'example.com' },
        spec: { routeName: 'my-service' },
        status: {
          conditions: [
            { type: 'Ready', status: 'False', reason: 'CertificatePending', message: 'Waiting for DNS' },
            { type: 'CertificateProvisioned', status: 'False' },
            { type: 'DomainRoutable', status: 'True' },
          ],
          resourceRecords: [
            { type: 'A', rrdata: '216.239.32.21' },
            { type: 'A', rrdata: '216.239.34.21' },
            { type: 'AAAA', rrdata: '2001:4860:4802:32::15' },
          ],
        },
      });
      const www = summarizeDomainMapping({
        metadata: { name: 'www.example.com' },
        spec: { routeName: 'my-service' },
        status: {
          conditions: [
            { type: 'Ready', status: 'True' },
            { type: 'CertificateProvisioned', status: 'True' },
            { type: 'DomainRoutable', status: 'True' },
          ],
          resourceRecords: [
            { name: 'www', type: 'CNAME', rrdata: 'ghs.googlehosted.com.' },
            { name: 'www', type: 'CNAME', rrdata: 'ghs.googlehosted.com.' },
          ],
        },
      });

      assert.equal(apex.ready, false);
      assert.equal(apex.readyReason, 'CertificatePending');
      assert.equal(apex.certProvisioned, false);
      assert.equal(apex.domainRoutable, true);
      assert.equal(www.ready, true);
      assert.equal(www.certProvisioned, true);

      const rows = formatCloudflareDnsRows([apex, www], 'example.com');
      assert.deepEqual(rows, [
        { type: 'A', name: '@', content: '216.239.32.21', ttl: 'Auto', proxyStatus: 'DNS only (grey cloud)' },
        { type: 'A', name: '@', content: '216.239.34.21', ttl: 'Auto', proxyStatus: 'DNS only (grey cloud)' },
        { type: 'AAAA', name: '@', content: '2001:4860:4802:32::15', ttl: 'Auto', proxyStatus: 'DNS only (grey cloud)' },
        { type: 'CNAME', name: 'www', content: 'ghs.googlehosted.com', ttl: 'Auto', proxyStatus: 'DNS only (grey cloud)' },
      ]);
    });
  });
});
