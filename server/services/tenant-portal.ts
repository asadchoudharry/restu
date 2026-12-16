import crypto from 'node:crypto';
import dns from 'node:dns/promises';

export interface TenantCustomDomain {
  id: string;
  domain: string;
  cnameHost: string;
  cnameTarget: string;
  txtHost: string;
  txtValue: string;
  cnameVerified: boolean;
  txtVerified: boolean;
  status: 'PENDING_DNS' | 'VERIFIED';
  sslStatus: 'PENDING_DNS' | 'PROVISIONING' | 'ACTIVE_AUTO_TLS';
  lastCheckedAt?: string;
  lastError?: string;
  createdAt: string;
  tenantSlug?: string;
  aRecordTarget?: string;
}

export interface TenantApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  keyHash: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt?: string;
  active: boolean;
}

const HOSTNAME_REGEX = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeAndValidateDomain(raw: string): { ok: true; domain: string } | { ok: false; message: string } {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');

  if (!cleaned || !HOSTNAME_REGEX.test(cleaned)) {
    return {
      ok: false,
      message: 'Enter a valid domain name (e.g. order.myrestaurant.pk or pos.brand.com) without http:// or paths.',
    };
  }
  if (cleaned === 'localhost' || cleaned.endsWith('.local') || cleaned.endsWith('.internal')) {
    return { ok: false, message: 'Local or internal hostnames cannot be registered as custom domains.' };
  }
  if (
    cleaned === 'zillbill.com' ||
    cleaned.endsWith('.zillbill.com') ||
    cleaned === 'rektrs.com' ||
    cleaned.endsWith('.rektrs.com')
  ) {
    return { ok: false, message: 'Zill Bill / Rektrs platform domains cannot be registered as a tenant custom domain. Use your own restaurant domain.' };
  }
  return { ok: true, domain: cleaned };
}

export function buildDomainRecord(domain: string, tenantSlug: string): TenantCustomDomain {
  const token = crypto.randomBytes(16).toString('hex');

  return {
    id: `dom-${Date.now().toString(36)}-${Math.floor(Math.random() * 900 + 100)}`,
    domain,
    cnameHost: domain,
    cnameTarget: process.env.CUSTOM_DOMAIN_CNAME_TARGET || `${tenantSlug}.zillbill.com`,
    aRecordTarget: process.env.CUSTOM_DOMAIN_A_RECORD || '72.61.214.64',
    tenantSlug,
    txtHost: `_zillbill-verify.${domain}`,
    txtValue: `zillbill-site-verification=${token}`,
    cnameVerified: false,
    txtVerified: false,
    status: 'PENDING_DNS',
    sslStatus: 'PENDING_DNS',
    createdAt: new Date().toISOString(),
  };
}


async function dohQuery(name: string, type: 'CNAME' | 'TXT' | 'A'): Promise<string[]> {
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const data = await res.json() as { Answer?: Array<{ type: number; data: string }> };
    const want = type === 'CNAME' ? 5 : type === 'TXT' ? 16 : 1;
    return (data.Answer || []).filter((a) => a.type === want).map((a) => a.data.replace(/^"|"$/g, '').replace(/\.$/, '').toLowerCase());
  } catch { return []; }
}

export async function verifyDomainDnsLive(record: TenantCustomDomain): Promise<{
  cnameVerified: boolean;
  txtVerified: boolean;
  overallVerified: boolean;
  observedCnames: string[];
  observedTxt: string[];
  errorNote?: string;
}> {
  let observedCnames: string[] = [];
  let observedTxt: string[] = [];
  const errors: string[] = [];

  try {
    const cnames = await dns.resolveCname(record.cnameHost);
    observedCnames = cnames.map((c) => c.toLowerCase().replace(/\.$/, ''));
  } catch (err) {
    errors.push(`CNAME: ${(err as { code?: string })?.code || 'NOT_FOUND'}`);
  }

  try {
    const txtRows = await dns.resolveTxt(record.txtHost);
    observedTxt = txtRows.map((chunks) => chunks.join('').trim());
  } catch (err) {
    errors.push(`TXT: ${(err as { code?: string })?.code || 'NOT_FOUND'}`);
  }

  const expectedCname = record.cnameTarget.toLowerCase().replace(/\.$/, '');
  if (observedCnames.length === 0) observedCnames = await dohQuery(record.cnameHost, 'CNAME');
  if (observedTxt.length === 0) observedTxt = await dohQuery(record.txtHost, 'TXT');
  let observedA: string[] = [];
  try { observedA = await dns.resolve4(record.cnameHost); } catch { observedA = await dohQuery(record.cnameHost, 'A'); }
  const aVerified = Boolean(record.aRecordTarget) && observedA.includes(record.aRecordTarget as string);
  const cnameVerified = aVerified || observedCnames.some((c) => c === expectedCname);
  const txtVerified = observedTxt.some((t) => t === record.txtValue);
  const overallVerified = cnameVerified && txtVerified;

  return {
    cnameVerified,
    txtVerified,
    overallVerified,
    observedCnames,
    observedTxt,
    errorNote: overallVerified ? undefined : [errors.join(' · '), observedCnames.length ? `Observed CNAME: ${observedCnames.join(', ')} (expected ${expectedCname})` : observedA.length ? `Observed A: ${observedA.join(', ')} (expected ${record.aRecordTarget || 'edge IP'} or CNAME ${expectedCname})` : `No CNAME/A found — point ${record.cnameHost} via CNAME to ${expectedCname} or A to ${record.aRecordTarget || 'the edge IP'}`, observedTxt.length && !txtVerified ? 'Observed TXT does not match the verification value.' : ''].filter(Boolean).join(' · ') || 'DNS records do not match expected values yet.',
  };
}

export function createScopedApiKey(name: string, scopes: string[]): {
  record: TenantApiKeyRecord;
  plaintextKey: string;
} {
  const randomSecret = crypto.randomBytes(24).toString('hex');
  const plaintextKey = `zb_live_${randomSecret}`;
  const prefix = plaintextKey.slice(0, 14) + '••••';
  const keyHash = crypto.createHash('sha256').update(plaintextKey).digest('hex');

  return {
    plaintextKey,
    record: {
      id: `key-${Date.now().toString(36)}-${Math.floor(Math.random() * 900 + 100)}`,
      name: name.trim(),
      prefix,
      keyHash,
      scopes: scopes.length > 0 ? scopes : ['orders:read', 'menu:read'],
      createdAt: new Date().toISOString(),
      active: true,
    },
  };
}
