import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDomainMappingBody,
  formatCloudflareDnsRows,
  isDomainVerified,
  normalizeDomainName,
  summarizeDomainMapping,
} from './custom-domain-lib.mjs';

const ATTRIBUTION_TAG = 'agent-skills/1.0 (skill:gcloud; plugin:google-cloud-developer)';

function loadLocalDeployEnv() {
  const envPath = path.join(process.cwd(), '.env.deploy.local');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadLocalDeployEnv();

function requireEnv(name) {
  const val = (process.env[name] || '').trim();
  if (!val) {
    console.error(`[gcp:domain] Missing required env var "${name}". Set it in your shell or gitignored .env.deploy.local.`);
    process.exit(1);
  }
  return val;
}

const rawArgs = process.argv.slice(2);
const applyMode = rawArgs.includes('--apply');
const jsonOutput = rawArgs.includes('--json');
const apexOnly = rawArgs.includes('--apex-only');
const domainArg = rawArgs.find((a) => a.startsWith('--domain='));
const rawDomainInput = (domainArg ? domainArg.slice('--domain='.length) : process.env.CUSTOM_DOMAIN_URL || '').trim();
if (!rawDomainInput) {
  console.error(
    '[gcp:domain] Missing target domain. Pass --domain=<your-domain> or set CUSTOM_DOMAIN_URL in your shell or gitignored .env.deploy.local.',
  );
  process.exit(1);
}
const apexDomain = normalizeDomainName(rawDomainInput);
const targetDomains = apexOnly || apexDomain.startsWith('www.')
  ? [apexDomain]
  : [apexDomain, `www.${apexDomain}`];

const PROJECT_ID = requireEnv('GCP_PROJECT_ID');
const REGION = (process.env.GCP_REGION || 'us-central1').trim();
const SERVICE_NAME = (process.env.CLOUD_RUN_SERVICE || 'the-sheepshead-fold').trim();

function resolveGcloud() {
  const candidates = [];
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(
          process.env.LOCALAPPDATA,
          'Google',
          'Cloud SDK',
          'google-cloud-sdk',
          'bin',
          'gcloud.cmd',
        ),
      );
    }
    candidates.push('gcloud.cmd', 'gcloud');
  } else {
    candidates.push('gcloud');
  }

  for (const bin of candidates) {
    if (path.isAbsolute(bin)) {
      if (fs.existsSync(bin)) return bin;
      continue;
    }
    const probe = spawnSync(bin, ['--version'], {
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    if (probe.status === 0) return bin;
  }
  return candidates[0];
}

function quoteWinArg(arg) {
  return /[\s,=;^&|<>()]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

function runGcloudCapture(gcloudBin, cmdArgs) {
  const env = {
    ...process.env,
    CLOUDSDK_METRICS_REQUEST_ATTRIBUTION: ATTRIBUTION_TAG,
  };
  const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(gcloudBin);
  const res = isWinCmd
    ? spawnSync([quoteWinArg(gcloudBin), ...cmdArgs.map(quoteWinArg)].join(' '), {
        encoding: 'utf8',
        shell: true,
        env,
      })
    : spawnSync(gcloudBin, cmdArgs, {
        encoding: 'utf8',
        shell: false,
        env,
      });
  if (res.error) {
    throw new Error(`Failed to execute gcloud: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(String(res.stderr || res.stdout || `gcloud exited with code ${res.status}`).trim());
  }
  return String(res.stdout || '').trim();
}

async function apiRequest(url, accessToken, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'User-Agent': `sheepshead-domain-setup/1.0 ${ATTRIBUTION_TAG}`,
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, json, text };
}

function printVerificationInstructions(domain) {
  console.error(`\n[gcp:domain] Domain "${domain}" is NOT yet verified for the active Google account.`);
  console.error('[gcp:domain] Next steps:');
  console.error(`  1. Open https://search.google.com/search-console (or run: gcloud domains verify ${domain})`);
  console.error(`  2. Add a "Domain" property for "${domain}" and copy the google-site-verification TXT value.`);
  console.error(`  3. In Cloudflare DNS for "${domain}", add a TXT record:`);
  console.error('       Type: TXT | Name: @ | Content: <google-site-verification=...> | TTL: Auto');
  console.error('  4. Click "Verify" in Google Search Console.');
  console.error(`  5. Re-run: npm run gcp:domain -- --apply --domain=${domain}`);
}

function printDnsTable(rows) {
  if (rows.length === 0) {
    console.log('\nNo DNS resource records returned yet. Wait a minute and re-run: npm run gcp:domain -- --status');
    return;
  }
  console.log('\nCloudflare DNS records to configure:');
  console.log('  Type  | Name | Content                              | TTL  | Proxy status');
  console.log('  ------+------+--------------------------------------+------+-----------------------');
  for (const row of rows) {
    console.log(
      `  ${row.type.padEnd(5)} | ${row.name.padEnd(4)} | ${row.content.padEnd(36)} | ${row.ttl.padEnd(4)} | ${row.proxyStatus}`,
    );
  }
}

async function main() {
  const gcloud = resolveGcloud();

  const verifiedRaw = runGcloudCapture(gcloud, [
    'domains',
    'list-user-verified',
    `--project=${PROJECT_ID}`,
    '--format=json',
    '--quiet',
  ]);
  const verifiedDomains = verifiedRaw ? JSON.parse(verifiedRaw) : [];
  const apexVerified = isDomainVerified(apexDomain, verifiedDomains);

  // Access token is kept strictly in memory and never printed or logged.
  const accessToken = runGcloudCapture(gcloud, ['auth', 'print-access-token', '--quiet']);
  if (!accessToken) {
    throw new Error('Could not obtain a gcloud access token. Run "gcloud auth login" and retry.');
  }

  const baseUrl = `https://${REGION}-run.googleapis.com/apis/domains.cloudrun.com/v1/namespaces/${PROJECT_ID}/domainmappings`;
  const listRes = await apiRequest(baseUrl, accessToken);
  if (!listRes.ok) {
    throw new Error(`Failed to list Cloud Run domain mappings (HTTP ${listRes.status}): ${listRes.text}`);
  }

  const existingItems = Array.isArray(listRes.json?.items) ? listRes.json.items : [];
  const created = [];

  if (applyMode) {
    if (!apexVerified) {
      if (jsonOutput) {
        console.log(
          JSON.stringify({
            ok: false,
            projectId: PROJECT_ID,
            region: REGION,
            serviceName: SERVICE_NAME,
            apexDomain,
            verified: false,
            verifiedDomains,
            mappings: existingItems.map(summarizeDomainMapping),
            error: `Domain "${apexDomain}" is not verified for the active Google account.`,
          }, null, 2),
        );
      } else {
        printVerificationInstructions(apexDomain);
      }
      process.exit(1);
    }

    const existingNames = new Set(
      existingItems.map((item) => String(item?.metadata?.name || '').trim().toLowerCase()),
    );

    for (const domain of targetDomains) {
      if (existingNames.has(domain)) {
        continue;
      }
      const body = buildDomainMappingBody({ domain, serviceName: SERVICE_NAME, projectId: PROJECT_ID });
      const createRes = await apiRequest(baseUrl, accessToken, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (createRes.status === 409) {
        continue;
      }
      if (!createRes.ok) {
        throw new Error(`Failed to create DomainMapping for ${domain} (HTTP ${createRes.status}): ${createRes.text}`);
      }
      created.push(domain);
    }
  }

  const finalListRes = created.length > 0 ? await apiRequest(baseUrl, accessToken) : listRes;
  const finalItems = Array.isArray(finalListRes.json?.items) ? finalListRes.json.items : existingItems;
  const summaries = finalItems
    .map(summarizeDomainMapping)
    .filter((s) => targetDomains.includes(s.domain));
  const dnsRows = formatCloudflareDnsRows(summaries, apexDomain);

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: applyMode ? 'apply' : 'status',
          projectId: PROJECT_ID,
          region: REGION,
          serviceName: SERVICE_NAME,
          apexDomain,
          targetDomains,
          verified: apexVerified,
          created,
          mappings: summaries,
          cloudflareDns: dnsRows,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(`[gcp:domain] Project:  ${PROJECT_ID} (${REGION})`);
  console.log(`[gcp:domain] Service:  ${SERVICE_NAME}`);
  console.log(`[gcp:domain] Domains:  ${targetDomains.join(', ')}`);
  console.log(`[gcp:domain] Verified: ${apexVerified ? 'YES' : 'NO'}`);

  if (created.length > 0) {
    console.log(`[gcp:domain] Created DomainMapping(s): ${created.join(', ')}`);
  }

  if (summaries.length === 0) {
    console.log('\nNo Cloud Run DomainMapping exists yet for these domains.');
    if (!apexVerified) {
      printVerificationInstructions(apexDomain);
    } else {
      console.log(`Run: npm run gcp:domain -- --apply --domain=${apexDomain}`);
    }
    return;
  }

  console.log('\nDomainMapping status:');
  for (const s of summaries) {
    const statusLabel = s.ready
      ? 'READY'
      : `PENDING${s.readyReason ? ` (${s.readyReason})` : ''}`;
    console.log(
      `  - ${s.domain} -> ${s.serviceName} | ${statusLabel} | cert=${s.certProvisioned ? 'provisioned' : 'pending'} | routable=${s.domainRoutable ? 'yes' : 'no'}`,
    );
    if (!s.ready && s.readyMessage) {
      console.log(`      ${s.readyMessage}`);
    }
  }

  printDnsTable(dnsRows);
}

main().catch((err) => {
  console.error(`[gcp:domain] Error: ${err?.message || err}`);
  process.exit(1);
});
