// Router / LAN / WAN network settings + terminal dedupe (owner 2026-12-18).
// The owner enters ONE router IP and the hub address once; every terminal
// reads the same saved settings. WAN is a public hostname/DDNS for the
// cloud/agent outbound route — never a raw printer port-forward.
export interface NetworkSettings {
  routerIp: string;        // e.g. 192.168.1.1 (gateway, for reference/DHCP reservation)
  hubLanUrl: string;       // e.g. http://192.168.1.50:9123 or http://zillbill-hub.local:9123
  wanUrl: string;          // e.g. https://sarayenawab.zillbill.com or DDNS hostname
  dhcpReserved: boolean;   // owner reserved hub IP in router DHCP
  /**
   * Edge Hub device token override (owner pasted from the agent GUI).
   * Empty = auto: server derives it from the enrolled cashier-PC
   * station and provisions it to signed-in terminals via ctx.
   */
  edgeToken?: string;
  updatedAt?: string;
}
export const EMPTY_NETWORK_SETTINGS: NetworkSettings = {
  routerIp: '', hubLanUrl: '', wanUrl: '', dhcpReserved: false,
};
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
export function isValidIpv4(v: string): boolean {
  const m = IPV4.exec(String(v || '').trim());
  return !!m && m.slice(1).every((o) => Number(o) <= 255);
}
export function normalizeHostUrl(raw: string, defaultScheme = 'http'): string {
  const t = String(raw || '').trim().replace(/\/+$/, '');
  if (!t) return '';
  return /^https?:\/\//i.test(t) ? t : `${defaultScheme}://${t}`;
}
export function validateNetworkSettings(
  input: Partial<NetworkSettings>,
  existing?: NetworkSettings | null
): { ok: true; settings: NetworkSettings } | { ok: false; error: string } {
  const routerIp = String(input.routerIp || '').trim();
  if (routerIp && !isValidIpv4(routerIp)) return { ok: false, error: 'Router IP must be a valid IPv4 address, e.g. 192.168.1.1' };
  const hubLanUrl = normalizeHostUrl(String(input.hubLanUrl || ''));
  const wanUrl = normalizeHostUrl(String(input.wanUrl || ''), 'https');
  for (const [label, url] of [['LAN hub address', hubLanUrl], ['WAN address', wanUrl]] as const) {
    if (!url) continue;
    try {
      const u = new URL(url);
      if (!u.hostname) throw new Error('no host');
      // P06: port-forwarding the Edge Hub (18181) or a printer (9100) to
      // the internet is always forbidden — the agent connects outbound.
      if (label === 'WAN address' && (u.port === '9100' || u.port === '18181')) {
        return { ok: false, error: `WAN address must not expose port ${u.port}. Never port-forward 18181 or 9100; the print agent connects outbound to the cloud.` };
      }
      // LAN hub must be a private address or the stable .local name —
      // a public hub address means someone forwarded the hub port.
      if (label === 'LAN hub address' && !isPrivateLanHost(u.hostname)) {
        return { ok: false, error: 'LAN hub address must be a private LAN address (192.168.x.x / 10.x.x.x / 172.16-31.x.x) or the stable local name (e.g. sarayenawab-pos.local). Never port-forward 18181 to the internet.' };
      }
    } catch { return { ok: false, error: `${label} is not a valid address` }; }
  }
  // edgeToken: undefined in the payload preserves the stored override
  // (older settings forms do not send the field); explicit '' clears it
  // back to auto-provisioning. Never logged by callers.
  const edgeTokenRaw = input.edgeToken === undefined ? existing?.edgeToken || '' : String(input.edgeToken || '').trim();
  if (edgeTokenRaw && (edgeTokenRaw.length < 16 || edgeTokenRaw.length > 256 || /\s/.test(edgeTokenRaw))) {
    return { ok: false, error: 'Edge token looks invalid — copy it exactly from the Print Agent app (Edge Hub card), or leave it empty for automatic setup.' };
  }
  return {
    ok: true,
    settings: {
      routerIp, hubLanUrl, wanUrl,
      dhcpReserved: Boolean(input.dhcpReserved),
      edgeToken: edgeTokenRaw,
      updatedAt: new Date().toISOString(),
    },
  };
}

export interface LanNode { id: string; name: string; ip: string; role: 'PRIMARY' | 'STANDBY' | 'OFFLINE'; lastHeartbeatSec: number; lastHeartbeatAt?: string }
/** Collapse duplicate terminal registrations and compute real heartbeat age.
 *  Duplicates came from a new node per login session, never pruned, with a
 *  static heartbeat of 0s. Keep newest per stable id and per name+ip legacy
 *  group, drop nodes silent > 24h, mark >3min OFFLINE, elect newest PRIMARY. */
export function dedupeLanNodes(nodes: LanNode[], nowMs = Date.now()): LanNode[] {
  const byKey = new Map<string, LanNode>();
  for (const n of nodes || []) {
    const t = n.lastHeartbeatAt ? Date.parse(n.lastHeartbeatAt) : NaN;
    if (Number.isFinite(t) && nowMs - t > 24 * 3600_000) continue;
    const key = n.id.startsWith('edge-term-') ? n.id : `${n.name}|${n.ip}`;
    const prev = byKey.get(key);
    const prevT = prev?.lastHeartbeatAt ? Date.parse(prev.lastHeartbeatAt) : -Infinity;
    if (!prev || (Number.isFinite(t) ? t : -Infinity) >= prevT) byKey.set(key, n);
  }
  const list = [...byKey.values()].sort((a, b) =>
    (Date.parse(b.lastHeartbeatAt || '') || 0) - (Date.parse(a.lastHeartbeatAt || '') || 0));
  let primaryTaken = false;
  for (const n of list) {
    const t = n.lastHeartbeatAt ? Date.parse(n.lastHeartbeatAt) : NaN;
    n.lastHeartbeatSec = Number.isFinite(t) ? Math.max(0, Math.round((nowMs - t) / 1000)) : 9999;
    if (!Number.isFinite(t) || nowMs - t > 3 * 60_000) n.role = 'OFFLINE';
    else if (!primaryTaken) { n.role = 'PRIMARY'; primaryTaken = true; }
    else n.role = 'STANDBY';
  }
  return list;
}
export function stableNodeId(terminalId: unknown, fallback: string): string {
  const t = String(terminalId || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  return t ? `edge-term-${t}` : `edge-${fallback}`;
}

/** Private LAN host: RFC1918, loopback, or mDNS .local stable name. */
export function isPrivateLanHost(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase();
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.local')) return true;
  const m = IPV4.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * P06 effective hub address: a fresh agent heartbeat is the truth.
 * Router gave the cashier PC a new IP -> heartbeat carries it ->
 * waiter/Till follow automatically, no owner copy-paste, saved
 * manual address is only the fallback when the agent is silent.
 * Only private LAN addresses from heartbeat are ever trusted.
 */
export function effectiveHubLanUrl(params: {
  storedHubLanUrl?: string | null;
  stationLanEndpointUrl?: string | null;
  heartbeatAgeSec?: number | null;
}): { hubLanUrl: string; source: 'agent' | 'manual' | 'none' } {
  const stored = normalizeHostUrl(String(params.storedHubLanUrl || ''));
  const fromAgent = normalizeHostUrl(String(params.stationLanEndpointUrl || ''));
  const fresh = params.heartbeatAgeSec !== null && params.heartbeatAgeSec !== undefined
    && params.heartbeatAgeSec <= 40;
  if (fresh && fromAgent) {
    try {
      const u = new URL(fromAgent);
      if (isPrivateLanHost(u.hostname)) return { hubLanUrl: fromAgent, source: 'agent' };
    } catch { /* fall through to manual */ }
  }
  if (stored) return { hubLanUrl: stored, source: 'manual' };
  return { hubLanUrl: '', source: 'none' };
}

/** P06 stable local name validation (heartbeat-reported, mDNS). */
export function validLocalName(raw: unknown): string {
  const name = String(raw || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,62}\.local$/.test(name) ? name : '';
}

export function validMacAddress(raw: unknown): string {
  const mac = String(raw || '').trim().toUpperCase().replace(/-/g, ':');
  return /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac) ? mac : '';
}
