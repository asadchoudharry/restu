/**
 * ZillBill Print Agent — Printer Discovery (v1.2.3)
 * Publisher: Rektrs (Private) Limited
 *
 * Owner order 2026-12-19: desktop app mein sirf 2 slots aa rahe thay aur
 * COM5/COM3 haath se likhna par raha tha. Ab:
 * - Teen slots hamesha: Bill, Kitchen 1 KOT, Kitchen 2 KOT.
 * - System se asal ports/devices fetch hote hain — jitne Windows mein
 *   maujood/allowed hain utne hi dropdown mein aate hain. COM1..COM16
 *   ki jaali list nahi banti.
 * - Paired Bluetooth devices NAAM se dropdown mein aate hain (jaise
 *   mobile Bluetooth pair list), COM likhna nahi parta. Naam ke peeche
 *   Windows ka outgoing serial port khud map ho jata hai.
 */

import { execFile } from 'node:child_process';

export interface DiscoveredComPort {
  port: string;
  friendlyName: string;
  kind: 'BLUETOOTH' | 'USB' | 'SERIAL';
  bluetoothName: string;
  status: string;
  /** Bluetooth MAC from the instance id ('' when none / incoming port). */
  mac?: string;
}

export interface DiscoveredBluetoothDevice {
  name: string;
  /** Windows outgoing serial port mapped to this paired device ('' if none). */
  comPort: string;
  status: string;
  mac?: string;
}

export interface PrinterDiscovery {
  comPorts: DiscoveredComPort[];
  bluetoothDevices: DiscoveredBluetoothDevice[];
  usbPrinters: string[];
  fetchedAt: string;
  /** Honest note when discovery cannot run (non-Windows / PowerShell fail). */
  note: string;
}

interface RawPnp {
  FriendlyName?: string;
  Status?: string;
  Class?: string;
  InstanceId?: string;
  PortName?: string;
}

const BT_NOISE = /adapter|radio|enumerator|protocol|service|rfcomm|\bpan\b|audio|hands-?free|headset|a2dp|avrcp|hid|keyboard|mouse|wireless bluetooth|bluetooth\(r\)|bluetooth le generic|generic attribute|device information service/i;

function asArray<T>(v: T | T[] | null | undefined): T[] {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

function macOf(instanceId: string): string {
  const m = String(instanceId || '').toUpperCase().match(/DEV_([0-9A-F]{12})/)
    || String(instanceId || '').toUpperCase().match(/[_&]([0-9A-F]{12})(?:[_&\\]|$)/);
  return m ? m[1] : '';
}

function portOfFriendly(friendlyName: string): string {
  const m = String(friendlyName || '').toUpperCase().match(/\((COM[0-9]+)\)/);
  return m ? m[1] : '';
}

export function parsePrinterDiscovery(raw: {
  bluetooth?: RawPnp | RawPnp[];
  ports?: RawPnp | RawPnp[];
  printers?: RawPnp | RawPnp[];
  comPorts?: string | string[];
}): PrinterDiscovery {
  const btRaw = asArray(raw.bluetooth);
  const portsRaw = asArray(raw.ports);
  const printersRaw = asArray(raw.printers);
  const serialNames = asArray(raw.comPorts)
    .map((p) => String(p).trim().toUpperCase())
    .filter((p) => /^COM[0-9]+$/.test(p));

  // Paired Bluetooth devices by NAME. Service/adapter entries are noise;
  // a real paired device usually carries DEV_<MAC> in its InstanceId.
  const pairedByName = new Map<string, { name: string; status: string; mac: string; instanceId: string }>();
  for (const d of btRaw) {
    const name = String(d.FriendlyName || '').trim();
    if (!name || BT_NOISE.test(name)) continue;
    const mac = macOf(String(d.InstanceId || ''));
    const key = mac || name.toUpperCase();
    const existing = pairedByName.get(key);
    if (!existing || (mac && !existing.mac)) {
      pairedByName.set(key, { name, status: String(d.Status || ''), mac, instanceId: String(d.InstanceId || '') });
    }
  }

  // Actual COM ports Windows reports. FriendlyName "(COM5)" and the
  // registry PortName agree on the port; SerialPort names are the floor.
  const portMap = new Map<string, DiscoveredComPort>();
  for (const d of portsRaw) {
    const port = (String(d.PortName || '').trim().toUpperCase().match(/^COM[0-9]+$/)?.[0])
      || portOfFriendly(String(d.FriendlyName || ''));
    if (!port) continue;
    const instanceId = String(d.InstanceId || '');
    const friendlyName = String(d.FriendlyName || '').trim();
    const isBt = /^BTHENUM/i.test(instanceId) || /bluetooth/i.test(friendlyName);
    const mac = macOf(instanceId);
    let bluetoothName = '';
    const isIncomingBtPort = isBt && mac === '000000000000';
    if (isBt && !isIncomingBtPort) {
      for (const dev of pairedByName.values()) {
        if ((mac && dev.mac && mac === dev.mac)
          || friendlyName.toUpperCase().includes(dev.name.toUpperCase())) {
          bluetoothName = dev.name;
          break;
        }
      }
    }
    portMap.set(port, {
      port,
      friendlyName: friendlyName || port,
      kind: isBt ? 'BLUETOOTH' : (/^USB/i.test(instanceId) ? 'USB' : 'SERIAL'),
      bluetoothName,
      status: String(d.Status || ''),
      mac,
    });
  }
  for (const port of serialNames) {
    if (!portMap.has(port)) {
      portMap.set(port, { port, friendlyName: port, kind: 'SERIAL', bluetoothName: '', status: '' });
    }
  }
  const comPorts = [...portMap.values()].sort((a, b) => Number(a.port.slice(3)) - Number(b.port.slice(3)));

  // Map each paired Bluetooth name to its outgoing serial port. When
  // exactly one Bluetooth serial port exists and exactly one paired
  // device has no mapping, that port belongs to that device (the usual
  // one-kitchen-printer cashier PC) — naam select karte hi connect.
  const bluetoothDevices: DiscoveredBluetoothDevice[] = [...pairedByName.values()].map((dev) => {
    const mapped = comPorts.find((p) => p.kind === 'BLUETOOTH' && p.bluetoothName.toUpperCase() === dev.name.toUpperCase());
    return { name: dev.name, comPort: mapped?.port || '', status: dev.status, mac: dev.mac };
  });
  const unmappedBtPorts = comPorts.filter(
    (p) => p.kind === 'BLUETOOTH' && p.mac !== '000000000000' && !bluetoothDevices.some((d) => d.comPort === p.port)
  );
  const unmappedDevices = bluetoothDevices.filter((d) => !d.comPort);
  if (unmappedBtPorts.length === 1 && unmappedDevices.length === 1) {
    unmappedDevices[0].comPort = unmappedBtPorts[0].port;
    unmappedBtPorts[0].bluetoothName = unmappedDevices[0].name;
  }

  return {
    comPorts,
    bluetoothDevices: bluetoothDevices.sort((a, b) => a.name.localeCompare(b.name)),
    usbPrinters: printersRaw.map((d) => String(d.FriendlyName || '').trim()).filter(Boolean),
    fetchedAt: new Date().toISOString(),
    note: '',
  };
}

const PS_SCRIPT = [
  "$bt=@(Get-PnpDevice -PresentOnly -Class Bluetooth -ErrorAction SilentlyContinue | Select-Object FriendlyName,Status,Class,InstanceId)",
  "$ports=@(Get-PnpDevice -PresentOnly -Class Ports -ErrorAction SilentlyContinue | ForEach-Object { $pn=''; try { $pn=[string](Get-ItemProperty -Path ('HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\'+$_.InstanceId+'\\Device Parameters') -Name PortName -ErrorAction Stop).PortName } catch {}; [pscustomobject]@{FriendlyName=$_.FriendlyName;Status=$_.Status;Class=$_.Class;InstanceId=$_.InstanceId;PortName=$pn} })",
  "$printers=@(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.Class -eq 'Printer' -or $_.InstanceId -like 'USBPRINT*' } | Select-Object FriendlyName,Status,Class,InstanceId)",
  "$com=@([System.IO.Ports.SerialPort]::GetPortNames())",
  "[pscustomobject]@{bluetooth=$bt;ports=$ports;printers=$printers;comPorts=$com} | ConvertTo-Json -Compress -Depth 4",
].join('; ');

let cache: { at: number; value: PrinterDiscovery } | null = null;

export async function discoverPrinters(force = false): Promise<PrinterDiscovery> {
  if (!force && cache && Date.now() - cache.at < 15000) return cache.value;
  let value: PrinterDiscovery;
  if (process.platform !== 'win32') {
    value = {
      comPorts: [], bluetoothDevices: [], usbPrinters: [],
      fetchedAt: new Date().toISOString(),
      note: 'Printer discovery runs only on the Windows cashier PC.',
    };
  } else {
    value = await new Promise<PrinterDiscovery>((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT],
        { encoding: 'utf8', timeout: 20000, windowsHide: true },
        (err, stdout) => {
          const text = String(stdout || '').trim();
          if (!text) {
            resolve({
              comPorts: [], bluetoothDevices: [], usbPrinters: [],
              fetchedAt: new Date().toISOString(),
              note: 'Could not fetch devices from Windows' + (err ? ': ' + err.message : '') + '. Press Refresh Devices to try again.',
            });
            return;
          }
          try {
            resolve(parsePrinterDiscovery(JSON.parse(text)));
          } catch {
            resolve({
              comPorts: [], bluetoothDevices: [], usbPrinters: [],
              fetchedAt: new Date().toISOString(),
              note: 'Could not read the Windows device list. Press Refresh Devices to try again.',
            });
          }
        }
      );
    });
  }
  if (!value.comPorts.length && !value.bluetoothDevices.length && cache?.value && (cache.value.comPorts.length || cache.value.bluetoothDevices.length)) { value = { ...cache.value, note: value.note || cache.value.note }; }
  cache = { at: Date.now(), value };
  return value;
}

/** Resolve a paired Bluetooth NAME to its Windows outgoing serial port. */
export function comPortForBluetoothName(discovery: PrinterDiscovery, name: string): string {
  const wanted = String(name || '').trim().toUpperCase();
  if (!wanted) return '';
  return discovery.bluetoothDevices.find((d) => d.name.toUpperCase() === wanted)?.comPort
    || discovery.comPorts.find((p) => p.bluetoothName.toUpperCase() === wanted)?.port
    || '';
}
