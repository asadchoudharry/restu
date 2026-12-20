/**
 * P06 — LAN naam aur transport (owner order 2026-12-19).
 * Publisher: Rektrs (Private) Limited
 *
 * Problem: the local link was only http://<cashier-pc-ip>:18181/app.
 * Router gives a new IP -> saved link, QR and waiter shortcut all break,
 * and the cashier gets a silent "not connected".
 *
 * Fix, in order of what actually works at single-restaurant scale:
 * 1. Stable local name via mDNS: this PC answers
 *    http://<tenant>-pos.local:18181/app (and zillbill-pos.local) on the
 *    restaurant LAN itself — no internet, no router setting, IP change
 *    does not break the name. The IP link stays as fallback (some
 *    Android builds resolve .local poorly, so QR keeps the IP).
 * 2. IP-change survival: the agent re-detects its LAN IP, rebinds and
 *    re-announces; cloud heartbeat carries the new address so waiter
 *    terminals pick it up without owner copy-paste (web side P06).
 * 3. DHCP reservation check: the app itself reports MAC + current IP +
 *    whether DHCP is on and whether the IP changed since last run, with
 *    the exact router step. It never claims a reservation it cannot see.
 * 4. Local HTTPS readiness: if a trusted certificate is provisioned into
 *    the data dir (tls/cert.pem + tls/key.pem — DNS-01 per station is
 *    the scale-correct issuer), the same app also serves HTTPS on
 *    18443. No self-signed certificate is generated: a browser warning
 *    on every waiter phone is worse than honest LAN HTTP + the Chrome
 *    Local Network Access permission flow already in place.
 * Port-forwarding 18181/9100 to the internet stays forbidden.
 */

import dgram from 'node:dgram';
import os from 'node:os';

/** Stable mDNS name for a tenant, e.g. sarayenawab -> sarayenawab-pos.local */
export function stableLocalName(cloudBaseUrl: string): string {
  let slug = '';
  try {
    slug = new URL(cloudBaseUrl).hostname.split('.')[0] || '';
  } catch {
    slug = '';
  }
  slug = slug.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '').slice(0, 40);
  return slug && !/^\d+$/.test(slug) ? `${slug}-pos.local` : 'zillbill-pos.local';
}

export const GENERIC_LOCAL_NAME = 'zillbill-pos.local';

export function localNamesFor(cloudBaseUrl: string): string[] {
  const names = [stableLocalName(cloudBaseUrl)];
  if (!names.includes(GENERIC_LOCAL_NAME)) names.push(GENERIC_LOCAL_NAME);
  return names;
}

/** MAC of the interface that owns `ip` (for the router DHCP reservation). */
export function macForIp(ip: string): string {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.address === ip && n.mac && n.mac !== '00:00:00:00:00:00') {
        return n.mac.toUpperCase();
      }
    }
  }
  return '';
}

export interface DhcpInfo {
  /** true = address comes from router DHCP; false = static on the PC; null = unknown. */
  dhcpEnabled: boolean | null;
  leaseExpires: string | null;
  gateway: string | null;
}

/**
 * Parse Windows `ipconfig /all` output for the adapter that owns `ip`.
 * Pure function so the reservation check is testable without Windows.
 */
export function parseIpconfigDhcp(text: string, ip: string): DhcpInfo {
  const unknown: DhcpInfo = { dhcpEnabled: null, leaseExpires: null, gateway: null };
  if (!text || !ip) return unknown;
  // Adapter blocks start at column 0 with a non-space header line.
  const blocks = text.split(/\r?\n(?=\S)/);
  for (const block of blocks) {
    // Exact address match: 192.168.1.5 must not match the adapter that
    // owns 192.168.1.59 (substring) and report its DHCP state.
    const escaped = ip.replace(/\./g, '\\.');
    if (!new RegExp(`IPv4 Address[^:]*:\\s*${escaped}(?![0-9])`).test(block) &&
        !new RegExp(`(^|[^0-9.])${escaped}(?![0-9])`).test(block)) continue;
    const dhcp = /DHCP Enabled[.\s]*:\s*(Yes|No)/i.exec(block);
    const lease = /Lease Expires[.\s]*:\s*(.+)/i.exec(block);
    const gw = /Default Gateway[.\s]*:\s*(\d{1,3}(?:\.\d{1,3}){3})/i.exec(block);
    return {
      dhcpEnabled: dhcp ? /^yes$/i.test(dhcp[1]) : null,
      leaseExpires: lease ? lease[1].trim() : null,
      gateway: gw ? gw[1] : null,
    };
  }
  return unknown;
}

export interface DhcpCheck {
  ip: string;
  macAddress: string;
  dhcpEnabled: boolean | null;
  leaseExpires: string | null;
  /** IP differs from the previously saved one: reservation is not holding. */
  ipChanged: boolean;
  state: 'RESERVED_OR_STATIC' | 'DHCP_UNVERIFIED' | 'IP_CHANGED' | 'UNKNOWN';
  message: string;
}

export function evaluateDhcpCheck(params: {
  ip: string;
  previousIp?: string | null;
  macAddress?: string;
  dhcp?: DhcpInfo | null;
}): DhcpCheck {
  const ip = params.ip || '';
  const mac = params.macAddress || '';
  const dhcpEnabled = params.dhcp?.dhcpEnabled ?? null;
  const ipChanged = Boolean(params.previousIp && ip && params.previousIp !== ip);
  const reserveStep = mac && ip
    ? `In the router DHCP settings, reserve ${ip} for MAC ${mac} so this PC always gets the same address.`
    : 'In the router DHCP settings, reserve this PC address so it never changes.';
  if (ipChanged) {
    return {
      ip, macAddress: mac, dhcpEnabled, leaseExpires: params.dhcp?.leaseExpires ?? null, ipChanged,
      state: 'IP_CHANGED',
      message: `This PC address changed from ${params.previousIp} to ${ip} — the router reservation is not holding. The stable local name still works and terminals were updated automatically. ${reserveStep}`,
    };
  }
  if (dhcpEnabled === false) {
    return {
      ip, macAddress: mac, dhcpEnabled, leaseExpires: null, ipChanged,
      state: 'RESERVED_OR_STATIC',
      message: `This PC has a fixed address (${ip}). It will not change. Keep waiter phones on the same Wi-Fi (not guest Wi-Fi) and keep AP/client isolation OFF in the router.`,
    };
  }
  if (dhcpEnabled === true) {
    return {
      ip, macAddress: mac, dhcpEnabled, leaseExpires: params.dhcp?.leaseExpires ?? null, ipChanged,
      state: 'DHCP_UNVERIFIED',
      message: `This PC gets its address from the router (DHCP), so it can change. ${reserveStep} Until then the stable local name keeps the link working if the address changes.`,
    };
  }
  return {
    ip, macAddress: mac, dhcpEnabled, leaseExpires: null, ipChanged,
    state: 'UNKNOWN',
    message: `Address ${ip || 'not detected'}. ${reserveStep} Keep waiter phones on the same Wi-Fi (not guest Wi-Fi), AP/client isolation OFF, and never port-forward 18181 or 9100.`,
  };
}

// --- mDNS responder (RFC 6762, A records only, no dependencies) ---

function encodeName(name: string): Buffer {
  const parts = name.replace(/\.$/, '').split('.').filter(Boolean);
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const b = Buffer.from(part, 'utf8');
    chunks.push(Buffer.from([b.length]), b);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

function decodeName(msg: Buffer, offset: number): { name: string; next: number } | null {
  const labels: string[] = [];
  let pos = offset;
  let jumped = false;
  let next = offset;
  for (let guard = 0; guard < 32; guard++) {
    if (pos >= msg.length) return null;
    const len = msg[pos];
    if (len === 0) {
      if (!jumped) next = pos + 1;
      return { name: labels.join('.').toLowerCase(), next };
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= msg.length) return null;
      const ptr = ((len & 0x3f) << 8) | msg[pos + 1];
      if (!jumped) next = pos + 2;
      jumped = true;
      pos = ptr;
      continue;
    }
    if (pos + 1 + len > msg.length) return null;
    labels.push(msg.subarray(pos + 1, pos + 1 + len).toString('utf8'));
    pos += 1 + len;
  }
  return null;
}

export interface MdnsQuestion { name: string; type: number; unicast: boolean }

export function parseMdnsQuestions(msg: Buffer): MdnsQuestion[] {
  if (msg.length < 12) return [];
  const flags = msg.readUInt16BE(2);
  if (flags & 0x8000) return []; // response, not a query
  const qd = msg.readUInt16BE(4);
  const out: MdnsQuestion[] = [];
  let pos = 12;
  for (let i = 0; i < qd; i++) {
    const decoded = decodeName(msg, pos);
    if (!decoded || decoded.next + 4 > msg.length) break;
    const type = msg.readUInt16BE(decoded.next);
    const qclass = msg.readUInt16BE(decoded.next + 2);
    out.push({ name: decoded.name, type, unicast: Boolean(qclass & 0x8000) });
    pos = decoded.next + 4;
  }
  return out;
}

export function buildMdnsResponse(id: number, answers: Array<{ name: string; ip: string }>, ttlSec = 120): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id, 0);
  header.writeUInt16BE(0x8400, 2); // response + authoritative
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(answers.length, 6);
  const records = answers.map(({ name, ip }) => {
    const octets = ip.split('.').map((o) => (Number.isInteger(Number(o)) ? Number(o) : 0) & 0xff);
    while (octets.length < 4) octets.push(0);
    const fixed = Buffer.alloc(10 + 4);
    fixed.writeUInt16BE(1, 0); // A
    fixed.writeUInt16BE(0x8001, 2); // IN + cache-flush
    fixed.writeUInt32BE(ttlSec, 4);
    fixed.writeUInt16BE(4, 8);
    fixed[10] = octets[0]; fixed[11] = octets[1]; fixed[12] = octets[2]; fixed[13] = octets[3];
    return Buffer.concat([encodeName(name), fixed]);
  });
  return Buffer.concat([header, ...records]);
}

/**
 * Answers A queries for our stable names with the current LAN IP.
 * Best-effort by design: if UDP 5353 is taken (another mDNS service),
 * the agent keeps running on the IP link and logs the reason — the
 * name is an addition, never a new single point of failure.
 */
export class MdnsResponder {
  private socket: dgram.Socket | null = null;
  private names: string[];
  private ip: string;
  private readonly log: (m: string) => void;

  constructor(names: string[], ip: string, log: (m: string) => void = () => undefined) {
    this.names = names.map((n) => n.toLowerCase());
    this.ip = ip;
    this.log = log;
  }

  updateIp(ip: string): void {
    if (ip && ip !== this.ip) {
      this.ip = ip;
      this.announce();
    }
    // Self-heal: if the socket died earlier (error handler closed it),
    // an IP update / periodic caller revives the stable name instead
    // of it staying dead until agent restart.
    if (!this.socket && !this.stopped) void this.start();
  }
  private stopped = false;

  private announce(): void {
    if (!this.socket || !this.ip) return;
    const msg = buildMdnsResponse(0, this.names.map((name) => ({ name, ip: this.ip })));
    this.socket.send(msg, 5353, '224.0.0.251', () => undefined);
  }

  async start(): Promise<boolean> {
    this.stopped = false;
    if (this.socket) return true;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket = socket;
    socket.on('message', (msg, rinfo) => {
      try {
        const questions = parseMdnsQuestions(msg);
        const answers = questions
          .filter((q) => (q.type === 1 || q.type === 255) && this.names.includes(q.name))
          .map((q) => ({ name: q.name, ip: this.ip }));
        if (!answers.length || !this.ip) return;
        const id = msg.length >= 2 ? msg.readUInt16BE(0) : 0;
        const response = buildMdnsResponse(id, answers);
        const unicast = questions.some((q) => q.unicast);
        if (unicast) socket.send(response, rinfo.port, rinfo.address, () => undefined);
        else socket.send(response, 5353, '224.0.0.251', () => undefined);
      } catch {
        // Malformed LAN packet must never take the agent down.
      }
    });
    socket.on('error', (err) => {
      this.log(`mDNS stable-name responder stopped (${(err as Error).message}); IP link still works.`);
      try { socket.close(); } catch { /* already closed */ }
      if (this.socket === socket) this.socket = null;
    });
    return new Promise((resolve) => {
      socket.once('error', () => resolve(false));
      socket.bind(5353, () => {
        try { socket.addMembership('224.0.0.251'); } catch { /* unicast queries still answered */ }
        try { socket.setMulticastTTL(255); } catch { /* best effort */ }
        this.announce();
        resolve(true);
      });
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    await new Promise<void>((resolve) => {
      try { socket.close(() => resolve()); } catch { resolve(); }
    });
  }
}
