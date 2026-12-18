/**
 * Zill Bill Windows Desktop Print Agent — Main Entrypoint
 * Publisher: Rektrs (Private) Limited
 *
 * Features:
 * - Single-instance lockfile guard (prevents two agents from racing over COM/Bluetooth ports).
 * - Windows DPAPI secret storage for agentToken & lanSharedSecret (via ProtectedData CurrentUser scope).
 * - Persistent Bluetooth (JP80M_A6CF) and USB/COM transport manager with auto-reconnect.
 * - Authenticated private-LAN-only intake server for offline waiter mobile KOT printing.
 * - Outbound TLS cloud polling and heartbeat mirroring.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CloudRelayAndQueueWorker } from './cloud-poller.js';
import { DurableDiskQueue } from './disk-queue.js';
import { LocalLanIntakeServer } from './lan-server.js';
import type { AgentPrinterDescriptor } from './routing-policy.js';
import { PrinterTransportManager } from './transports.js';

export const AGENT_PUBLISHER = 'Rektrs (Private) Limited';
export const AGENT_VERSION = '1.0.0';

export interface StoredAgentConfig {
  cloudBaseUrl: string;
  tenantId: string;
  branchId: string;
  stationId: string;
  stationName: string;
  lanBindHost: string;
  lanPort: number;
  printers: AgentPrinterDescriptor[];
  agentTokenProtected: string;
  lanSharedSecretProtected: string;
}

export function getAgentDataDir(): string {
  if (process.env.ZILLBILL_AGENT_DATA_DIR) {
    return process.env.ZILLBILL_AGENT_DATA_DIR;
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'ZillBillPrintAgent');
  }
  return path.join(os.homedir(), '.zillbill-print-agent');
}

/**
 * Encrypts a secret using Windows DPAPI (CurrentUser scope) on win32.
 */
export function protectSecret(plaintext: string): string {
  if (process.platform === 'win32') {
    const script = `
      Add-Type -AssemblyName System.Security;
      $bytes = [System.Text.Encoding]::UTF8.GetBytes($env:ZB_SECRET_IN);
      $enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
      [Convert]::ToBase64String($enc)
    `;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, ZB_SECRET_IN: plaintext },
      encoding: 'utf8',
    }).trim();
    return `dpapi:${out}`;
  }
  return `plain-dev:${Buffer.from(plaintext, 'utf8').toString('base64')}`;
}

export function unprotectSecret(protectedValue: string): string {
  if (protectedValue.startsWith('dpapi:') && process.platform === 'win32') {
    const b64 = protectedValue.slice('dpapi:'.length);
    const script = `
      Add-Type -AssemblyName System.Security;
      $enc = [Convert]::FromBase64String($env:ZB_SECRET_IN);
      $dec = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);
      [System.Text.Encoding]::UTF8.GetString($dec)
    `;
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, ZB_SECRET_IN: b64 },
      encoding: 'utf8',
    });
  }
  if (protectedValue.startsWith('plain-dev:')) {
    return Buffer.from(protectedValue.slice('plain-dev:'.length), 'base64').toString('utf8');
  }
  return protectedValue;
}

export function acquireSingleInstanceLock(dataDir: string): () => void {
  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = path.join(dataDir, 'agent.lock');
  try {
    const fd = fs.openSync(lockPath, 'wx');
    fs.writeFileSync(fd, String(process.pid), 'utf8');
    fs.closeSync(fd);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      const existingPid = Number(fs.readFileSync(lockPath, 'utf8').trim());
      let alive = false;
      if (Number.isInteger(existingPid) && existingPid > 0) {
        try {
          process.kill(existingPid, 0);
          alive = true;
        } catch {
          alive = false;
        }
      }
      if (alive) {
        throw new Error(`Another Zill Bill Print Agent instance is already running (PID ${existingPid}).`);
      }
      // Stale lockfile from prior crash — reclaim cleanly
      fs.writeFileSync(lockPath, String(process.pid), 'utf8');
    } else {
      throw err;
    }
  }
  return () => {
    try {
      if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    } catch {
      // ignore
    }
  };
}

function argValue(args: string[], name: string): string {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : '';
}

/**
 * Gate merge-fix: enrollment CLI (was missing — main() exited telling the
 * operator to "run enrollment first" but no enrollment command existed).
 * Usage:
 *   node dist/index.js enroll --url https://<tenant>.zillbill.com --code ZB-XXXXXXXX \
 *     --usb-com COM3 --kot-com COM5 --lan-host 192.168.1.50
 * --usb-com: attached USB/COM receipt printer (bill/Z/documents primary).
 * --kot-com: outgoing Bluetooth COM port paired to the kitchen printer (KOT primary).
 * --kot-name: kitchen Bluetooth printer name (default JP80M_A6CF; admin-saved naam dein).
 * Printer fallback setting cloud se sync hoti hai (default ON).
 */
async function enroll(args: string[]): Promise<void> {
  const cloudBaseUrl = argValue(args, '--url').replace(/\/+$/, '');
  const code = argValue(args, '--code').trim().toUpperCase();
  const usbCom = argValue(args, '--usb-com').trim().toUpperCase();
  const kotCom = argValue(args, '--kot-com').trim().toUpperCase();
  const lanHost = argValue(args, '--lan-host').trim();
  const kotName = argValue(args, '--kot-name').trim() || 'JP80M_A6CF';
  if (!cloudBaseUrl || !code || !usbCom || !kotCom || !lanHost) {
    console.error('Usage: node dist/index.js enroll --url https://<tenant>.zillbill.com --code ZB-XXXXXXXX --usb-com COM3 --kot-com COM5 --lan-host 192.168.1.50');
    process.exit(2);
  }
  // Tenant is resolved server-side from the x-rektrs-tenant header (the
  // cashier PC has no browser cookie); derive the slug from the tenant
  // subdomain, e.g. https://sarayenawab.zillbill.com -> sarayenawab.
  const tenantSlug = new URL(cloudBaseUrl).hostname.split('.')[0];
  const res = await fetch(`${cloudBaseUrl}/api/v1/agents/enroll`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-rektrs-tenant': tenantSlug },
    body: JSON.stringify({ enrollmentCode: code, agentVersion: AGENT_VERSION, osPlatform: process.platform }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    console.error(`Enrollment failed (${res.status}): ${String(data.message || data.error || 'unknown error')}`);
    process.exit(1);
  }
  const config: StoredAgentConfig = {
    cloudBaseUrl,
    tenantId: String(data.tenantId),
    branchId: String(data.branchId),
    stationId: String(data.stationId),
    stationName: String(data.stationName || 'Cashier Counter PC'),
    lanBindHost: lanHost,
    lanPort: 18181,
    printers: [
      {
        stableHardwareId: `usb-receipt-${usbCom.toLowerCase()}`,
        displayName: 'POS Receipt Printer (USB)',
        transport: 'COM',
        purpose: 'BILL_DOCUMENT',
        comPort: usbCom,
      },
      {
        stableHardwareId: `bluetooth-${kotName.toLowerCase()}`,
        displayName: `Kitchen KOT Printer (${kotName})`,
        transport: 'BLUETOOTH',
        purpose: 'KOT_KITCHEN',
        bluetoothName: kotName,
        comPort: kotCom,
      },
    ],
    agentTokenProtected: protectSecret(String(data.agentToken)),
    lanSharedSecretProtected: protectSecret(String(data.lanSharedSecret)),
  };
  const dataDir = getAgentDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  const configPath = path.join(dataDir, 'agent-config.json');
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
  console.log(`Enrolled station "${config.stationName}" (${config.stationId}). Config saved to ${configPath}. Start the agent with: node dist/index.js`);
}

async function main(): Promise<void> {
  const dataDir = getAgentDataDir();
  const releaseLock = acquireSingleInstanceLock(dataDir);
  const configPath = path.join(dataDir, 'agent-config.json');

  if (!fs.existsSync(configPath)) {
    console.error(
      `[ZillBillPrintAgent] Missing ${configPath}. Run enrollment first with your one-time code from Hardware & Peripherals.`
    );
    releaseLock();
    process.exit(1);
  }

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as StoredAgentConfig;
  const agentToken = unprotectSecret(config.agentTokenProtected);
  const lanSharedSecret = unprotectSecret(config.lanSharedSecretProtected);

  const queue = new DurableDiskQueue(path.join(dataDir, 'queue'));
  const transports = new PrinterTransportManager();

  for (const printer of config.printers) {
    const reg = transports.registerPrinter(printer);
    if (!reg.ok) {
      console.error(`[ZillBillPrintAgent] Rejected printer "${printer.displayName}": ${reg.error} — ${reg.message}`);
    }
  }

  await transports.probeAll();
  transports.startAutoReconnectLoop(5000);

  const lanServer = new LocalLanIntakeServer(
    {
      bindHost: config.lanBindHost,
      port: config.lanPort || 18181,
      tenantId: config.tenantId,
      branchId: config.branchId,
      stationId: config.stationId,
      agentVersion: AGENT_VERSION,
      lanSharedSecret,
    },
    queue,
    transports
  );
  const bound = await lanServer.start();
  const lanEndpointUrl = `http://${bound.host}:${bound.port}`;

  const worker = new CloudRelayAndQueueWorker(
    {
      cloudBaseUrl: config.cloudBaseUrl.replace(/\/+$/, ''),
      tenantId: config.tenantId,
      branchId: config.branchId,
      stationId: config.stationId,
      agentToken,
      agentVersion: AGENT_VERSION,
      lanEndpointUrl,
    },
    queue,
    transports
  );

  await worker.sendHeartbeat();
  worker.start();

  console.log(
    `[ZillBillPrintAgent] Started v${AGENT_VERSION} (${AGENT_PUBLISHER}) — Station "${config.stationName}" | LAN intake ${lanEndpointUrl}`
  );

  const shutdown = async () => {
    worker.stop();
    transports.stopAutoReconnectLoop();
    await lanServer.stop();
    releaseLock();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const entryName = (process.argv[1] || '').replace(/\\/g, '/').split('/').pop() || '';
if (
  import.meta.url === `file://${process.argv[1]}` ||
  entryName === 'index.js' ||
  entryName.toLowerCase().startsWith('zillbill-print-agent')
) {
  if (process.argv[2] === 'enroll') {
    void enroll(process.argv.slice(3));
  } else {
    void main();
  }
}
