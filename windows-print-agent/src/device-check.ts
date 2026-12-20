/**
 * ZillBill Print Agent — Device Check (v1.1.4)
 * Publisher: Rektrs (Private) Limited
 *
 * Owner order 2026-12-18: Bluetooth connection aur missing drivers bhi isi
 * app se check aur install ho jayen. Ek "Check Devices" button poori report
 * deta hai: Bluetooth adapter/paired devices, USB printer, COM ports,
 * missing drivers, LAN IP, internet, server connection — har ek asal halat
 * sabz/laal. Jhoota dawa nahi: jo driver manufacturer/internet se chahiye
 * wo saaf likha jata hai; driver install sirf Windows ke apne tareeqay se
 * (pnputil scan + Windows Update) admin haq ke sath koshish hoti hai.
 */

import { execFile, spawn } from 'node:child_process';

export interface DeviceCheckItem {
  key: string;
  title: string;
  ok: boolean | null; // null = is computer par check nahi ho sakta (honest)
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

export interface DeviceCheckContext {
  configuredBluetoothNames: string[];
  lanIp: string;
  cloudBaseUrl: string;
  cloudConnected: boolean | null;
  enrolled: boolean;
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
  bluetooth: PnpDevice[]; ports: PnpDevice[]; printers: PnpDevice[];
  problem: PnpDevice[]; comPorts: string[]; bluetoothService: string;
}> {
  // ONE PowerShell call for everything. Six parallel PowerShell processes each
  // enumerating PnP devices made Check Devices take up to a minute on a slow
  // cashier PC, so the button looked dead.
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
    if (!res || !res.ok) {
      res = await fetch('https://www.google.com/generate_204', { signal: AbortSignal.timeout(5000) }).catch(() => null);
    }
    if (!res) throw new Error('no internet');
    internetOk = res.ok || res.status === 204;
    internetDetail = internetOk ? 'Internet is working.' : `Internet test reply: ${res.status}.`;
  } catch {
    internetOk = false;
    internetDetail = 'No internet. Check the router/Wi-Fi. Local printing keeps working without internet; cloud jobs wait.';
  }
  let server: DeviceCheckItem;
  if (!ctx.enrolled) {
    server = { key: 'server', title: 'Server Connection (ZillBill Cloud)', ok: null, detail: 'This computer is not enrolled yet. Enroll first, then the server check will run.' };
  } else if (ctx.cloudConnected === true) {
    server = { key: 'server', title: 'Server Connection (ZillBill Cloud)', ok: true, detail: `Server se connected hai (${ctx.cloudBaseUrl}).` };
  } else {
    try {
      const res = await fetch(ctx.cloudBaseUrl.replace(/\/+$/, '') + '/', { signal: AbortSignal.timeout(6000) });
      server = { key: 'server', title: 'Server Connection (ZillBill Cloud)', ok: res.status < 500, detail: res.status < 500 ? `Server is responding (${ctx.cloudBaseUrl}).` : `Server is replying ${res.status} right now; press Check Devices again in a little while.` };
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
  'After pairing, Windows gives the printer an outgoing COM port. Run Device Check again; the paired Bluetooth name will appear in the dropdown.',
  'In Printer Settings choose Bluetooth on the Kitchen slot and select the printer name from the dropdown — it saves and connects by itself, no COM typing.',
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
      { key: 'com-ports', title: 'COM Ports', ok: null, detail: 'This check only runs on the Windows cashier PC.' },
      { key: 'drivers', title: 'Missing Drivers', ok: null, detail: 'This check only runs on the Windows cashier PC.' },
    );
  } else {
    const dev = await windowsDevices();

    // Bluetooth adapter + paired devices
    const adapters = dev.bluetooth.filter((d) => /adapter|radio|bluetooth/i.test(d.FriendlyName || '') && !/enumerator|protocol|service|rfcomm|pan|audio|hands/i.test(d.FriendlyName || ''));
    const paired = dev.bluetooth.filter((d) => !adapters.includes(d) && !/enumerator|protocol|service|rfcomm|pan/i.test(d.FriendlyName || ''));
    bluetoothDevices = paired.map((d) => `${d.FriendlyName || 'Bluetooth device'} (${d.Status || '?'})`);
    const adapterOk = adapters.some((d) => d.Status === 'OK');
    const svcOk = /running/i.test(dev.bluetoothService);
    items.push({
      key: 'bluetooth',
      title: 'Bluetooth Adapter',
      ok: dev.bluetooth.length === 0 ? false : adapterOk && svcOk,
      detail: dev.bluetooth.length === 0
        ? 'No Bluetooth adapter found on this PC. Plug in a USB Bluetooth dongle or install the PC Bluetooth driver (see the drivers section below).'
        : `Adapter: ${adapters.map((d) => `${d.FriendlyName} (${d.Status})`).join(', ') || 'found'}. Bluetooth service: ${dev.bluetoothService || 'unknown'}.${svcOk ? '' : ' The service is off; turn Bluetooth ON in Bluetooth settings.'}`,
    });
    const wanted = ctx.configuredBluetoothNames.filter(Boolean);
    const pairedNames = paired.map((d) => (d.FriendlyName || '').toUpperCase());
    items.push({
      key: 'bluetooth-paired',
      title: 'Paired Bluetooth Devices / Printer',
      ok: paired.length > 0 && (wanted.length === 0 || wanted.some((w) => pairedNames.some((p) => p.includes(w.toUpperCase()) || w.toUpperCase().includes(p)))),
      detail: paired.length === 0
        ? 'No Bluetooth device is paired. Pair the printer using the steps below.'
        : `Paired: ${bluetoothDevices.join(', ')}.${wanted.length ? ` Printer Settings mein set naam: ${wanted.join(', ')}.` : ''}`,
    });

    // USB printer
    usbPrinters = dev.printers.map((d) => `${d.FriendlyName || 'Printer'} (${d.Status || '?'})`);
    items.push({
      key: 'usb-printer',
      title: 'USB Printer',
      ok: dev.printers.length > 0 && dev.printers.some((d) => d.Status === 'OK'),
      detail: dev.printers.length === 0
        ? 'Windows cannot see a USB printer. Connect the cable, turn the printer on, try another USB port. If it still does not appear, the driver may be missing (see below).'
        : `Windows ko dikh raha hai: ${usbPrinters.join(', ')}.`,
    });

    // COM ports
    comPorts = dev.comPorts;
    const portNames = dev.ports.map((d) => d.FriendlyName).filter(Boolean);
    items.push({
      key: 'com-ports',
      title: 'COM Ports',
      ok: comPorts.length > 0,
      detail: comPorts.length === 0
        ? 'No COM port found. Pair the Bluetooth printer or connect the USB printer, then check again.'
        : `Found: ${comPorts.join(', ')}.${portNames.length ? ` Devices: ${portNames.join(', ')}.` : ''} Set the right device on each slot in Printer Settings.`,
    });

    // Problem / missing-driver devices. ConfigManagerErrorCode 28 = drivers not installed.
    problemDevices = dev.problem.map((d) => ({
      name: d.FriendlyName || d.InstanceId || 'Unknown device',
      problem: d.ConfigManagerErrorCode === 28 || d.Problem === 28
        ? 'Driver missing hai (Windows code 28)'
        : `Status ${d.Status || '?'}, problem code ${d.Problem ?? d.ConfigManagerErrorCode ?? '?'}`,
      driverMissing: d.ConfigManagerErrorCode === 28 || d.Problem === 28,
    }));
    const missing = problemDevices.filter((d) => d.driverMissing);
    items.push({
      key: 'drivers',
      title: 'Missing Drivers / Device Errors',
      ok: problemDevices.length === 0,
      detail: problemDevices.length === 0
        ? 'No missing driver or device error found. All devices are OK.'
        : `${missing.length ? `Driver missing: ${missing.map((d) => d.name).join(', ')}. ` : ''}${problemDevices.map((d) => `${d.name} — ${d.problem}`).join('; ')}. Neeche "Install Missing Drivers (Windows Tareeqa)" dabayen; Windows khud driver dhoond kar lagayega. Jo driver phir bhi na mile wo printer banane wali company ki website se download karna hoga.`,
    });
  }

  items.push({
    key: 'lan-ip',
    title: 'LAN IP (Router)',
    ok: !!ctx.lanIp && ctx.lanIp !== '127.0.0.1',
    detail: ctx.lanIp && ctx.lanIp !== '127.0.0.1'
      ? `Is PC ka LAN IP khud fetch ho gaya: ${ctx.lanIp}. Waiter mobiles isi router/Wi-Fi par hon to offline KOT yahan aayega.`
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
    driverNote: 'Drivers install the Windows way: first a pnputil scan (asks for admin rights), then Windows Update. A driver Windows does not have must be downloaded from the printer manufacturer website — the app never guesses a link.',
  };
}

export type DeviceAction = 'bluetooth-settings' | 'device-manager' | 'windows-update' | 'install-drivers';

function launchVisible(file: string, args: string[]): Promise<string | null> {
  // Returns an error message if the process could not even start, else null.
  // The error listener matters: an unhandled spawn 'error' event crashes the
  // agent, and a silent spawn failure made buttons look dead.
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
  // cmd /c start from an elevated (admin) agent fails SILENTLY - the owner
  // pressed the buttons and nothing happened. explorer.exe hands the URI to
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
        "Write-Host 'ZillBill Print Agent - driver install (Windows tareeqa)'; " +
        "Write-Host 'Admin prompt (UAC) aye to Yes dabayen.'; " +
        "try { Start-Process pnputil.exe -ArgumentList '/scan-devices' -Verb RunAs -Wait; Write-Host 'Device scan ho gaya.' } " +
        "catch { Write-Host ('Scan nahi hua: ' + $_.Exception.Message) }; " +
        "Start-Process explorer.exe -ArgumentList 'ms-settings:windowsupdate'; " +
        "Write-Host 'Now press Check for updates in Windows Update. Any driver still missing must be downloaded from the printer manufacturer website.'; " +
        "Read-Host 'Band karne ke liye Enter dabayen'"],
      ok: 'The driver install window should open. If an admin prompt (UAC) appears, press Yes, then press Check for updates in Windows Update. If no window opens, press the button again.',
    },
  };
  const target = targets[action];
  if (!target) return { ok: false, message: 'Unknown device action.' };
  const err = await launchVisible(target.file, target.args);
  if (err) {
    return { ok: false, message: `Window nahi khuli: ${err}. Start menu se khud khol lein, ya dobara button dabayen.` };
  }
  return { ok: true, message: target.ok };
}
