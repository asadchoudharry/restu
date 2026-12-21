/**
 * ZillBill Print Agent — Device Check
 * Publisher: Rektrs (Private) Limited
 *
 * One "Check Devices" button gives the full report: Bluetooth adapter
 * and paired printer, USB printer, printer ports, missing drivers,
 * local network address, internet and server connection — each in its
 * true colour (green OK, amber could not check, red problem with the
 * reason in professional English). Drivers are only ever installed
 * the standard Windows way (device scan + Windows Update); a driver
 * Windows does not have must come from the manufacturer website.
 */

import { execFile, spawn } from 'node:child_process';

export interface DeviceCheckItem {
  key: string;
  title: string;
  ok: boolean | null; // null = this check cannot run on this computer
  detail: string;
}

export interface DeviceCheckReport {
  checkedAt: string;
  platform: string;
  items: DeviceCheckItem[];
  bluetoothDevices: string[];
  comPorts: string[];
  usbPrinters: string[];
  problemDevices: Array<{ name: string; problem: string; driverMissing: boolean }>;
  pairSteps: string[];
  driverNote: string;
}

export interface ConfiguredBluetoothDevice {
  /** Display label only; two paired printers may share it. */
  name?: string;
  /** Primary identity: paired-device MAC (12 hex digits, any separator). */
  bluetoothAddress?: string;
}

export interface DeviceCheckContext {
  /**
   * Legacy name-only slot config. A name matches only when exactly one
   * paired device carries it (exact, never substring); two same-name
   * printers make a name-only slot ambiguous, not "paired".
   */
  configuredBluetoothNames: string[];
  /** MAC-identified slot config; takes precedence over names. */
  configuredBluetoothDevices?: ConfiguredBluetoothDevice[];
  lanIp: string;
  cloudBaseUrl: string;
  cloudConnected: boolean | null;
  enrolled: boolean;
}

/** Normalise a Bluetooth MAC to 12 uppercase hex digits ('' if invalid). */
export function normalizeBluetoothMac(raw: string | undefined | null): string {
  const hex = String(raw || '').toUpperCase().replace(/[^0-9A-F]/g, '');
  return /^[0-9A-F]{12}$/.test(hex) && hex !== '000000000000' ? hex : '';
}

/** MAC identity from a Windows PnP instance id (BTHENUM\DEV_<MAC>\...). */
export function bluetoothMacOfInstanceId(instanceId: string | undefined | null): string {
  const id = String(instanceId || '').toUpperCase();
  const m = id.match(/DEV_([0-9A-F]{12})/) || id.match(/[_&]([0-9A-F]{12})(?:[_&\\]|$)/);
  return m ? normalizeBluetoothMac(m[1]) : '';
}

export interface PairedBluetoothDevice {
  name: string;
  mac: string;
  ready: boolean;
}

export interface ConfiguredBluetoothEvaluation {
  ok: boolean;
  /** Configured devices with no matching paired device. */
  missing: string[];
  /** Name-only configured devices matching more than one paired device. */
  ambiguous: string[];
}

/**
 * Is every configured Bluetooth printer actually paired? Identity is
 * the MAC address: a renamed printer still matches, and a different
 * printer that happens to share the name does not. Name-only legacy
 * config matches an exact unique name; substring matching (JP80M
 * "matching" JP80M_A6CF) is never accepted.
 */
export function evaluateConfiguredBluetooth(
  configured: ConfiguredBluetoothDevice[],
  paired: PairedBluetoothDevice[]
): ConfiguredBluetoothEvaluation {
  const missing: string[] = [];
  const ambiguous: string[] = [];
  for (const want of configured) {
    const mac = normalizeBluetoothMac(want.bluetoothAddress);
    const label = (want.name || '').trim() || (mac ? `Bluetooth printer …${mac.slice(-4)}` : 'Bluetooth printer');
    if (mac) {
      if (!paired.some((p) => p.mac === mac)) missing.push(label);
      continue;
    }
    const name = (want.name || '').trim().toUpperCase();
    if (!name) continue;
    const matches = paired.filter((p) => p.name.trim().toUpperCase() === name);
    if (matches.length === 0) missing.push(label);
    else if (matches.length > 1) ambiguous.push(label);
  }
  return { ok: missing.length === 0 && ambiguous.length === 0, missing, ambiguous };
}

interface PnpDevice {
  FriendlyName?: string;
  Status?: string;
  Class?: string;
  InstanceId?: string;
  Problem?: number;
  ConfigManagerErrorCode?: number;
}

function runPowerShellJson<T>(script: string, timeoutMs = 20000): Promise<T | null> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { encoding: 'utf8', timeout: timeoutMs, windowsHide: true },
      (err, stdout) => {
        if (err && !stdout) { resolve(null); return; }
        const text = String(stdout || '').trim();
        if (!text) { resolve(null); return; }
        try { resolve(JSON.parse(text) as T); } catch { resolve(null); }
      }
    );
  });
}

function asArray<T>(v: T | T[] | null): T[] {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

const PNP_FIELDS = 'FriendlyName,Status,Class,InstanceId,Problem,ConfigManagerErrorCode';

async function windowsDevices(): Promise<{
  ok: boolean;
  bluetooth: PnpDevice[]; ports: PnpDevice[]; printers: PnpDevice[];
  problem: PnpDevice[]; comPorts: string[]; bluetoothService: string;
}> {
  // ONE PowerShell call for everything. Six parallel PowerShell processes each
  // enumerating PnP devices made Check Devices take up to a minute on a slow
  // cashier PC, so the button appeared unresponsive.
  const script = [
    `$bt=@(Get-PnpDevice -Class Bluetooth -PresentOnly -ErrorAction SilentlyContinue | Select-Object ${PNP_FIELDS})`,
    `$ports=@(Get-PnpDevice -Class Ports -PresentOnly -ErrorAction SilentlyContinue | Select-Object ${PNP_FIELDS})`,
    `$all=@(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue)`,
    `$printers=@($all | Where-Object { $_.Class -eq 'Printer' -or $_.InstanceId -like 'USBPRINT*' } | Select-Object ${PNP_FIELDS})`,
    `$problem=@($all | Where-Object { $_.Status -ne 'OK' -or ($_.Problem -and $_.Problem -ne 0) } | Select-Object ${PNP_FIELDS})`,
    `$com=@([System.IO.Ports.SerialPort]::GetPortNames())`,
    `$svc=''; try { $svc=[string](Get-Service bthserv -ErrorAction Stop).Status } catch {}`,
    `[pscustomobject]@{bluetooth=$bt;ports=$ports;printers=$printers;problem=$problem;comPorts=$com;bluetoothService=$svc} | ConvertTo-Json -Compress -Depth 4`,
  ].join('; ');
  const d = await runPowerShellJson<{
    bluetooth?: PnpDevice | PnpDevice[]; ports?: PnpDevice | PnpDevice[];
    printers?: PnpDevice | PnpDevice[]; problem?: PnpDevice | PnpDevice[];
    comPorts?: string | string[]; bluetoothService?: string;
  }>(script, 45000);
  return {
    ok: d !== null,
    bluetooth: asArray(d?.bluetooth ?? null), ports: asArray(d?.ports ?? null),
    printers: asArray(d?.printers ?? null), problem: asArray(d?.problem ?? null),
    comPorts: asArray(d?.comPorts ?? null).map((p) => String(p).toUpperCase()).filter((p) => /^COM[0-9]+$/.test(p)),
    bluetoothService: String(d?.bluetoothService || ''),
  };
}

async function checkInternetAndServer(ctx: DeviceCheckContext): Promise<{ internet: DeviceCheckItem; server: DeviceCheckItem }> {
  let internetOk: boolean | null = null;
  let internetDetail = '';
  try {
    let res = await fetch('https://www.msftconnecttest.com/connecttest.txt', { signal: AbortSignal.timeout(5000) }).catch(() => null);
    // A captive portal can answer with a login page and HTTP 200; only the
    // exact expected body (or Google's empty 204) proves real internet.
    if (res && res.ok) {
      const body = await res.text().catch(() => '');
      internetOk = body.trim() === 'Microsoft Connect Test';
    }
    if (!internetOk) {
      res = await fetch('https://www.google.com/generate_204', { signal: AbortSignal.timeout(5000) }).catch(() => null);
      internetOk = !!res && res.status === 204;
    }
    if (!internetOk) throw new Error('no internet');
    internetDetail = 'Internet is working.';
  } catch {
    internetOk = false;
    internetDetail = 'No internet. Check the router/Wi-Fi. Local printing keeps working without internet; cloud jobs wait.';
  }
  let server: DeviceCheckItem;
  if (!ctx.enrolled) {
    server = { key: 'server', title: 'Server Connection (ZillBill Cloud)', ok: null, detail: 'This computer is not enrolled yet. Enroll first, then the server check will run.' };
  } else if (ctx.cloudConnected === true) {
    server = { key: 'server', title: 'Server Connection (ZillBill Cloud)', ok: true, detail: `Connected to the server (${ctx.cloudBaseUrl}).` };
  } else {
    try {
      const res = await fetch(ctx.cloudBaseUrl.replace(/\/+$/, '') + '/', { signal: AbortSignal.timeout(6000) });
      server = res.status < 500
        ? { key: 'server', title: 'Server Connection (ZillBill Cloud)', ok: null, detail: `The server answered, but the agent connection is not confirmed yet. If this stays amber, check the Tenant URL and press Check Devices again.` }
        : { key: 'server', title: 'Server Connection (ZillBill Cloud)', ok: false, detail: 'The server is having trouble right now. Local printing keeps working; press Check Devices again in a little while.' };
    } catch {
      server = { key: 'server', title: 'Server Connection (ZillBill Cloud)', ok: false, detail: `Cannot reach the server (${ctx.cloudBaseUrl}). Check the internet connection and Tenant URL.` };
    }
  }
  return {
    internet: { key: 'internet', title: 'Internet', ok: internetOk, detail: internetDetail },
    server,
  };
}

export const PAIR_STEPS = [
  'Turn the printer on and keep it near the cashier PC.',
  'Press "Open Bluetooth Settings" below and turn Bluetooth ON.',
  '"Add device" > Bluetooth > choose your printer (for example JP80M_A6CF) and pair it.',
  'After pairing, run Device Check again; the paired Bluetooth printer name will appear in the dropdown.',
  'In Printer Settings choose Bluetooth on the Kitchen slot and select the printer name from the dropdown — it saves and connects automatically. You never type a port number.',
];

export async function runDeviceCheck(ctx: DeviceCheckContext): Promise<DeviceCheckReport> {
  const netPromise = checkInternetAndServer(ctx);
  const items: DeviceCheckItem[] = [];
  let bluetoothDevices: string[] = [];
  let comPorts: string[] = [];
  let usbPrinters: string[] = [];
  let problemDevices: DeviceCheckReport['problemDevices'] = [];

  if (process.platform !== 'win32') {
    items.push(
      { key: 'bluetooth', title: 'Bluetooth Adapter', ok: null, detail: 'This check only runs on the Windows cashier PC.' },
      { key: 'usb-printer', title: 'USB Printer', ok: null, detail: 'This check only runs on the Windows cashier PC.' },
      { key: 'com-ports', title: 'Printer Ports', ok: null, detail: 'This check only runs on the Windows cashier PC.' },
      { key: 'drivers', title: 'Missing Drivers', ok: null, detail: 'This check only runs on the Windows cashier PC.' },
    );
  } else {
    const dev = await windowsDevices();
    if (!dev.ok) {
      const unknown = 'Windows device information could not be read this time. Press Check Devices again; if it keeps happening, restart the agent from Agent Control.';
      items.push(
        { key: 'bluetooth', title: 'Bluetooth Adapter', ok: null, detail: unknown },
        { key: 'bluetooth-paired', title: 'Paired Bluetooth Devices / Printer', ok: null, detail: unknown },
        { key: 'usb-printer', title: 'USB Printer', ok: null, detail: unknown },
        { key: 'com-ports', title: 'Printer Ports', ok: null, detail: unknown },
        { key: 'drivers', title: 'Missing Drivers / Device Errors', ok: null, detail: unknown },
      );
    } else {

    // Bluetooth adapter + paired devices. Service/profile nodes
    // (Generic Access Profile etc.) are not devices — counting them
    // as "paired" hid the real printer in the field.
    const btNoise = /enumerator|protocol|service|profile|rfcomm|\bpan\b|audio|hands-?free|headset|a2dp|avrcp|\bhid\b|keyboard|mouse|generic access|generic attribute|device information/i;
    const adapters = dev.bluetooth.filter((d) =>
      (/adapter|radio|dongle|receiver/i.test(d.FriendlyName || '') ||
        /^bluetooth$/i.test((d.FriendlyName || '').trim())) &&
      !btNoise.test(d.FriendlyName || ''));
    const pairedRaw = dev.bluetooth.filter((d) => !adapters.includes(d) && !btNoise.test(d.FriendlyName || ''));
    // One entry per physical device: the same printer appears as
    // several PnP nodes sharing one MAC in their instance ids.
    const pairedByMac = new Map<string, PairedBluetoothDevice>();
    for (const d of pairedRaw) {
      const mac = bluetoothMacOfInstanceId(d.InstanceId);
      const name = (d.FriendlyName || 'Bluetooth device').trim();
      const key = mac || `name:${name.toUpperCase()}`;
      const existing = pairedByMac.get(key);
      if (!existing) {
        pairedByMac.set(key, { name, mac, ready: d.Status === 'OK' });
      } else if (d.Status === 'OK') {
        existing.ready = true;
      }
    }
    const paired = [...pairedByMac.values()];
    bluetoothDevices = paired.map((d) =>
      `${d.name}${d.mac ? ` (…${d.mac.slice(-4)})` : ''}${d.ready ? '' : ' (not ready)'}`);
    const adapterOk = adapters.some((d) => d.Status === 'OK');
    const svcOk = /running/i.test(dev.bluetoothService);
    items.push({
      key: 'bluetooth',
      title: 'Bluetooth Adapter',
      ok: dev.bluetooth.length === 0 ? false : adapterOk && svcOk,
      detail: dev.bluetooth.length === 0
        ? 'No Bluetooth adapter found on this PC. Plug in a USB Bluetooth dongle or install the PC Bluetooth driver (see the drivers section below).'
        : `Bluetooth adapter found: ${adapters.map((d) => d.FriendlyName).join(', ') || 'yes'}. Bluetooth is ${svcOk ? 'on' : 'off'}.${svcOk ? '' : ' Turn Bluetooth ON in Bluetooth settings.'}`,
    });
    // Configured slots are identified by MAC address; legacy
    // name-only config matches an exact unique name only.
    const configured: ConfiguredBluetoothDevice[] = (ctx.configuredBluetoothDevices?.length
      ? ctx.configuredBluetoothDevices
      : ctx.configuredBluetoothNames.filter(Boolean).map((name) => ({ name })));
    const evaluation = evaluateConfiguredBluetooth(configured, paired);
    const wantedLabels = configured
      .map((c) => (c.name || '').trim() || (normalizeBluetoothMac(c.bluetoothAddress)
        ? `…${normalizeBluetoothMac(c.bluetoothAddress).slice(-4)}` : ''))
      .filter(Boolean);
    items.push({
      key: 'bluetooth-paired',
      title: 'Paired Bluetooth Devices / Printer',
      ok: paired.length > 0 && evaluation.ok,
      detail: paired.length === 0
        ? 'No Bluetooth device is paired. Pair the printer using the steps below.'
        : `Paired: ${bluetoothDevices.join(', ')}.` +
          (wantedLabels.length ? ` Set in Printer Settings: ${wantedLabels.join(', ')}.` : '') +
          (evaluation.missing.length
            ? ` Not paired on this PC: ${evaluation.missing.join(', ')} — pair it below or choose the printer again in Printer Settings.`
            : '') +
          (evaluation.ambiguous.length
            ? ` More than one paired printer has the name ${evaluation.ambiguous.join(', ')} — choose the exact printer again in Printer Settings so the slot is saved by its device identity.`
            : ''),
    });

    // USB printer
    const usbOnly = dev.printers.filter((d) => /USBPRINT|USB\\/i.test(d.InstanceId || ''));
    usbPrinters = usbOnly.map((d) => `${d.FriendlyName || 'USB printer'}${d.Status === 'OK' ? '' : ' (not ready)'}`);
    items.push({
      key: 'usb-printer',
      title: 'USB Printer',
      ok: usbOnly.length > 0 && usbOnly.some((d) => d.Status === 'OK'),
      detail: usbOnly.length === 0
        ? 'Windows cannot see a USB printer. Connect the cable, turn the printer on, try another USB port. If it still does not appear, the driver may be missing (see below).'
        : `Visible to Windows: ${usbPrinters.join(', ')}.`,
    });

    // COM ports
    comPorts = dev.comPorts;
    const portNames = dev.ports.map((d) => d.FriendlyName).filter(Boolean);
    items.push({
      key: 'com-ports',
      title: 'Printer Ports',
      ok: comPorts.length > 0,
      detail: comPorts.length === 0
        ? 'No printer port found. Pair the Bluetooth printer or connect the USB printer, then check again.'
        : `${comPorts.length} printer port(s) found on this PC. You do not need to type a port — choose each printer by name in Printer Settings.`,
    });

    // Problem / missing-driver devices. ConfigManagerErrorCode 28 = drivers not installed.
    const actionable = dev.problem.filter((d) => (d.ConfigManagerErrorCode ?? d.Problem) !== 22);
    problemDevices = actionable.map((d) => ({
      name: d.FriendlyName || 'Unknown device',
      problem: d.ConfigManagerErrorCode === 28 || d.Problem === 28
        ? 'Driver not installed'
        : 'Device is not working properly',
      driverMissing: d.ConfigManagerErrorCode === 28 || d.Problem === 28,
    }));
    const missing = problemDevices.filter((d) => d.driverMissing);
    items.push({
      key: 'drivers',
      title: 'Missing Drivers / Device Errors',
      ok: problemDevices.length === 0,
      detail: problemDevices.length === 0
        ? 'No missing driver or device error found.'
        : `${missing.length ? `Driver missing: ${missing.map((d) => d.name).join(', ')}. ` : ''}${problemDevices.map((d) => `${d.name} — ${d.problem}`).join('; ')}. Press "Install Missing Drivers" below and Windows will search for and install the driver. If a driver is still missing after that, download it only from the printer manufacturer website.`,
    });
    }
  }

  items.push({
    key: 'lan-ip',
    title: 'LAN IP (Router)',
    ok: !!ctx.lanIp && ctx.lanIp !== '127.0.0.1',
    detail: ctx.lanIp && ctx.lanIp !== '127.0.0.1'
      ? `LAN IP detected for this PC: ${ctx.lanIp}. Waiter phones on the same router/Wi-Fi will send offline KOTs here.`
      : 'No LAN IP found. Connect the PC to the router/Wi-Fi, then check again.',
  });

  const net = await netPromise;
  items.push(net.internet, net.server);

  return {
    checkedAt: new Date().toISOString(),
    platform: process.platform,
    items,
    bluetoothDevices,
    comPorts,
    usbPrinters,
    problemDevices,
    pairSteps: PAIR_STEPS,
    driverNote: 'Drivers are installed the standard Windows way: first a device scan (administrator approval required), then Windows Update. A driver Windows does not have must be downloaded from the printer manufacturer website — the app never guesses a link.',
  };
}

export type DeviceAction = 'bluetooth-settings' | 'device-manager' | 'windows-update' | 'install-drivers';

function launchVisible(file: string, args: string[]): Promise<string | null> {
  // Returns an error message if the process could not start, else null.
  // The error listener matters: an unhandled spawn 'error' event crashes the
  // agent, and a silent spawn failure made buttons appear unresponsive.
  return new Promise((resolve) => {
    let settled = false;
    try {
      const child = spawn(file, args, { detached: true, stdio: 'ignore' });
      child.on('error', (err) => { if (!settled) { settled = true; resolve(err.message); } });
      child.unref();
      setTimeout(() => { if (!settled) { settled = true; resolve(null); } }, 700);
    } catch (err) {
      resolve((err as Error).message);
    }
  });
}

export async function runDeviceAction(action: DeviceAction): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'This button only works on the Windows cashier PC.' };
  }
  // ms-settings: pages are UWP activations. Launching them with
  // cmd /c start from an elevated (admin) agent fails silently: button
  // presses had no visible effect. explorer.exe hands the URI to
  // the signed-in user's shell, which opens Settings reliably.
  const targets: Record<DeviceAction, { file: string; args: string[]; ok: string }> = {
    'bluetooth-settings': {
      file: 'explorer.exe', args: ['ms-settings:bluetooth'],
      ok: 'Windows Bluetooth settings should open. Turn Bluetooth ON and pair the printer. If no window opens, search "Bluetooth" in the Start menu.',
    },
    'device-manager': {
      file: 'mmc.exe', args: ['devmgmt.msc'],
      ok: 'Device Manager should open. Right-click the device with the yellow mark > Update driver. If no window opens, search "Device Manager" in the Start menu.',
    },
    'windows-update': {
      file: 'explorer.exe', args: ['ms-settings:windowsupdate'],
      ok: 'Windows Update should open. Press Check for updates; driver updates arrive there too. If no window opens, search "Windows Update" in the Start menu.',
    },
    'install-drivers': {
      file: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
        "Write-Host 'ZillBill Print Agent - driver install'; " +
        "Write-Host 'If an administrator prompt (UAC) appears, choose Yes.'; " +
        "try { Start-Process pnputil.exe -ArgumentList '/scan-devices' -Verb RunAs -Wait; Write-Host 'Device scan complete.' } " +
        "catch { Write-Host 'The device scan could not finish. Windows Update will still open.' }; " +
        "Start-Process explorer.exe -ArgumentList 'ms-settings:windowsupdate'; " +
        "Write-Host 'Now press Check for updates in Windows Update. Any driver still missing must be downloaded from the printer manufacturer website.'; " +
        "Read-Host 'Press Enter to close'"],
      ok: 'The driver install window should open. If an admin prompt (UAC) appears, press Yes, then press Check for updates in Windows Update. If no window opens, press the button again.',
    },
  };
  const target = targets[action];
  if (!target) return { ok: false, message: 'Unknown device action.' };
  const err = await launchVisible(target.file, target.args);
  if (err) {
    return { ok: false, message: 'That window could not be opened. Open it from the Start menu, or press the button again.' };
  }
  return { ok: true, message: target.ok };
}
