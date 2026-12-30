// Pure ESM helpers for Cloud Run custom domain mapping & Cloudflare DNS output.

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Normalize and validate a domain name (strips scheme, path, port, and trailing dot).
 * @param {string} raw
 * @returns {string}
 */
export function normalizeDomainName(raw) {
  let value = String(raw || '').trim().toLowerCase();
  if (!value) {
    throw new Error('Domain name must not be empty.');
  }
  value = value.replace(/^https?:\/\//, '');
  const slashIdx = value.indexOf('/');
  if (slashIdx >= 0) value = value.slice(0, slashIdx);
  const queryIdx = value.indexOf('?');
  if (queryIdx >= 0) value = value.slice(0, queryIdx);
  const hashIdx = value.indexOf('#');
  if (hashIdx >= 0) value = value.slice(0, hashIdx);
  value = value.replace(/\.+$/, '');

  if (!value || value.includes(':') || value.includes(' ') || !value.includes('.')) {
    throw new Error(`Invalid domain name: "${raw}".`);
  }
  const labels = value.split('.');
  if (labels.some((label) => !DOMAIN_LABEL_RE.test(label))) {
    throw new Error(`Invalid domain name: "${raw}".`);
  }
  return value;
}

/**
 * Extract the verified domain string from an entry returned by `gcloud domains list-user-verified --format=json`.
 * @param {string | { id?: string, domain?: string }} entry
 * @returns {string}
 */
function extractVerifiedDomain(entry) {
  const raw = typeof entry === 'string' ? entry : entry?.id || entry?.domain || '';
  if (!raw) return '';
  try {
    return normalizeDomainName(raw);
  } catch {
    return '';
  }
}

/**
 * Returns true if `domain` (or a parent apex domain, e.g. `example.com` for `www.example.com`)
 * appears in the user's verified domains list.
 * @param {string} domain
 * @param {Array<string | { id?: string, domain?: string }>} verifiedDomains
 * @returns {boolean}
 */
export function isDomainVerified(domain, verifiedDomains) {
  const target = normalizeDomainName(domain);
  const normalizedList = Array.isArray(verifiedDomains)
    ? verifiedDomains.map(extractVerifiedDomain).filter(Boolean)
    : [];
  const verifiedSet = new Set(normalizedList);

  const labels = target.split('.');
  for (let i = 0; i <= labels.length - 2; i += 1) {
    const candidate = labels.slice(i).join('.');
    if (verifiedSet.has(candidate)) {
      return true;
    }
  }
  return false;
}

/**
 * Build the `domains.cloudrun.com/v1` DomainMapping REST payload.
 * @param {{ domain: string, serviceName: string, projectId: string }} options
 */
export function buildDomainMappingBody({ domain, serviceName, projectId }) {
  const cleanDomain = normalizeDomainName(domain);
  const cleanService = String(serviceName || '').trim();
  const cleanProject = String(projectId || '').trim();
  if (!cleanService) throw new Error('serviceName is required.');
  if (!cleanProject) throw new Error('projectId is required.');

  return {
    apiVersion: 'domains.cloudrun.com/v1',
    kind: 'DomainMapping',
    metadata: {
      name: cleanDomain,
      namespace: cleanProject,
    },
    spec: {
      routeName: cleanService,
    },
  };
}

/**
 * Summarize a Cloud Run DomainMapping JSON resource.
 * @param {object} mappingJson
 */
export function summarizeDomainMapping(mappingJson) {
  const domain = String(mappingJson?.metadata?.name || '').trim().toLowerCase();
  const serviceName = String(mappingJson?.spec?.routeName || '').trim();
  const conditions = Array.isArray(mappingJson?.status?.conditions)
    ? mappingJson.status.conditions
    : [];
  const findCondition = (type) => conditions.find((c) => c?.type === type) || null;
  const readyCond = findCondition('Ready');
  const certCond = findCondition('CertificateProvisioned');
  const routableCond = findCondition('DomainRoutable');
  const resourceRecords = Array.isArray(mappingJson?.status?.resourceRecords)
    ? mappingJson.status.resourceRecords.map((rr) => ({
        name: rr?.name ? String(rr.name) : '',
        type: String(rr?.type || '').toUpperCase(),
        rrdata: String(rr?.rrdata || ''),
      }))
    : [];

  return {
    domain,
    serviceName,
    ready: readyCond?.status === 'True',
    readyReason: String(readyCond?.reason || ''),
    readyMessage: String(readyCond?.message || ''),
    certProvisioned: certCond?.status === 'True',
    domainRoutable: routableCond?.status === 'True',
    resourceRecords,
  };
}

/**
 * Convert Cloud Run DomainMapping summaries into Cloudflare DNS table rows.
 * @param {Array<ReturnType<typeof summarizeDomainMapping>>} summaries
 * @param {string} [apexDomain]
 * @returns {Array<{ type: string, name: string, content: string, ttl: string, proxyStatus: string }>}
 */
export function formatCloudflareDnsRows(summaries, apexDomain = '') {
  const cleanApex = apexDomain ? normalizeDomainName(apexDomain) : '';
  const rows = [];
  const seen = new Set();

  for (const summary of Array.isArray(summaries) ? summaries : []) {
    const domain = summary?.domain || '';
    for (const rr of Array.isArray(summary?.resourceRecords) ? summary.resourceRecords : []) {
      const type = String(rr.type || '').toUpperCase();
      const content = String(rr.rrdata || '').replace(/\.$/, '');
      if (!type || !content) continue;

      let name = rr.name ? String(rr.name).replace(/\.$/, '') : '';
      if (!name) {
        if (!cleanApex || domain === cleanApex) {
          name = '@';
        } else if (domain.endsWith(`.${cleanApex}`)) {
          name = domain.slice(0, -(cleanApex.length + 1));
        } else {
          name = domain;
        }
      }

      const key = `${type}|${name}|${content}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push({
        type,
        name,
        content,
        ttl: 'Auto',
        proxyStatus: 'DNS only (grey cloud)',
      });
    }
  }

  return rows;
}
