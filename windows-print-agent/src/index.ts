/**
 * ZillBill Windows Desktop Print Agent — Main Entrypoint
 * Publisher: Rektrs (Private) Limited
 *
 * Features:
 * - Single-instance lockfile guard (prevents two agents from racing over COM/Bluetooth ports).
 * - Windows DPAPI secret storage for agentToken & lanSharedSecret (via ProtectedData CurrentUser scope).
 * - Owner-assigned printer slots (Bill, Kitchen 1 KOT, Kitchen 2 KOT; USB/Bluetooth/LAN) transport manager with auto-reconnect.
 * - Printer Fallback (v1.2.1, default
 *   ON, GUI ON/OFF saved in config): owner slot first; if that printer is
 *   off/not found the job prints on another available printer (Bill on
 *   Bluetooth, KOT on USB included), clearly marked FALLBACK in job/log/GUI.
 *   A possibly-partial print is never resent in full to another printer.
 * - Authenticated private-LAN-only intake server for offline waiter mobile KOT printing.
 * - Outbound TLS cloud polling and heartbeat mirroring.
 */

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CloudRelayAndQueueWorker } from './cloud-poller.js';
import { DurableDiskQueue } from './disk-queue.js';
import { LocalLanIntakeServer } from './lan-server.js';
import {
  describePrinter,
  duplicateDeviceWarnings,
  normalizeBluetoothAddress,
  purposeForSlot,
  slotOfPrinter,
  validateAgentPrinterBinding,
  type AgentPrinterDescriptor,
  type AgentPrinterSlot,
  type AgentTransportType,
} from './routing-policy.js';
import { PrinterTransportManager, PrintWriteError } from './transports.js';
import { COM_WORKER_FLAG, runComWorker } from './com-worker.js';
import { GuiServer, type GuiController, type GuiStatus } from './gui.js';
import { deriveEdgeDeviceToken, EdgeHubStore, EdgeSyncWorker } from './edge-hub.js';
import { createRequire } from 'node:module';

/** QR SVG for the waiter-mobile local link (qrcode, MIT). */
async function qrSvgFor(url: string): Promise<string> {
  try {
    let req: ReturnType<typeof createRequire>;
    try { req = createRequire(import.meta.url); }
    catch { req = createRequire(path.join(process.cwd(), 'qr-anchor.cjs')); }
    // Core + SVG renderer directly (avoids the PNG renderer dep chain).
    const core = req('qrcode/lib/core/qrcode') as {
      create: (text: string, opts: Record<string, unknown>) => unknown;
    };
    const svg = req('qrcode/lib/renderer/svg') as {
      render: (qr: unknown, opts: Record<string, unknown>) => string;
    };
    return svg.render(core.create(url, { errorCorrectionLevel: 'M' }), { margin: 1, width: 190 });
  } catch {
    return '';
  }
}
import { runDeviceAction, runDeviceCheck, type DeviceAction, type DeviceCheckReport } from './device-check.js';
import {
  discoverPrinters,
  resolveBluetoothDevice,
  type PrinterDiscovery,
} from './printer-discovery.js';
import {
  connectorHealth,
  humanDisconnectReason,
  planBluetoothSetup,
  printerIdentity,
  remapBluetoothPorts,
  restoreBluetoothIdentity,
  setupGate,
  type ConnectorHealth,
  type TestPrintRecords,
} from './connector-health.js';
import {
  MdnsResponder,
  evaluateDhcpCheck,
  localNamesFor,
  macForIp,
  parseIpconfigDhcp,
  stableLocalName,
  type DhcpCheck,
  type DhcpInfo,
} from './lan-identity.js';
import {
  checkForUpdate,
  downloadAndStageUpdate,
  findInstallerZip,
  readPreviousInstaller,
  readStagedUpdate,
  rememberCurrentInstaller,
  updaterScript,
  type StagedUpdate,
  type UpdateInfo,
} from './auto-update.js';
import {
  CloudStatusTracker,
  PrinterConnectionTracker,
  deriveEdgeLocalState,
  deriveStatusSummary,
  type PrinterStatusSnapshot,
} from './status-state.js';

export const AGENT_PUBLISHER = 'Rektrs (Private) Limited';
/** Release version. package.json is the single source of truth: the
 *  installer derives its version and default exe path from it, and
 *  the update test fails if this constant drifts from package.json. */
export const AGENT_VERSION = '1.5.5';

export interface StoredAgentConfig {
  cloudBaseUrl: string;
  tenantId: string;
  branchId: string;
  stationId: string;
  stationName: string;
  lanBindHost: string;
  lanPort: number;
  /** Previous LAN IP, used to check whether the router reservation held. */
  previousLanIp?: string;
  /** Printer Fallback ON/OFF (GUI setting). Undefined in old configs = ON. */
  printerFallbackEnabled?: boolean;
  printers: AgentPrinterDescriptor[];
  /** Test-print gate: pass record per slot, void when the device changes. */
  testPrintPassed?: TestPrintRecords;
  agentTokenProtected: string;
  lanSharedSecretProtected: string;
}

/** Station identity: one persistent id per PC, survives reinstall. */
export function machineIdentity(dataDir = getAgentDataDir()): { machineId: string; hostname: string } {
  const file = path.join(dataDir, 'machine-id.txt');
  let machineId = '';
  try { machineId = fs.readFileSync(file, 'utf8').trim(); } catch { /* first run */ }
  if (!/^[A-Za-z0-9-]{8,128}$/.test(machineId)) {
    machineId = crypto.randomUUID();
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, machineId, 'utf8');
    } catch { /* identity still sent this run */ }
  }
  return { machineId, hostname: os.hostname() };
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
 * DPAPI secret storage is asynchronous only. The old synchronous
 * PowerShell calls (spawnSync ETIMEDOUT) blocked every service and
 * are deleted — one slow call must never stop the agent.
 */
const secretCache = new Map<string,string>();
function runPowerShellAsync(script: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script],
      { env:{...process.env, ZB_SECRET_IN:input}, encoding:'utf8', windowsHide:true, timeout:20000 },
      (err, stdout) => err ? reject(err) : resolve(String(stdout||'').trim()));
  });
}
export async function protectSecretAsync(plaintext: string): Promise<string> {
  if (process.platform !== 'win32') { const v=`plain-dev:${Buffer.from(plaintext,'utf8').toString('base64')}`; secretCache.set(v,plaintext); return v; }
  const script = "Add-Type -AssemblyName System.Security; $bytes=[System.Text.Encoding]::UTF8.GetBytes($env:ZB_SECRET_IN); $enc=[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Convert]::ToBase64String($enc)";
  const out = await runPowerShellAsync(script, plaintext);
  const value = `dpapi:${out}`; secretCache.set(value, plaintext); return value;
}
export async function unprotectSecretAsync(protectedValue: string): Promise<string> {
  const cached = secretCache.get(protectedValue); if (cached !== undefined) return cached;
  if (!(protectedValue.startsWith('dpapi:') && process.platform === 'win32')) { const v=protectedValue.startsWith('plain-dev:')?Buffer.from(protectedValue.slice(10),'base64').toString('utf8'):protectedValue; secretCache.set(protectedValue,v); return v; }
  const script = "Add-Type -AssemblyName System.Security; $enc=[Convert]::FromBase64String($env:ZB_SECRET_IN); $dec=[System.Security.Cryptography.ProtectedData]::Unprotect($enc,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [System.Text.Encoding]::UTF8.GetString($dec)";
  const out = await runPowerShellAsync(script, protectedValue.slice(6));
  secretCache.set(protectedValue, out); return out;
}
export function cachedSecret(protectedValue: string): string {
  return secretCache.get(protectedValue) ?? (protectedValue.startsWith('plain-dev:') ? Buffer.from(protectedValue.slice(10),'base64').toString('utf8') : '');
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
        throw new Error('ZillBill Print Agent is already running on this computer.');
      }
      // Stale lockfile from prior crash — reclaim cleanly. Remove then
      // create exclusively so two starters cannot both claim it.
      try { fs.unlinkSync(lockPath); } catch { /* raced */ }
      const fd2 = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd2, String(process.pid), 'utf8');
      fs.closeSync(fd2);
    } else {
      throw err;
    }
  }
  return () => {
    try {
      // Only remove our own lock; a newer instance may have reclaimed it.
      if (fs.readFileSync(lockPath, 'utf8').trim() === String(process.pid)) fs.unlinkSync(lockPath);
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
 * Enrollment CLI (previously missing: main() exited telling the
 * operator to "run enrollment first" but no enrollment command existed).
 * Usage:
 *   node dist/index.js enroll --url https://<tenant>.zillbill.com --code ZB-XXXXXXXX \
 *     --usb-com COM3 --kot-com COM5 --lan-host 192.168.1.50
 * --usb-com: Bill slot printer COM port (owner can change slot assignment later in the application window).
 * --kot-com: Kitchen 1 KOT slot printer COM port (owner can change it later in the application window).
 */
export function detectLanIpv4(): string {
  const nets = os.networkInterfaces();
  const candidates: string[] = [];
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      // Private LAN only, no APIPA (169.254 = no router/DHCP yet):
      // picking a public/virtual address made the LAN bind throw and
      // took the whole agent start down with it.
      if (n.family === 'IPv4' && !n.internal &&
          /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)) candidates.push(n.address);
    }
  }
  const score = (ip: string) => ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3;
  candidates.sort((a, b) => score(a) - score(b));
  return candidates[0] || '';
}

function normalizeTenantUrl(raw: string): string {
  let url = (raw || '').trim().replace(/\s+/g, '');
  if (!url) {
    throw new Error('Enter your restaurant web address first, for example https://your-restaurant.zillbill.com, then press Enroll again.');
  }
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  let parsed: URL;
  try { parsed = new URL(url); } catch {
    throw new Error('That restaurant web address is not valid. Example: https://your-restaurant.zillbill.com');
  }
  const localDev = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !localDev) {
    throw new Error('Use the secure restaurant web address starting with https:// so the enrollment code stays protected.');
  }
  return parsed.origin;
}


interface EnrollSlotInput {
  slot?: string; auto?: boolean; enabled?: boolean;
  transport?: string; comPort?: string; deviceName?: string;
  bluetoothAddress?: string;
}

/**
 * All three slots (Bill / Kitchen 1 / Kitchen 2) are always created
 * at enrollment. "Select Automatically" chooses from the actual
 * devices fetched from the system: Bill prefers USB and the kitchen
 * slots prefer paired Bluetooth printers by name. One device is not
 * auto-assigned to two slots, except in a single-printer setup (one
 * Bluetooth printer, 2026-12-19), where that printer is assigned to
 * all three slots and, with fallback ON, every KOT and receipt
 * prints on it.
 */
export async function resolveEnrollPrinters(values: {
  usbCom?: string; kotCom?: string; kot2Com?: string; slots?: string;
}): Promise<AgentPrinterDescriptor[]> {
  let rows: EnrollSlotInput[] = [];
  if (values.slots) {
    try { rows = JSON.parse(values.slots) as EnrollSlotInput[]; } catch { rows = []; }
  }
  if (!rows.length) {
    rows = [
      { slot: 'BILL', transport: 'USB', comPort: values.usbCom || '' },
      { slot: 'KOT1', transport: 'BLUETOOTH', comPort: values.kotCom || '' },
      { slot: 'KOT2', transport: 'BLUETOOTH', comPort: values.kot2Com || '' },
    ];
  }
  const discovery = await discoverPrinters();
  // Single-printer setup: with only one device, all three slots use it.
  const allPorts = new Set<string>([
    ...discovery.bluetoothDevices.filter((d) => d.comPort).map((d) => d.comPort),
    ...discovery.comPorts.filter((d) => d.kind !== 'BLUETOOTH').map((d) => d.port),
  ]);
  const singlePrinter = allPorts.size === 1;
  const used = new Set<string>();
  const printers: AgentPrinterDescriptor[] = [];
  for (const slot of ['BILL', 'KOT1', 'KOT2'] as AgentPrinterSlot[]) {
    const row = rows.find((r) => String(r.slot || '').toUpperCase() === slot) || {};
    let transport = String(row.transport || (slot === 'BILL' ? 'USB' : 'BLUETOOTH')).toUpperCase();
    if (transport === 'COM') transport = 'USB';
    if (!['USB', 'BLUETOOTH', 'LAN_9100'].includes(transport)) {
      throw new Error(SLOT_TITLES[slot] + ': choose USB, Bluetooth, or Select Automatically. The enrollment code has not been used yet.');
    }
    let deviceName = String(row.deviceName || '').trim();
    let bluetoothAddress = normalizeBluetoothAddress(row.bluetoothAddress);
    let comPort = String(row.comPort || '').trim().toUpperCase().replace(/\s+/g, '');
    let enabled = row.enabled !== false;

    if (row.auto) {
      const bt = discovery.bluetoothDevices.filter((d) => d.comPort && (singlePrinter || !used.has(d.comPort)));
      const usb = discovery.comPorts.filter((d) => d.kind !== 'BLUETOOTH' && (singlePrinter || !used.has(d.port)));
      if (slot === 'BILL' && usb.length) {
        transport = 'USB'; comPort = usb[0].port; deviceName = ''; bluetoothAddress = '';
      } else if (bt.length) {
        transport = 'BLUETOOTH'; comPort = bt[0].comPort; deviceName = bt[0].name;
        bluetoothAddress = normalizeBluetoothAddress(bt[0].mac);
      } else if (usb.length) {
        transport = 'USB'; comPort = usb[0].port; deviceName = ''; bluetoothAddress = '';
      } else {
        enabled = false; comPort = ''; deviceName = ''; bluetoothAddress = '';
      }
    }
    if (transport === 'BLUETOOTH') {
      // The MAC address is the slot identity; the name is display only
      // and the COM port is resolved from the address. A legacy
      // name-only selection migrates to the address here.
      const device = resolveBluetoothDevice(discovery, { bluetoothAddress, deviceName, comPort });
      if (device) {
        bluetoothAddress = normalizeBluetoothAddress(device.mac) || bluetoothAddress;
        deviceName = device.name;
        comPort = device.comPort;
      } else if (!deviceName && comPort) {
        deviceName = discovery.comPorts.find((d) => d.port === comPort)?.bluetoothName || '';
        bluetoothAddress = normalizeBluetoothAddress(
          discovery.comPorts.find((d) => d.port === comPort)?.mac) || bluetoothAddress;
      }
      if ((deviceName || bluetoothAddress) && !comPort && enabled) {
        throw new Error(
          'Bluetooth printer "' + (deviceName || 'selected printer') + '" is paired but Windows has not given it a serial port. ' +
          'Remove the printer in Windows Bluetooth settings, pair it again, then press Refresh Devices and select it again. ' +
          'The enrollment code has not been used yet.'
        );
      }
    } else {
      bluetoothAddress = '';
    }
    if (comPort && !/^COM[0-9]+$/.test(comPort)) {
      throw new Error(SLOT_TITLES[slot] + ' device is not valid. Select a name from the dropdown or leave Select Automatically.');
    }
    if (!comPort) enabled = false;
    if (enabled && comPort) used.add(comPort);
    printers.push({
      stableHardwareId: `slot-${slot.toLowerCase()}`,
      displayName: SLOT_TITLES[slot],
      transport: (transport === 'USB' ? 'COM' : transport) as AgentTransportType,
      purpose: purposeForSlot(slot),
      slot,
      enabled,
      deviceName,
      bluetoothName: transport === 'BLUETOOTH' ? deviceName : '',
      bluetoothAddress: transport === 'BLUETOOTH' ? bluetoothAddress : '',
      comPort,
      kitchenName: slot === 'BILL' ? '' : (slot === 'KOT1' ? 'Kitchen 1' : 'Kitchen 2'),
    });
  }
  return printers;
}

async function enrollWithValues(values: {url:string;code:string;usbCom?:string;kotCom?:string;kot2Com?:string;slots?:string;lanHost:string}): Promise<StoredAgentConfig> {
  const cloudBaseUrl = normalizeTenantUrl(values.url);
  const code = (values.code || '').trim().toUpperCase().replace(/\s+/g, '');
  let lanHost = (values.lanHost || '').trim().replace(/\s+/g, '');
  if (!code) {
    throw new Error('Enrollment code is empty. In the web app open Hardware & Peripherals > Desktop Print Agent > Generate Enrollment Code, then enter the code here. Codes last 15 minutes.');
  }
  if (!/^ZB-[A-Z0-9]{8}$/.test(code)) {
    throw new Error('Enrollment code format is wrong. Codes look like ZB-XXXXXXXX. Generate a new code in the web app and copy the whole code.');
  }
  const enrollPrinters = await resolveEnrollPrinters(values);
  if (!lanHost) lanHost = detectLanIpv4();
  if (lanHost && !/^(\d{1,3}\.){3}\d{1,3}$/.test(lanHost)) {
    throw new Error('LAN IP is not valid: "' + lanHost + '". Example: 192.168.1.33 — or leave it empty and the system will detect it.');
  }
  if (!lanHost) lanHost = '127.0.0.1';
  const localIps = Object.values(os.networkInterfaces()).flatMap((l) => (l || []).map((n) => n.address));
  if (lanHost !== '127.0.0.1' && !localIps.includes(lanHost)) {
    const detected = detectLanIpv4();
    if (detected) lanHost = detected;
  }
  const tenantSlug = new URL(cloudBaseUrl).hostname.split('.')[0];
  let res: Response | null = null;
  let lastStatus = 0;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      res = await fetch(`${cloudBaseUrl}/api/v1/agents/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-rektrs-tenant': tenantSlug },
        body: JSON.stringify({ enrollmentCode: code, agentVersion: AGENT_VERSION, osPlatform: process.platform, ...machineIdentity() }),
        signal: AbortSignal.timeout(30000),
      });
      lastStatus = res.status;
      if (res.status !== 502 && res.status !== 503 && res.status !== 504) break;
    } catch {
      res = null;
      lastStatus = 0;
    }
    if (attempt < 4) await new Promise((r) => setTimeout(r, attempt * 3000));
  }
  if (!res) {
    throw new Error('Could not reach the server (' + cloudBaseUrl + ') after 4 tries. Check the internet connection and the Tenant URL, for example https://your-restaurant.zillbill.com, then press Enroll again. If the code is older than 15 minutes, generate a new one.');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (res.status === 401 || res.status === 400 || res.status === 404 || res.status === 409 || res.status === 410) {
      throw new Error('That enrollment code was not accepted. It may have expired or already been used. Generate a NEW code in the web app (Hardware & Peripherals > Desktop Print Agent > Generate Enrollment Code) and enter it immediately.');
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error('The server is not responding right now after 4 tries. Wait one minute and press Enroll again. If the code is older than 15 minutes, generate a new one.');
    }
    throw new Error('Enrollment did not complete. Check the restaurant web address and code, generate a new code, and try again.');
  }
  if (!data.tenantId || !data.branchId || !data.stationId || !data.agentToken || !data.lanSharedSecret) {
    throw new Error('Enrollment response from the server was incomplete, so nothing was saved. Generate a new code and try again.');
  }
  const required = ['tenantId', 'branchId', 'stationId', 'agentToken', 'lanSharedSecret'];
  if (required.some((k) => !String(data[k] ?? '').trim())) {
    throw new Error('The server reply was incomplete, so this computer was not enrolled. Generate a new enrollment code and try again. Your previous enrollment, if any, is unchanged.');
  }
  const config: StoredAgentConfig = {
    cloudBaseUrl,
    tenantId: String(data.tenantId),
    branchId: String(data.branchId),
    stationId: String(data.stationId),
    stationName: String(data.stationName || 'Cashier Counter PC'),
    lanBindHost: lanHost,
    lanPort: 18181,
    printerFallbackEnabled: true,
    printers: enrollPrinters,
    agentTokenProtected: await protectSecretAsync(String(data.agentToken)),
    lanSharedSecretProtected: await protectSecretAsync(String(data.lanSharedSecret)),
  };
  const dataDir = getAgentDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  // Tray Quit flag: clear it when the agent starts again so the
  // watchdog resumes protection.
  try { fs.unlinkSync(path.join(dataDir, 'agent-quit.txt')); } catch { /* no flag */ }
  const configPath = path.join(dataDir, 'agent-config.json');
  const configTmp = `${configPath}.tmp-${process.pid}`;
  fs.writeFileSync(configTmp, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(configTmp, configPath);
  console.log(`Enrolled station "${config.stationName}".`);
  return config;
}

async function enroll(args: string[]): Promise<void> {
  try {
    await enrollWithValues({
      url: argValue(args, '--url'), code: argValue(args, '--code'),
      usbCom: argValue(args, '--usb-com'), kotCom: argValue(args, '--kot-com'), kot2Com: argValue(args, '--kot2-com'),
      lanHost: argValue(args, '--lan-host'),
    });
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}


const logLines: string[] = [];
function redactLogMessage(message: string): string {
  return message
    .replace(/([?&]t=)[^&\s]+/gi, '$1[redacted]')
    .replace(/\b(agentToken|lanSharedSecret|guiToken|token|enrollmentCode|code)\b(\s*[:=]\s*)[^\s,;]+/gi, '$1$2[redacted]')
    .replace(/\bZB-[A-Z0-9-]+\b/gi, 'ZB-[redacted]');
}
function log(message: string): void {
  const line = `[${new Date().toISOString()}] ${redactLogMessage(message)}`;
  logLines.push(line);
  if (logLines.length > 200) logLines.splice(0, logLines.length - 200);
  console.log(line);
}

function guiToken(dataDir: string): string {
  const tokenPath = path.join(dataDir, 'gui-token.txt');
  try {
    const existing = fs.readFileSync(tokenPath, 'utf8').trim();
    if (existing.length >= 24) return existing;
  } catch { /* create below */ }
  const token = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(tokenPath, token, 'utf8');
  return token;
}

function openAppWindow(url: string): void {
  if (process.platform !== 'win32') {
    // Never log the GUI URL: it carries the per-install token.
    log('Application window ready on this computer (127.0.0.1:18182).');
    return;
  }
  // Prefer an Edge/Chrome app window so it behaves as a desktop application,
  // not a browser tab or CLI. Fall back to the default browser.
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ...(localAppData ? [
      path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ] : []),
  ];
  const browser = candidates.find((c) => fs.existsSync(c));
  try {
    if (browser) {
      const child = spawn(browser, [`--app=${url}`, '--window-size=1280,860', '--start-maximized'], { detached: true, stdio: 'ignore' });
      child.on('error', (e) => log(`Could not open the application window. Double-click the ZillBill Print Agent desktop shortcut.`));
      child.unref();
    } else {
      const child = spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' });
      child.on('error', (e) => log(`Could not open the application window. Double-click the ZillBill Print Agent desktop shortcut.`));
      child.unref();
    }
  } catch (err) {
    log(`Could not open the application window. Double-click the ZillBill Print Agent desktop shortcut.`);
  }
}


const SLOT_TITLES: Record<AgentPrinterSlot, string> = {
  BILL: 'Bill Printer',
  KOT1: 'Kitchen 1 KOT Printer',
  KOT2: 'Kitchen 2 KOT Printer',
};
const SLOT_DETAILS: Record<AgentPrinterSlot, string> = {
  BILL: 'Bill, pre-bill, Z report and documents print first on the printer you set here. If it is off and Printer Fallback is ON, they print on another available printer (marked FALLBACK).',
  KOT1: 'Kitchen 1 KOT prints first on the printer you set here. If it is off and Printer Fallback is ON, KOT prints on another available printer (marked FALLBACK).',
  KOT2: 'Kitchen 2 KOT prints first on the printer you set here. Turn it on only if you use a second kitchen printer.',
};

export function normalizePrinterSlots(printers: AgentPrinterDescriptor[]): AgentPrinterDescriptor[] {
  const bySlot = new Map<AgentPrinterSlot, AgentPrinterDescriptor>();
  for (const printer of printers || []) {
    const slot = slotOfPrinter(printer);
    if (slot && !bySlot.has(slot)) bySlot.set(slot, printer);
  }
  return (['BILL', 'KOT1', 'KOT2'] as AgentPrinterSlot[]).map((slot) => {
    const existing = bySlot.get(slot);
    if (existing) {
      // A saved slot that still carries a Bluetooth MAC or Bluetooth
      // name IS a Bluetooth assignment, even if an older save flipped
      // its transport to USB/COM. Never let that flip erase the
      // owner's assignment (v1.5.0 field screenshot: all slots USB).
      const btIdentity = normalizeBluetoothAddress(existing.bluetoothAddress)
        || (existing.bluetoothName || '').trim();
      return {
        ...existing,
        transport: btIdentity && existing.transport !== 'LAN_9100'
          ? 'BLUETOOTH' as AgentTransportType : existing.transport,
        bluetoothAddress: btIdentity
          ? normalizeBluetoothAddress(existing.bluetoothAddress) : '',
        stableHardwareId: `slot-${slot.toLowerCase()}`,
        displayName: SLOT_TITLES[slot],
        purpose: purposeForSlot(slot),
        slot,
        enabled: existing.enabled !== false,
      };
    }
    return {
      stableHardwareId: `slot-${slot.toLowerCase()}`,
      displayName: SLOT_TITLES[slot],
      transport: slot === 'BILL' ? 'COM' as AgentTransportType : 'BLUETOOTH' as AgentTransportType,
      purpose: purposeForSlot(slot),
      slot,
      enabled: false,
      bluetoothName: '',
      bluetoothAddress: '',
      comPort: '',
    };
  });
}

function deviceLabel(printer: AgentPrinterDescriptor): string {
  if (printer.enabled === false) return 'Not set / turned off';
  if (printer.transport === 'LAN_9100') return `Network printer (${printer.lanHost || 'address not set'})`;
  if (printer.transport === 'BLUETOOTH') return printer.bluetoothName || printer.deviceName || 'Bluetooth printer';
  // Status truth: a named printer is shown by its name, never
  // relabelled as a generic USB printer.
  return printer.deviceName || 'USB printer';
}

class AgentRuntime implements GuiController {
  private config: StoredAgentConfig | null = null;
  private queue: DurableDiskQueue | null = null;
  private transports = new PrinterTransportManager();
  private lanServer: LocalLanIntakeServer | null = null;
  private worker: CloudRelayAndQueueWorker | null = null;
  private edgeHub: EdgeHubStore | null = null;
  private edgeSync: EdgeSyncWorker | null = null;
  private edgeError: string | null = null;
  private running = false;
  private starting = false;
  private intentionalStop = false;
  private supervisorTimer: NodeJS.Timeout | null = null;
  private lanEndpointUrl = '';
  private readonly cloudStatus = new CloudStatusTracker();
  private readonly printerTrackers = new Map<string, PrinterConnectionTracker>();
  private lastHeartbeatCheck = 0;
  private lastDiscovery: PrinterDiscovery | null = null;
  private mdns: MdnsResponder | null = null;
  private ipWatchTimer: NodeJS.Timeout | null = null;
  private dhcpInfo: DhcpInfo | null = null;
  private dhcpCheckAt = 0;
  private previousLanIp = '';
  private discoveryRefreshAt = 0;
  private updateInfo: UpdateInfo | null = null;
  private updateTimer: NodeJS.Timeout | null = null;
  private enrolling = false;
  /** Background discovery refresh; status/GUI never wait on PowerShell. */
  private refreshDiscovery(): void {
    if (Date.now() - this.discoveryRefreshAt < 15000) return;
    this.discoveryRefreshAt = Date.now();
    void discoverPrinters().then((d) => { this.lastDiscovery = d; }).catch(() => undefined);
  }
  private connectorSlots(): ConnectorHealth[] {
    this.refreshDiscovery();
    const statuses = this.transports.getStatuses();
    return normalizePrinterSlots(this.config?.printers || []).map((printer) => {
      const st = statuses.find((x) => x.slot === slotOfPrinter(printer));
      return connectorHealth({
        printer,
        connected: !!st?.connected,
        disconnectReason: printer.enabled === false ? 'SLOT_OFF' : (st?.disconnectReason ?? null),
        discovery: this.lastDiscovery,
        testRecords: this.config?.testPrintPassed,
      });
    });
  }
  private updatesDir(): string { return path.join(this.dataDir, 'updates'); }

  /** Background update check: on start, then every 6 hours. */
  private scheduleUpdateChecks(): void {
    const run = () => { void this.refreshUpdateInfo().catch(() => undefined); };
    run();
    if (!this.updateTimer) {
      this.updateTimer = setInterval(run, 6 * 60 * 60 * 1000);
      this.updateTimer.unref?.();
    }
  }

  private async refreshUpdateInfo(): Promise<UpdateInfo> {
    if (!this.config) throw new Error('Enroll this computer first.');
    const agentToken = await unprotectSecretAsync(this.config.agentTokenProtected);
    this.updateInfo = await checkForUpdate({
      cloudBaseUrl: this.config.cloudBaseUrl,
      tenantId: this.config.tenantId,
      agentToken,
      currentVersion: AGENT_VERSION,
    });
    if (this.updateInfo.updateAvailable) {
      log(`Desktop app update available: v${this.updateInfo.latestVersion} (running v${AGENT_VERSION}). Open the app window to install it.`);
    }
    return this.updateInfo;
  }

  private updateStatus() {
    const staged = readStagedUpdate(this.updatesDir(), AGENT_VERSION);
    const previous = readPreviousInstaller(this.updatesDir());
    return {
      currentVersion: AGENT_VERSION,
      latestVersion: this.updateInfo?.latestVersion || staged?.version || null,
      updateAvailable: Boolean(this.updateInfo?.updateAvailable),
      notes: this.updateInfo?.notes || '',
      checkedAt: this.updateInfo?.checkedAt || null,
      stagedVersion: staged?.version || null,
      previousVersion: previous?.version || null,
    };
  }

  /** Operator backup: database and configuration, timestamped. */
  private backupNow(): { ok: boolean; message: string } {
    const dir = path.join(this.dataDir, 'edge-backups');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const made: string[] = [];
    const dbPath = path.join(this.dataDir, 'edge-hub.db');
    if (this.edgeHub) {
      const target = path.join(dir, `edge-hub-manual-${stamp}.db`);
      this.edgeHub.backupTo(target);
      made.push(path.basename(target));
    } else if (fs.existsSync(dbPath)) {
      const target = path.join(dir, `edge-hub-manual-${stamp}.db`);
      fs.copyFileSync(dbPath, target);
      made.push(path.basename(target));
    }
    if (fs.existsSync(this.configPath())) {
      const target = path.join(dir, `agent-config-${stamp}.json`);
      fs.copyFileSync(this.configPath(), target);
      made.push(path.basename(target));
    }
    if (!made.length) return { ok: false, message: 'Nothing to back up yet. Enroll this computer first.' };
    return { ok: true, message: 'Backup saved on this computer. Daily automatic backups also run; the last 7 are kept.' };
  }

  private listBackups(): string[] {
    try {
      return fs.readdirSync(path.join(this.dataDir, 'edge-backups'))
        .filter((f) => f.startsWith('edge-hub-') && f.endsWith('.db'))
        .sort().reverse();
    } catch { return []; }
  }

  private persistConfig(): void {
    if (!this.config) return;
    const tmp = `${this.configPath()}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), 'utf8');
    fs.renameSync(tmp, this.configPath());
  }
  /** Background remapping: if a COM port changes, re-identify the
   *  printer by Bluetooth name. */
  private async remapBluetoothByName(): Promise<void> {
    if (!this.config) return;
    try {
      const discovery = await discoverPrinters(true);
      this.lastDiscovery = discovery;
      // Preserve the owner assignment: slots flipped to USB while
      // still carrying Bluetooth identity (or pointing at a Bluetooth
      // serial port) return to Bluetooth before any other repair.
      const restored = restoreBluetoothIdentity(
        normalizePrinterSlots(this.config.printers), discovery);
      const current = restored.printers;
      if (restored.changes.length) {
        this.config.printers = current;
        this.persistConfig();
        for (const printer of current) this.transports.registerPrinter(printer);
        log(`Printer assignment restored to Bluetooth: ${restored.changes.map((c) => `${c.slot}=${c.name}`).join(', ')}.`);
      }
      // Stale-slot auto-repair (2026-12-21): slots stuck on an old USB
      // COM port, paired Bluetooth printers connected in Windows, no
      // slot using them by name, nothing connected -> assign by name
      // automatically and clear the old connection. Owner can still
      // change every slot afterwards in Printer Settings.
      const plan = planBluetoothSetup(current, discovery, Object.fromEntries(
        this.transports.getStatuses().map((x) => [x.slot, x.connected])));
      if (plan.needed) {
        const repaired = current.map((printer) => {
          const row = plan.slots.find((x) => x.slot === slotOfPrinter(printer))!;
          return { ...printer, transport: 'BLUETOOTH' as AgentTransportType, enabled: row.enabled,
            deviceName: row.deviceName, bluetoothName: row.deviceName,
            bluetoothAddress: row.bluetoothAddress, comPort: row.comPort,
            kitchenName: row.kitchenName };
        });
        this.config.printers = repaired;
        this.persistConfig();
        for (const printer of repaired) this.transports.registerPrinter(printer);
        log(`Stale printer slots repaired automatically from paired Bluetooth: ${plan.slots.filter((x) => x.enabled).map((x) => `${x.slot}=${x.deviceName}`).join(', ')}.`);
        await this.transports.probeAll();
        return;
      }
      const { printers, changes } = remapBluetoothPorts(current, discovery);
      if (!changes.length) return;
      this.config.printers = printers;
      this.persistConfig();
      for (const printer of printers) this.transports.registerPrinter(printer);
      for (const c of changes) {
        log(c.from !== c.to
          ? `Bluetooth printer "${c.name}" moved ${c.from} -> ${c.to}; ${c.slot} slot followed its MAC address.`
          : `Bluetooth printer "${c.name}" on ${c.slot} slot migrated to its MAC address identity.`);
      }
      await this.transports.probeAll();
    } catch { /* discovery failed: keep using the saved COM port */ }
  }
  // Cloud state has hysteresis: one slow or failed heartbeat does
  // not flash offline, sustained failure reports offline, and the
  // state before the first result is Checking, never Offline.
  private noteHeartbeat(ok: boolean): void { this.cloudStatus.note(ok); }
  private heartbeatAgeSec(): number | null { return this.cloudStatus.snapshot().heartbeatAgeSec; }
  private cloudConnectedNow(): boolean | null { return this.cloudStatus.snapshot().connected; }
  /** Shared printer-state tracker: the window, the tray and the
   *  cloud heartbeat mirror all report the same printer state. */
  private printerState(
    slot: string,
    connected: boolean,
    disconnectReason: string | null,
    enabled: boolean,
  ): PrinterStatusSnapshot {
    let tracker = this.printerTrackers.get(slot);
    if (!tracker) {
      tracker = new PrinterConnectionTracker();
      this.printerTrackers.set(slot, tracker);
    }
    return tracker.note({ enabled, connected, disconnectReason });
  }

  /** Stable local name for this tenant (mDNS), IP-independent. */
  private localName(): string {
    return this.config ? stableLocalName(this.config.cloudBaseUrl) : '';
  }

  /** DHCP check: asynchronous ipconfig on Windows, cached; never
   *  blocks the GUI. */
  private refreshDhcpInfo(): void {
    if (process.platform !== 'win32' || Date.now() - this.dhcpCheckAt < 5 * 60_000) return;
    this.dhcpCheckAt = Date.now();
    execFile('ipconfig.exe', ['/all'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }, (err, stdout) => {
      if (err) return;
      const ip = this.config?.lanBindHost || detectLanIpv4();
      this.dhcpInfo = parseIpconfigDhcp(String(stdout || ''), ip);
      this.worker?.setLanIdentity({ dhcpEnabled: this.dhcpInfo.dhcpEnabled, macAddress: macForIp(ip) });
    });
  }

  private dhcpCheck(): DhcpCheck {
    this.refreshDhcpInfo();
    const ip = this.config?.lanBindHost || detectLanIpv4();
    return evaluateDhcpCheck({
      ip,
      previousIp: this.previousLanIp || this.config?.previousLanIp || null,
      macAddress: macForIp(ip),
      dhcp: this.dhcpInfo,
    });
  }

  private loadTls(): { cert: string; key: string; port: number } | null {
    try {
      const cert = fs.readFileSync(path.join(this.dataDir, 'tls', 'cert.pem'), 'utf8');
      const key = fs.readFileSync(path.join(this.dataDir, 'tls', 'key.pem'), 'utf8');
      if (cert.includes('BEGIN CERTIFICATE') && key.includes('PRIVATE KEY')) {
        return { cert, key, port: 18443 };
      }
    } catch { /* no provisioned certificate: plain LAN HTTP */ }
    return null;
  }

  /**
   * IP-change handling: the router assigned a new address, so rebind the LAN
   * server, re-announce the stable name, heartbeat the new address.
   */
  private ipWatchBusy = false;
  private watchLanIp(): void {
    if (this.ipWatchTimer) return;
    this.ipWatchTimer = setInterval(() => {
      if (this.ipWatchBusy) return;
      this.ipWatchBusy = true;
      void (async () => {
        if (!this.running || !this.config) return;
        const detected = detectLanIpv4();
        if (!detected || detected === this.config.lanBindHost) return;
        const oldIp = this.config.lanBindHost;
        log(`LAN address changed ${oldIp} -> ${detected}; rebinding Edge Hub and updating terminals. Reserve the address in router DHCP to stop this.`);
        this.previousLanIp = oldIp;
        this.config.previousLanIp = oldIp;
        this.config.lanBindHost = detected;
        this.persistConfig();
        await this.lanServer?.stop();
        this.lanServer = null;
        await this.startLanServer();
        this.mdns?.updateIp(detected);
        this.worker?.setLanIdentity({ lanEndpointUrl: this.lanEndpointUrl, macAddress: macForIp(detected) });
        if (this.worker) { const hb = await this.worker.sendHeartbeat(); this.noteHeartbeat(hb.ok); }
      })().catch((err) => log(`LAN address watch failed: ${(err as Error).message}`))
        .finally(() => { this.ipWatchBusy = false; });
    }, 60_000);
    this.ipWatchTimer.unref?.();
  }

  private async startLanServer(): Promise<void> {
    const config = this.config!;
    const agentToken = await unprotectSecretAsync(config.agentTokenProtected);
    const lanSharedSecret = await unprotectSecretAsync(config.lanSharedSecretProtected);
    this.lanServer = new LocalLanIntakeServer(
      {
bindHost: config.lanBindHost, port: config.lanPort || 18181,
        tenantId: config.tenantId, branchId: config.branchId, stationId: config.stationId,
        agentVersion: AGENT_VERSION, lanSharedSecret, agentToken,
        edgeHub: this.edgeHub,
        localName: this.localName(),
        tls: this.loadTls(),
        cloudStatus: () => ({ connected: this.cloudConnectedNow(), heartbeatAgeSec: this.heartbeatAgeSec() }),
        onEdgeOrder: () => { void this.worker?.drainDiskQueue().catch(() => undefined); void this.edgeSync?.syncOnce().catch(() => undefined); },
      },
      this.queue!, this.transports
    );
    let bound: { host: string; port: number };
    try {
      bound = await this.lanServer.start();
    } catch (err) {
      if (config.lanBindHost === '127.0.0.1') throw err;
      // Saved/detected IP cannot be bound (adapter changed): keep the
      // hub alive on loopback and let the IP watch rebind when a real
      // LAN address appears, instead of failing the whole agent.
      log(`LAN address ${config.lanBindHost} could not be bound (${(err as Error).message}); Edge Hub is on this PC only (127.0.0.1) until a LAN address is available.`);
      this.lanServer = new LocalLanIntakeServer(
        {
          bindHost: '127.0.0.1', port: config.lanPort || 18181,
          tenantId: config.tenantId, branchId: config.branchId, stationId: config.stationId,
          agentVersion: AGENT_VERSION, lanSharedSecret, agentToken,
          edgeHub: this.edgeHub, localName: this.localName(), tls: null,
          cloudStatus: () => ({ connected: this.cloudConnectedNow(), heartbeatAgeSec: this.heartbeatAgeSec() }),
          onEdgeOrder: () => { void this.worker?.drainDiskQueue().catch(() => undefined); void this.edgeSync?.syncOnce().catch(() => undefined); },
        },
        this.queue!, this.transports
      );
      bound = await this.lanServer.start();
    }
    this.lanEndpointUrl = `http://${bound.host}:${bound.port}`;
  }

  constructor(private readonly dataDir: string) {}

  private configPath(): string { return path.join(this.dataDir, 'agent-config.json'); }

  loadConfig(): boolean {
    if (!fs.existsSync(this.configPath())) { this.config = null; return false; }
    try {
      this.config = JSON.parse(fs.readFileSync(this.configPath(), 'utf8')) as StoredAgentConfig;
      if (!this.config.cloudBaseUrl || !this.config.tenantId || !this.config.agentTokenProtected) {
        throw new Error('config incomplete');
      }
    } catch {
      // Corrupt/partial config used to crash main() before the GUI
      // opened, so the cashier had no way to re-enroll. Quarantine it
      // and open the enrollment window instead.
      try { fs.renameSync(this.configPath(), `${this.configPath()}.corrupt-${Date.now()}`); } catch { /* ignore */ }
      log('Saved agent config was damaged and has been set aside. Please enroll this computer again.');
      this.config = null;
      return false;
    }
    this.config.printers = normalizePrinterSlots(this.config.printers);
    // Printer Fallback defaults ON for configs saved before v1.2.1.
    if (this.config.printerFallbackEnabled === undefined) this.config.printerFallbackEnabled = true;
    return true;
  }

  /** Always connected: restart services automatically if they stop. */
  startSupervisor(): void {
    if (this.supervisorTimer) return;
    this.supervisorTimer = setInterval(() => {
      if (this.intentionalStop || this.starting || !this.config) return;
      if (this.running && this.worker && this.lanServer) {
        // mDNS self-heal piggyback (socket may have died silently).
        this.mdns?.updateIp(this.config.lanBindHost);
        return;
      }
      if (this.running) log('Supervisor: a service died while marked running; restarting services (Edge Hub always connected).');
      else log('Supervisor: services are stopped; restarting them (Edge Hub always connected).');
      this.running = false;
      void this.startServices().catch((err) =>
        log(`Supervisor restart failed: ${(err as Error).message}. Retrying in 5 seconds.`));
    }, 5000);
    this.supervisorTimer.unref?.();
  }

  async startServices(): Promise<void> {
    if (this.running || this.starting) return;
    this.intentionalStop = false;
    this.starting = true;
    try {
      await this.startServicesInner();
    } catch (err) {
      // Partial start must not leak reconnect loops / LAN sockets that
      // fight the supervisor's retry (duplicate COM probing class).
      this.running = false;
      try { this.edgeSync?.stop(); } catch { /* ignore */ }
      this.edgeSync = null;
      try { this.worker?.stop(); } catch { /* ignore */ }
      this.worker = null;
      try { await this.lanServer?.stop(); } catch { /* ignore */ }
      this.lanServer = null;
      try { await this.transports.releaseAll(); } catch { /* ignore */ }
      throw err;
    } finally {
      this.starting = false;
    }
  }

  private async startServicesInner(): Promise<void> {
    if (!this.config && !this.loadConfig()) {
      log('Not enrolled yet. Application window is open for enrollment.');
      return;
    }
    const config = this.config!;
    // The saved IP may no longer exist (the router assigned a new one).
    // Binding to it would fail the whole start; re-detect instead and
    // remember the old address as reservation evidence.
    const localIps = Object.values(os.networkInterfaces()).flatMap((l) => (l || []).map((n) => n.address));
    if (config.lanBindHost !== '127.0.0.1' && !localIps.includes(config.lanBindHost)) {
      const detected = detectLanIpv4();
      if (detected) {
        log(`Saved LAN address ${config.lanBindHost} is not on this PC any more; using ${detected}. Reserve the address in router DHCP (MAC ${macForIp(detected) || 'see app'}) so it stops changing.`);
        this.previousLanIp = config.lanBindHost;
        config.previousLanIp = config.lanBindHost;
        config.lanBindHost = detected;
        this.persistConfig();
      }
    }
    const agentToken = await unprotectSecretAsync(config.agentTokenProtected);
    this.queue = new DurableDiskQueue(path.join(this.dataDir, 'queue'));
    this.transports = new PrinterTransportManager({
      fallbackEnabled: config.printerFallbackEnabled !== false,
    });
    for (const printer of config.printers) {
      const reg = this.transports.registerPrinter(printer);
      if (!reg.ok) log(`Rejected printer "${printer.displayName}": ${reg.error} - ${reg.message}`);
    }
    await this.transports.probeAll();
    this.transports.startAutoReconnectLoop(5000);
    void this.remapBluetoothByName();
    // Edge Hub: local SQLite order store on this cashier PC.
    // If node:sqlite is unavailable the hub stays off with a clear error
    // and printing continues exactly as before.
    if (!this.edgeHub) {
      try {
        const printers = normalizePrinterSlots(config.printers);
        this.edgeHub = new EdgeHubStore(this.dataDir, {
          tenantId: config.tenantId, branchId: config.branchId, stationId: config.stationId,
          resolveKitchenSlot: (kitchenId, kitchenName) => {
            const norm = (v?: string) => (v || '').trim().toLowerCase();
            const kitchens = printers.filter((x) => slotOfPrinter(x) !== 'BILL' && x.enabled !== false);
            const named = kitchens.find(
              (x) => (norm(kitchenId) && norm(x.kitchenId) === norm(kitchenId)) ||
                     (norm(kitchenName) && norm(x.kitchenName) === norm(kitchenName))
            );
            if (named) return slotOfPrinter(named);
            const first = kitchens.find((x) => slotOfPrinter(x) === 'KOT1') || kitchens[0];
            return first ? slotOfPrinter(first) : null;
          },
        });
        this.edgeError = null;
        const mirrored = this.edgeHub.reconcilePrintJobs(this.queue);
        log(`Edge Hub ready: local order database ${this.edgeHub.dbPath} | ${mirrored.mirrored} queued KOT job(s) restored to print queue.`);
      } catch (err) {
        this.edgeHub = null;
        this.edgeError = (err as Error)?.message || 'Edge Hub could not start.';
        log(`Edge Hub OFF: ${this.edgeError}`);
      }
    }
    await this.startLanServer();
    // Stable name: <tenant>-pos.local answers on this LAN even if
    // the IP changes. Best-effort; IP link remains the fallback.
    if (!this.mdns) {
      this.mdns = new MdnsResponder(localNamesFor(config.cloudBaseUrl), config.lanBindHost, log);
      const mdnsOk = await this.mdns.start();
      log(mdnsOk
        ? `Stable local name ready: http://${this.localName()}:${config.lanPort || 18181}/app (IP link ${this.lanEndpointUrl}/app also works).`
        : 'Stable local name could not start (mDNS busy); IP link still works.');
    } else {
      this.mdns.updateIp(config.lanBindHost);
    }
    this.refreshDhcpInfo();
    this.worker = new CloudRelayAndQueueWorker(
      {
        cloudBaseUrl: config.cloudBaseUrl.replace(/\/+$/, ''),
        tenantId: config.tenantId, branchId: config.branchId, stationId: config.stationId,
        agentToken, agentVersion: AGENT_VERSION, lanEndpointUrl: this.lanEndpointUrl, log,
        lanLocalName: this.localName(), macAddress: macForIp(config.lanBindHost), dhcpEnabled: this.dhcpInfo?.dhcpEnabled ?? null,
        onHeartbeat: (ok) => this.noteHeartbeat(ok),
        printerConnectionState: (slot, connected, reason, enabled) =>
          this.printerState(slot, connected, reason, enabled),
      },
      this.queue, this.transports
    );
    const hb = await this.worker.sendHeartbeat();
    this.noteHeartbeat(hb.ok);
    this.lastHeartbeatCheck = Date.now();
    this.worker.start();
    if (this.edgeHub) {
      this.edgeSync = new EdgeSyncWorker(
        {
          cloudBaseUrl: config.cloudBaseUrl.replace(/\/+$/, ''),
          tenantId: config.tenantId, branchId: config.branchId, stationId: config.stationId,
          agentToken, agentVersion: AGENT_VERSION, log,
        },
        this.edgeHub
      );
      this.edgeSync.start();
    }
    this.running = true;
    this.watchLanIp();
    this.scheduleUpdateChecks();
    log(`Agent started v${AGENT_VERSION} (${AGENT_PUBLISHER}) - Station "${config.stationName}" | LAN intake ${this.lanEndpointUrl} | Cloud ${hb.ok ? 'connected' : 'offline'} | Printer Fallback ${this.transports.isFallbackEnabled() ? 'ON' : 'OFF'}`);
  }

  async stopServices(): Promise<void> {
    this.intentionalStop = true;
    this.edgeSync?.stop();
    this.edgeSync = null;
    this.worker?.stop();
    this.worker = null;
    await this.transports.releaseAll();
    await this.lanServer?.stop();
    this.lanServer = null;
    await this.mdns?.stop();
    this.mdns = null;
    if (this.ipWatchTimer) { clearInterval(this.ipWatchTimer); this.ipWatchTimer = null; }
    if (this.updateTimer) { clearInterval(this.updateTimer); this.updateTimer = null; }
    this.running = false;
    this.cloudStatus.reset();
    for (const tracker of this.printerTrackers.values()) tracker.reset();
    log('Agent services stopped from application window.');
  }

  private printerCards(): GuiStatus['printers'] {
    const statuses = this.transports.getStatuses();
    const health = this.connectorSlots();
    const printers = normalizePrinterSlots(this.config?.printers || []);
    return printers.map((printer) => {
      const slot = slotOfPrinter(printer)!;
      const st = statuses.find((x) => x.slot === slot);
      const h = health.find((x) => x.slot === slot);
      return {
        role: slot,
        title: SLOT_TITLES[slot],
        detail: SLOT_DETAILS[slot],
        transport: printer.transport,
        device: deviceLabel(printer),
        comPort: printer.comPort || '',
        enabled: printer.enabled !== false,
        connected: !!st?.connected,
        connectionState: this.printerState(
          slot, !!st?.connected,
          printer.enabled === false ? 'SLOT_OFF' : (st?.disconnectReason ?? null),
          printer.enabled !== false,
        ).state,
        lastConnectedAt: st?.lastConnectedAt ?? null,
        disconnectReason: printer.enabled === false ? 'SLOT_OFF' : (st?.disconnectReason ?? (this.config ? null : 'NOT_ENROLLED')),
        reconnectAttempts: st?.reconnectAttempts ?? 0,
        connectorState: h?.state || 'NOT_CONNECTED',
        guidance: h?.guidance || '',
        guidanceAction: h?.action || null,
        testPassed: !!h?.testPassed,
      };
    });
  }

  private autoStartCache: { at: number; value: boolean | null } | null = null;
  private autoStartState(): boolean | null {
    if (process.platform !== 'win32') return null;
    if (this.autoStartCache && Date.now() - this.autoStartCache.at < 60000) return this.autoStartCache.value;
    const stale = this.autoStartCache?.value ?? null;
    this.autoStartCache = { at: Date.now(), value: stale };
    execFile('schtasks.exe', ['/Query', '/TN', 'ZillBill Print Agent', '/FO', 'LIST'],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 },
      (err, stdout) => { this.autoStartCache = { at: Date.now(), value: err ? false : !/Disabled/i.test(String(stdout||'')) }; });
    return stale;
  }

  async status(): Promise<GuiStatus> {
    // No heartbeat from status(): the worker loop owns it (5s period).
    // Status-triggered beats blocked the GUI up to 4s and masked a
    // dead worker loop behind a fresh-looking Connected badge.
    // Edge QR/link/passcode derive from the LAN secret; unprotect it
    // once so the window never shows an empty or wrong passcode.
    if (this.config && !cachedSecret(this.config.lanSharedSecretProtected)) {
      await unprotectSecretAsync(this.config.lanSharedSecretProtected).catch(() => '');
    }
    const slots = normalizePrinterSlots(this.config?.printers || []);
    const printerCards = this.printerCards();
    // Separate states: cloud, Edge Hub local, printers and sync are
    // derived independently and reported side by side.
    const summary = deriveStatusSummary({
      enrolled: !!this.config,
      running: this.running,
      cloud: this.cloudStatus.snapshot().state,
      edge: deriveEdgeLocalState({ enrolled: !!this.config, available: !!this.edgeHub && !!this.lanServer?.isListening() }),
      pendingSync: this.edgeHub?.stats().pendingSync || 0,
      printerStates: printerCards.map(
        (card) => (card.connectionState || 'NOT_CONNECTED') as
          'CONNECTED' | 'RECONNECTING' | 'NOT_CONNECTED' | 'OFF'),
    });
    return {
      version: AGENT_VERSION,
      publisher: AGENT_PUBLISHER,
      running: this.running,
      cloudConnected: this.cloudConnectedNow(),
      heartbeatAgeSec: this.heartbeatAgeSec(),
      states: summary.states,
      summary,
      enrolled: !!this.config,
      stationName: this.config?.stationName || '',
      cloudBaseUrl: this.config?.cloudBaseUrl || '',
      lanEndpointUrl: this.lanEndpointUrl,
      autoStart: this.autoStartState(),
      printers: printerCards,
      setup: this.config ? setupGate(this.connectorSlots()) : { complete: false, message: 'Enroll this computer first, then set printers and run a test print on each slot.', slots: [] },
      bluetoothSetup: (() => {
        const plan = planBluetoothSetup(slots, this.lastDiscovery, Object.fromEntries(
          this.transports.getStatuses().map((x) => [x.slot, x.connected])));
        return { needed: !!this.config && plan.needed, devices: plan.devices, message: plan.message };
      })(),
      settings: {
        printerFallbackEnabled: this.config?.printerFallbackEnabled !== false,
        lanHost: this.config?.lanBindHost || detectLanIpv4(),
        detectedLanHost: detectLanIpv4(),
        slots: slots.map((printer) => ({
          slot: slotOfPrinter(printer)!,
          title: SLOT_TITLES[slotOfPrinter(printer)!],
          enabled: printer.enabled !== false,
          transport: printer.transport,
          deviceName: printer.deviceName || printer.bluetoothName || '',
          bluetoothAddress: normalizeBluetoothAddress(printer.bluetoothAddress),
          comPort: printer.comPort || '',
          lanHost: printer.lanHost || '',
          lanPort: printer.lanPort || 9100,
          kitchenName: printer.kitchenName || '',
        })),
      },
      edge: this.edgeHub && this.lanServer?.isListening()
        ? {
            available: true,
            ...(() => { const st = this.edgeHub!.stats(); return {
              localOrders: st.localOrders, openOrders: st.openOrders,
              pendingSync: st.pendingSync, queuedPrintJobs: st.queuedPrintJobs,
              lastSyncAt: st.lastSyncAt,
            }; })(),
            lanAddress: this.lanEndpointUrl ? `${this.lanEndpointUrl}/edge` : '',
            localName: this.localName(),
            localNameUrl: this.config ? `http://${this.localName()}:${this.config.lanPort || 18181}/app?t=${(cachedSecret(this.config.lanSharedSecretProtected) ? deriveEdgeDeviceToken(cachedSecret(this.config.lanSharedSecretProtected)) : '')}` : '',
            httpsUrl: this.lanServer?.httpsActive() && this.config ? `https://${this.localName()}:18443/app?t=${(cachedSecret(this.config.lanSharedSecretProtected) ? deriveEdgeDeviceToken(cachedSecret(this.config.lanSharedSecretProtected)) : '')}` : '',
            dhcp: this.dhcpCheck(),
            deviceToken: this.config
              ? (cachedSecret(this.config.lanSharedSecretProtected) ? deriveEdgeDeviceToken(cachedSecret(this.config.lanSharedSecretProtected)) : '')
              : '',
            ...(await (async () => {
              const localAppUrl = this.config && this.lanEndpointUrl
                ? `${this.lanEndpointUrl}/app?t=${(cachedSecret(this.config.lanSharedSecretProtected) ? deriveEdgeDeviceToken(cachedSecret(this.config.lanSharedSecretProtected)) : '')}`
                : '';
              return { localAppUrl, localAppQrSvg: localAppUrl ? await qrSvgFor(localAppUrl) : '' };
            })()),
            error: null,
          }
        : {
            available: false, localOrders: 0, openOrders: 0, pendingSync: 0,
            queuedPrintJobs: 0, lastSyncAt: null, lanAddress: '', deviceToken: '', localAppUrl: '', localAppQrSvg: '',
            localName: this.localName(), localNameUrl: '', httpsUrl: '', dhcp: this.config ? this.dhcpCheck() : null,
            error: this.edgeError || (this.edgeHub ? 'Edge Hub local server is not listening. Restart the agent; if it stays down, send the install log for support.' : null),
          },
      jobs: (this.queue?.listJobs() || []).slice(-20).reverse().map((j) => ({
        id: j.id, documentType: j.documentType, origin: j.origin, state: j.state,
        attempts: j.attempts, createdAt: j.createdAt, updatedAt: j.updatedAt, lastError: j.lastError,
        preferredSlot: j.preferredSlot, printedSlot: j.printedSlot,
        printedPrinter: j.printedPrinter, fallbackUsed: j.fallbackUsed === true,
      })),
      update: this.updateStatus(),
      backups: this.listBackups().slice(0, 7),
      logs: logLines.slice(-80),
    };
  }

  async reconnect(target: string): Promise<{ ok: boolean; message: string }> {
    if (!this.config) return { ok: false, message: 'Enroll this computer first.' };
    const slot = (target === 'KOT' ? 'KOT1' : target) as AgentPrinterSlot;
    const printer = normalizePrinterSlots(this.config.printers).find((p) => slotOfPrinter(p) === slot);
    if (!printer || printer.enabled === false) {
      return { ok: false, message: SLOT_TITLES[slot] ? `${SLOT_TITLES[slot]} is not set. Set it in Printer Settings and save.` : 'That printer is not available. Refresh the window and try again.' };
    }
    if (!this.running) await this.startServices();
    const statuses = await this.transports.probeAll();
    const st = statuses.find((x) => x.slot === slot);
    if (this.worker) { const hb = await this.worker.sendHeartbeat(); this.noteHeartbeat(hb.ok); }
    log(`Reconnect requested for ${slot} (${deviceLabel(printer)}): ${st?.connected ? 'connected' : 'not connected'}.`);
    return {
      ok: !!st?.connected,
      message: st?.connected
        ? `${SLOT_TITLES[slot]} (${deviceLabel(printer)}) is connected.`
        : `${SLOT_TITLES[slot]} (${deviceLabel(printer)}) is not connected — ${humanDisconnectReason(st?.disconnectReason)}. Check power and range, disconnect the printer from any laptop, phone or browser that may be holding it, and restart the printer. It will keep retrying automatically.`,
    };
  }

  async testPrint(target: string): Promise<{ ok: boolean; message: string }> {
    if (!this.config) return { ok: false, message: 'Enroll this computer first.' };
    const slot = (target === 'KOT' ? 'KOT1' : target) as AgentPrinterSlot;
    if (!SLOT_TITLES[slot]) return { ok: false, message: 'That printer is not available. Refresh the window and try again.' };
    const assigned = normalizePrinterSlots(this.config.printers).find((p) => slotOfPrinter(p) === slot)!;
    if (!this.running) await this.startServices();
    await this.transports.probeAll();
    const docType = slot === 'BILL' ? 'DOCUMENT' as const : 'KOT' as const;
    const fallbackOn = this.transports.isFallbackEnabled();
    try {
      const result = await this.transports.printWithFallback(
        docType,
        (candidate) => Buffer.from([
          '\x1b@', '\x1ba\x01', '\x1bE\x01', 'ZillBill Print Agent\n', '\x1bE\x00',
          `TEST PRINT - ${SLOT_TITLES[slot].toUpperCase()}\n`,
          candidate.isFallback
            ? `FALLBACK: ${SLOT_TITLES[slot]} unavailable, printed on\n${describePrinter(candidate.printer)}\n`
            : `${describePrinter(candidate.printer)}\n`,
          `${this.config!.stationName}\n${new Date().toLocaleString()}\n`,
          candidate.isFallback ? 'Printer Fallback OK\n' : 'Owner printer assignment OK\n',
          '\n\n\n', '\x1dV\x00',
        ].join(''), 'utf8'),
        {
          preferredSlot: slot,
          kitchenId: assigned.kitchenId,
          kitchenName: assigned.kitchenName,
          onAttempt: (attempt) => {
            if (attempt.outcome !== 'PRINTED') {
              log(`Test print for ${SLOT_TITLES[slot]}: ${attempt.printerLabel} did not print (${attempt.outcome}: ${attempt.error || 'no detail'}).`);
            }
          },
        }
      );
      if (!result.fallbackUsed) {
        // Test-print gate: a pass counts only on the slot's own printer;
        // a fallback pass does not count.
        this.config!.testPrintPassed = {
          ...(this.config!.testPrintPassed || {}),
          [slot]: { identity: printerIdentity(assigned), at: new Date().toISOString() },
        };
        this.persistConfig();
      }
      const gate = setupGate(this.connectorSlots());
      const message = (result.fallbackUsed
        ? `Test print FALLBACK: ${SLOT_TITLES[slot]} (${deviceLabel(assigned)}) is unavailable, so it printed on ${result.printerLabel}. This does not pass the ${SLOT_TITLES[slot]} test-print gate.`
        : `Test print sent to ${result.printerLabel} (owner slot, no fallback). Test-print gate passed for ${SLOT_TITLES[slot]}.`)
        + ` ${gate.message}`;
      log(message);
      return { ok: true, message };
    } catch (err) {
      const writeErr = err instanceof PrintWriteError ? err : null;
      if (writeErr?.outcome === 'UNKNOWN') {
        const message =
          `Test print on ${SLOT_TITLES[slot]} may have partially printed (${writeErr.message}). ` +
          `It was NOT resent to another printer. Check the paper first.`;
        log(message);
        return { ok: false, message };
      }
      const message = fallbackOn
        ? `Test print not sent: no printer is available. ${SLOT_TITLES[slot]} (${deviceLabel(assigned)}) and every fallback printer are off/not connected.`
        : `Test print not sent: ${SLOT_TITLES[slot]} (${deviceLabel(assigned)}) is not connected and Printer Fallback is OFF, so it was not sent to any other printer.`;
      log(message);
      return { ok: false, message };
    }
  }

  async enroll(input: Record<string, string>): Promise<{ ok: boolean; message: string }> {
    if (this.enrolling) {
      return { ok: false, message: 'Enrollment is already in progress. Please wait for it to finish before pressing Enroll again.' };
    }
    this.enrolling = true;
    const hadPrevious = !!this.config;
    const wasRunning = this.running;
    try {
      // Enroll FIRST, while the previous enrollment keeps printing.
      // Stopping services first meant a failed code (expired/used)
      // left the old, working app stopped until someone pressed Start.
      const nextConfig = await enrollWithValues({
        url: input.url, code: input.code, usbCom: input.usbCom,
        kotCom: input.kotCom, kot2Com: input.kot2Com, slots: input.slots,
        lanHost: input.lanHost,
      });
      await this.stopServices();
      this.config = nextConfig;
      try {
        await this.startServices();
      } catch {
        return { ok: false, message: `Enrolled: station "${this.config.stationName}", but printing services could not start yet. The app will keep retrying by itself. Check the printer slots in Printer Settings, then press Start Agent.` };
      }
      return { ok: true, message: `Enrolled: station "${this.config.stationName}". Agent is running. ${setupGate(this.connectorSlots()).message}` };
    } catch (err) {
      // Previous enrollment is untouched: make sure it is still running.
      if (hadPrevious && wasRunning && !this.running) {
        await this.startServices().catch(() => undefined);
      }
      const base = (err as Error).message || 'Enrollment did not complete.';
      return { ok: false, message: hadPrevious ? base + ' Your previous enrollment is unchanged and printing has not stopped.' : base };
    } finally {
      this.enrolling = false;
    }
  }

  async saveSettings(input: Record<string, string>): Promise<{ ok: boolean; message: string }> {
    if (!this.config) return { ok: false, message: 'Enroll this computer first, then save settings.' };
    let lanHost = (input.lanHost || '').trim();
    if (!lanHost) lanHost = detectLanIpv4() || '127.0.0.1';
    if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(lanHost)) return { ok: false, message: 'LAN IP is not valid: "' + lanHost + '". Example: 192.168.1.33 — or leave it empty.' };
    let parsed: Array<Record<string, unknown>>;
    try {
      parsed = JSON.parse(input.slots || '[]') as Array<Record<string, unknown>>;
    } catch {
      return { ok: false, message: 'Printer settings could not be read. Refresh the window and save again.' };
    }
    const transports: AgentTransportType[] = ['USB', 'COM', 'BLUETOOTH', 'LAN_9100'];
    const discovery = await discoverPrinters();
    const printers: AgentPrinterDescriptor[] = [];
    for (const slot of ['BILL', 'KOT1', 'KOT2'] as AgentPrinterSlot[]) {
      const row = parsed.find((r) => String(r.slot) === slot) || {};
      const transportRaw = String(row.transport || (slot === 'BILL' ? 'USB' : 'BLUETOOTH')).toUpperCase();
      let transport = (transportRaw === 'USB' ? 'COM' : transportRaw) as AgentTransportType;
      if (!transports.includes(transport)) {
        return { ok: false, message: `${SLOT_TITLES[slot]}: choose USB, Bluetooth or LAN.` };
      }
      let deviceName = String(row.deviceName || '').trim();
      let bluetoothAddress = normalizeBluetoothAddress(String(row.bluetoothAddress || ''));
      let comPort = String(row.comPort || '').trim().toUpperCase();
      const enabled = row.enabled === true || row.enabled === 'true';
      // Preserve the owner assignment: a form whose transport fell
      // back to USB while the slot still carries its Bluetooth
      // name/MAC must not wipe the Bluetooth identity on save. An
      // explicit USB device selection clears the name in the window,
      // so a surviving name/MAC means Bluetooth. (v1.5.0 field
      // screenshot: every slot flipped to "USB printer".)
      if (transport === 'COM' && (bluetoothAddress
        || (deviceName && resolveBluetoothDevice(discovery, { deviceName, comPort })))) {
        transport = 'BLUETOOTH';
      }
      if (transport === 'BLUETOOTH') {
        // The MAC address is the slot identity; the name is display
        // only and the COM port is resolved from the address. A legacy
        // name-only selection migrates to the address on save.
        const device = resolveBluetoothDevice(discovery, { bluetoothAddress, deviceName, comPort });
        if (device) {
          bluetoothAddress = normalizeBluetoothAddress(device.mac) || bluetoothAddress;
          deviceName = device.name;
          comPort = device.comPort;
        } else if (!deviceName && comPort) {
          deviceName = discovery.comPorts.find((d) => d.port === comPort)?.bluetoothName || '';
          bluetoothAddress = normalizeBluetoothAddress(
            discovery.comPorts.find((d) => d.port === comPort)?.mac) || bluetoothAddress;
        }
        if ((deviceName || bluetoothAddress) && !comPort && enabled) {
          return { ok: false, message: `${SLOT_TITLES[slot]}: Bluetooth printer "${deviceName || 'selected printer'}" is paired, but Windows gave it no serial port. Remove it in Windows Bluetooth settings, pair it again, then press Refresh Devices and select it again.` };
        }
      } else {
        bluetoothAddress = '';
      }
      const printer: AgentPrinterDescriptor = {
        stableHardwareId: `slot-${slot.toLowerCase()}`,
        displayName: SLOT_TITLES[slot],
        transport,
        purpose: purposeForSlot(slot),
        slot,
        enabled,
        deviceName,
        bluetoothName: transport === 'BLUETOOTH' ? deviceName : '',
        bluetoothAddress: transport === 'BLUETOOTH' ? bluetoothAddress : '',
        comPort,
        lanHost: String(row.lanHost || '').trim(),
        lanPort: Number(row.lanPort || 9100),
        kitchenName: slot === 'BILL' ? '' : String(row.kitchenName || '').trim(),
        kitchenId: slot === 'BILL' ? '' : String(row.kitchenId || '').trim(),
      };
      const check = validateAgentPrinterBinding(printer);
      if (!check.ok) return { ok: false, message: `${SLOT_TITLES[slot]}: ${check.message}` };
      printers.push(printer);
    }
    if (!printers.some((p) => p.enabled !== false)) {
      return { ok: false, message: 'Turn on at least one printer slot.' };
    }
    const warnings = duplicateDeviceWarnings(printers);
    const printerFallbackEnabled = input.printerFallbackEnabled === undefined || input.printerFallbackEnabled === ''
      ? this.config.printerFallbackEnabled !== false
      : input.printerFallbackEnabled === 'true';
    await this.stopServices();
    this.config.printers = printers;
    this.config.lanBindHost = lanHost;
    this.config.printerFallbackEnabled = printerFallbackEnabled;
    this.persistConfig();
    await this.startServices();
    log(`Printer assignment saved by owner: ${printers.map((p) => `${slotOfPrinter(p)}=${deviceLabel(p)}`).join(', ')}. Printer Fallback ${printerFallbackEnabled ? 'ON' : 'OFF'}. LAN ${lanHost}.`);
    return {
      ok: true,
      message: `Printer settings saved. The printers you set will run after refresh and restart. Printer Fallback is ${printerFallbackEnabled ? 'ON: if a slot printer is off, prints go to another available printer (marked FALLBACK)' : 'OFF: every job waits for its own slot printer'}.`
        + (warnings.length ? ' ' + warnings.join(' ') : '')
        + ' ' + setupGate(this.connectorSlots()).message,
    };
  }

  async agentAction(action: string): Promise<{ ok: boolean; message: string }> {
    try {
      if (action === 'local-shortcut') {
        // Desktop shortcut to the local app on THIS cashier PC
        // (loopback link; token auto-injected for the local user).
        const port = this.config?.lanPort || 18181;
        const url = `http://127.0.0.1:${port}/app`;
        const desktop = process.platform === 'win32'
          ? path.join(process.env.USERPROFILE || '', 'Desktop')
          : path.join(process.env.HOME || '', 'Desktop');
        fs.mkdirSync(desktop, { recursive: true });
        fs.writeFileSync(
          path.join(desktop, 'ZillBill Local POS.url'),
          `[InternetShortcut]\r\nURL=${url}\r\n`,
          'utf8'
        );
        return { ok: true, message: `Desktop shortcut "ZillBill Local POS" created (${url}). Double-click it to open the local app; waiter mobiles scan the QR code above.` };
      }
      if (action === 'setup-bluetooth-printers') {
        if (!this.config) return { ok: false, message: 'Enroll this computer first, then set up printers.' };
        const discovery = await discoverPrinters(true);
        this.lastDiscovery = discovery;
        const plan = planBluetoothSetup(normalizePrinterSlots(this.config.printers), discovery, {});
        if (!plan.devices.length) {
          return { ok: false, message: 'No paired Bluetooth printer was found on this computer. Pair the printer in Windows Bluetooth settings, make sure it shows Connected, then press Refresh Devices and try again.' };
        }
        const saved = await this.saveSettings({
          slots: JSON.stringify(plan.slots),
          lanHost: this.config.lanBindHost || '',
          printerFallbackEnabled: String(this.config.printerFallbackEnabled !== false),
        });
        if (!saved.ok) return saved;
        const names = plan.slots.filter((x) => x.enabled).map((x) => `${SLOT_TITLES[x.slot]}: ${x.deviceName}`).join(', ');
        log(`One-click Bluetooth setup applied: ${names}. Old slot connection cleared.`);
        return { ok: true, message: `Bluetooth printers set up — ${names}. The old saved connection has been cleared. Now run a test print on Bill and Kitchen 1.` };
      }
      if (action === 'check-update') {
        const info = await this.refreshUpdateInfo();
        return {
          ok: true,
          message: info.updateAvailable
            ? `Update available: v${info.latestVersion} (you are on v${AGENT_VERSION}). Press "Download Update".`
            : `You are on the latest version (v${AGENT_VERSION}).`,
        };
      }
      if (action === 'download-update') {
        if (!this.config) return { ok: false, message: 'Enroll this computer first.' };
        const info = this.updateInfo?.updateAvailable ? this.updateInfo : await this.refreshUpdateInfo();
        if (!info.updateAvailable) return { ok: true, message: `You are on the latest version (v${AGENT_VERSION}).` };
        const agentToken = await unprotectSecretAsync(this.config.agentTokenProtected);
        const staged: StagedUpdate = await downloadAndStageUpdate({
          cloudBaseUrl: this.config.cloudBaseUrl, tenantId: this.config.tenantId, agentToken, info, updatesDir: this.updatesDir(),
        });
        log(`Update v${staged.version} downloaded and verified (SHA-256 OK), staged for install.`);
        return { ok: true, message: `Update v${staged.version} downloaded and verified. Press "Install Staged Update" when the counter is free — the app will restart itself.` };
      }
      if (action === 'install-update' || action === 'rollback-update') {
        const target = action === 'install-update'
          ? readStagedUpdate(this.updatesDir(), AGENT_VERSION)
          : readPreviousInstaller(this.updatesDir());
        if (!target) {
          return { ok: false, message: action === 'install-update'
            ? 'No staged update. Press "Check for Update" first.'
            : 'No previous version is saved for rollback yet.' };
        }
        if (action === 'install-update') {
          // Rollback target = retained installer of the RUNNING version.
          // Previously the staged (new) zip was recorded as "previous",
          // so rollback reinstalled the same new version. If the running
          // version's zip was never retained, offer no rollback at all.
          const currentZip = findInstallerZip(this.updatesDir(), AGENT_VERSION);
          if (currentZip) rememberCurrentInstaller(this.updatesDir(), AGENT_VERSION, currentZip);
          else {
            try { fs.unlinkSync(path.join(this.updatesDir(), 'previous.json')); } catch { /* none */ }
          }
        }
        // Rollback package for a failed update = the retained installer
        // of the running version recorded just above. A rollback action
        // itself gets no second-level rollback: if it fails, the updater
        // relaunches the existing agent instead of reinstalling the
        // staged newer version the operator just backed away from.
        const rollback = action === 'install-update'
          ? readPreviousInstaller(this.updatesDir()) : null;
        const workDir = path.join(this.updatesDir(), 'apply');
        fs.mkdirSync(workDir, { recursive: true });
        const scriptPath = path.join(workDir, 'apply-update.ps1');
        fs.writeFileSync(scriptPath, updaterScript({
          zipPath: target.zipPath,
          workDir,
          waitForPid: process.pid,
          // Re-verify the exact package hash at apply time and refuse a
          // package whose exe version is not the version being applied.
          expectedSha256: target.sha256 || null,
          expectedVersion: target.version,
          rollbackZipPath: rollback?.zipPath || null,
          rollbackSha256: rollback?.sha256 || null,
          // Relaunch fallback needs the real installed exe; under
          // `node dist/index.js` execPath is node itself, so only pass
          // it when this process IS the packaged agent.
          agentExePath: /^zillbill-print-agent(\.exe)?$/i.test(path.basename(process.execPath))
            ? process.execPath : null,
          // Releases are not code-signed yet, so unsigned stays a logged
          // warning. Once signed releases ship, the installer sets
          // ZILLBILL_REQUIRE_SIGNED_INSTALLER=1 and an unsigned update
          // is refused outright.
          requireSignedInstaller: process.env.ZILLBILL_REQUIRE_SIGNED_INSTALLER === '1',
        }), 'utf8');
        log(`Applying ${action === 'install-update' ? 'update' : 'rollback'} v${target.version}; agent will exit and the installer will run silently.`);
        spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
          { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        setTimeout(() => process.exit(0), 1500).unref?.();
        return { ok: true, message: `Installing v${target.version}. The app will close and reopen by itself. Enrollment and printer settings are preserved.` };
      }
      if (action === 'backup-now') return this.backupNow();
      if (action.startsWith('restore-backup:')) {
        const name = path.basename(action.slice('restore-backup:'.length));
        const source = path.join(this.dataDir, 'edge-backups', name);
        if (!name.startsWith('edge-hub-') || !name.endsWith('.db') || !fs.existsSync(source)) {
          return { ok: false, message: 'That backup was not found.' };
        }
        // Safety copy of the live database first, then restore, then
        // restart services so the hub reopens the restored file.
        const safety = this.backupNow();
        await this.stopServices();
        this.edgeHub?.close();
        this.edgeHub = null;
        fs.copyFileSync(source, path.join(this.dataDir, 'edge-hub.db'));
        for (const suffix of ['-wal', '-shm']) {
          try { fs.unlinkSync(path.join(this.dataDir, `edge-hub.db${suffix}`)); } catch { /* none */ }
        }
        await this.startServices();
        log('Edge Hub database restored from a backup.');
        return { ok: true, message: `Backup restored. ${safety.ok ? 'A safety backup of the previous database was saved first.' : ''} Check Held/Open orders now.` };
      }
      if (action === 'stop') { await this.stopServices(); return { ok: true, message: 'Printing services stopped. The app window and tray stay open. Press Start Agent to resume printing.' }; }
      if (action === 'restart') { await this.stopServices(); await this.startServices(); return { ok: this.running, message: this.running ? 'Agent restarted.' : 'Agent restarted but is not enrolled yet.' }; }
      if (action === 'start') {
        await this.startServices();
        return { ok: this.running, message: this.running ? 'Agent is running.' : 'Enroll this computer first.' };
      }
      return { ok: false, message: 'That action is not available in this version. Refresh the window and try again.' };
    } catch (err) {
      const m = (err as Error).message || '';
      const plain = /^[A-Z][^_]*[.!]$/.test(m) && !/ECONN|EACCES|EPERM|ENOENT|\\/.test(m);
      return { ok: false, message: plain ? m : 'That did not work. Check the status above and try again. If it keeps happening, restart the agent from Agent Control.' };
    }
  }

  async setAutoStart(enabled: boolean): Promise<{ ok: boolean; message: string }> {
    if (process.platform !== 'win32') return { ok: false, message: 'Auto-start is managed by the Windows installer.' };
    const run = (args: string[]) => new Promise<void>((resolve, reject) => {
      execFile('schtasks.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 10000 },
        (err) => err ? reject(err) : resolve());
    });
    try {
      try {
        await run(['/Change', '/TN', 'ZillBill Print Agent', enabled ? '/ENABLE' : '/DISABLE']);
      } catch {
        if (!enabled) throw new Error('missing');
        // Task was removed (for example by old-version cleanup): create
        // it again so the toggle in the window reports the actual state.
        await run(['/Create', '/TN', 'ZillBill Print Agent', '/SC', 'ONLOGON', '/RL', 'LIMITED',
          '/TR', `"${process.execPath}" --service`, '/F']);
      }
      this.autoStartCache = null;
      log(`Auto-start ${enabled ? 'enabled' : 'disabled'} from application window.`);
      return { ok: true, message: enabled ? 'Auto-start is on. The agent will start when this computer signs in.' : 'Auto-start is off. The agent will not start by itself at sign-in.' };
    } catch {
      return { ok: false, message: 'Auto-start could not be changed. Run the installer again, or ask support to check Windows Task Scheduler.' };
    }
  }

  async deviceCheck(): Promise<DeviceCheckReport> {
    const slots = normalizePrinterSlots(this.config?.printers || []);
    const bluetoothSlots = slots.filter((x) => x.transport === 'BLUETOOTH');
    const report = await runDeviceCheck({
      configuredBluetoothNames: bluetoothSlots.map((x) => x.bluetoothName || x.deviceName || '').filter(Boolean),
      // Slot identity is the Bluetooth MAC address: two paired printers
      // can share one display name, so the check must match by address
      // (name-only legacy slots still ride along for exact-name match).
      configuredBluetoothDevices: bluetoothSlots
        .map((x) => ({
          name: x.bluetoothName || x.deviceName || '',
          bluetoothAddress: normalizeBluetoothAddress(x.bluetoothAddress),
        }))
        .filter((x) => x.name || x.bluetoothAddress),
      lanIp: detectLanIpv4() || this.config?.lanBindHost || '',
      cloudBaseUrl: this.config?.cloudBaseUrl || '',
      cloudConnected: this.cloudConnectedNow(),
      enrolled: !!this.config,
    });
    log(`Device check ran: ${report.items.map((i) => `${i.key}=${i.ok === null ? '?' : i.ok ? 'ok' : 'issue'}`).join(', ')}.`);
    return report;
  }

  async deviceAction(action: DeviceAction): Promise<{ ok: boolean; message: string }> {
    const allowed: DeviceAction[] = ['bluetooth-settings', 'device-manager', 'windows-update', 'install-drivers'];
    if (!allowed.includes(action)) return { ok: false, message: 'Unknown device action.' };
    const result = await runDeviceAction(action);
    log(`Device action ${action}: ${result.ok ? 'started' : 'did not start'}.`);
    return result;
  }

  async listPorts(): Promise<string[]> {
    // Only actual system ports; no fabricated COM1..COM16 list.
    const discovery = await discoverPrinters();
    return discovery.comPorts.map((d) => d.port);
  }

  async listDevices(force = false): Promise<PrinterDiscovery> {
    const discovery = await discoverPrinters(force);
    this.lastDiscovery = discovery;
    if (force) void this.remapBluetoothByName();
    return discovery;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--version') || args.includes('-v')) {
    console.log(`ZillBill Print Agent v${AGENT_VERSION} (${AGENT_PUBLISHER})`);
    return;
  }
  if (args.includes('--help') || args.includes('-h')) {
    console.log('ZillBill Print Agent - desktop application. Double-click to open the application window.');
    console.log('Options: --service (background, no window), enroll --url <tenant> --code <ZB-...> --usb-com COM3 --kot-com COM5 --kot2-com COM6 --lan-host <ip>');
    return;
  }
  const dataDir = getAgentDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  const token = guiToken(dataDir);
  const guiPort = Number(process.env.ZILLBILL_GUI_PORT || 18182);
  const guiUrl = `http://127.0.0.1:${guiPort}/?t=${token}`;
  const serviceMode = args.includes('--service') || args.includes('--no-open');

  let releaseLock: () => void;
  try {
    releaseLock = acquireSingleInstanceLock(dataDir);
  } catch {
    // Already running: this double-click just opens the application window.
    if (!serviceMode) openAppWindow(guiUrl);
    return;
  }

  // Always connected: no unexpected error may stop the process. Log
  // it, restart the services, and let the watchdog act as a backstop.
  process.on('unhandledRejection', (err) => log(`Recovered from error: ${(err as Error)?.message || err}`));
  process.on('uncaughtException', (err) => log(`Recovered from error: ${err?.message || err}`));
  // Tray Quit flag: clear it when the agent starts again so the
  // watchdog resumes protection. Only the lock owner clears it — a
  // second double-click must not cancel a quit already in progress.
  const quitFlagPath = path.join(dataDir, 'agent-quit.txt');
  try { fs.unlinkSync(quitFlagPath); } catch { /* no flag */ }
  const runtime = new AgentRuntime(dataDir);
  runtime.loadConfig();
  const gui = new GuiServer(runtime, token, guiPort);
  // Tray Quit writes agent-quit.txt, stops services through the API,
  // then closes the process. A service process has no window to close,
  // so without this poll Quit only worked by force-killing the agent.
  // Poll the flag and shut down cleanly (services, GUI, lock) instead;
  // the flag itself stays on disk so the watchdog does not restart the
  // agent — the next manual start clears it above.
  let shuttingDown = false;
  const quitPoll = setInterval(() => {
    if (!fs.existsSync(quitFlagPath)) return;
    log('Quit requested from the system tray; shutting down.');
    void shutdown();
  }, 1000);
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(quitPoll);
    await runtime.stopServices().catch(() => undefined);
    await gui.stop().catch(() => undefined);
    releaseLock();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  let url = guiUrl;
  try {
    url = await gui.start();
    log(`Application window ready on this computer (127.0.0.1:${guiPort}).`);
  } catch (err) {
    // Even if the GUI port is busy, Edge Hub and print services must start.
    log(`Application window port unavailable (${(err as Error).message}); services are still starting.`);
  }
  runtime.startSupervisor();
  try {
    await runtime.startServices();
  } catch (err) {
    log(`Agent services could not start: ${(err as Error).message}. Fix settings in the application window.`);
  }
  if (process.platform === 'win32') {
    const trayScript = path.join(path.dirname(process.execPath), 'Tray-ZillBill-Print-Agent.ps1');
    if (fs.existsSync(trayScript)) {
      try {
        const tray = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', trayScript], { detached: true, stdio: 'ignore', windowsHide: true });
        tray.on('error', () => undefined);
        tray.unref();
      } catch { /* tray is optional; application window still works */ }
    }
  }
  if (!serviceMode) openAppWindow(url);
}

const entryName = (process.argv[1] || '').replace(/\\/g, '/').split('/').pop() || '';
if (
  process.argv.includes(COM_WORKER_FLAG) ||
  import.meta.url === `file://${process.argv[1]}` ||
  entryName === 'index.js' ||
  entryName === 'bundle.cjs' ||
  entryName.toLowerCase().startsWith('zillbill-print-agent')
) {
  if (process.argv.includes(COM_WORKER_FLAG)) {
    // COM worker child process (one per printer port): holds the
    // persistent native handle so the parent can terminate a blocked
    // open/write. It must never take the single-instance lock, open
    // the application window, or start any service.
    runComWorker();
  } else if (process.argv[2] === 'enroll') {
    void enroll(process.argv.slice(3));
  } else {
    void main();
  }
}
