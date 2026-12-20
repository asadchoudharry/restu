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

// Service/profile nodes are NOT devices: a paired printer also creates
// "Generic Access Profile" / "Generic Attribute Profile" / SPP nodes in
// Class Bluetooth. Owner screenshot 2026-12-21: dropdown showed three
// "Generic Access Profile (paired, no port yet)" and no JP80M names.
const BT_NOISE = /adapter|radio|enumerator|protocol|service|profile|rfcomm|\bpan\b|audio|hands-?free|headset|a2dp|avrcp|\bhid\b|keyboard|mouse|wireless bluetooth|bluetooth\(r\)|bluetooth le generic|generic access|generic attribute|device information/i;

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
  /** Paired names from HKLM BTHPORT registry (MAC -> real device name).
   *  PnP FriendlyName is often only the service profile, so this is the
   *  authoritative name source. */
  btRegistry?: { Mac?: string; Name?: string } | { Mac?: string; Name?: string }[];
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
  // One physical device can appear twice: a PnP node keyed by name only
  // (no MAC in its InstanceId) plus the registry entry keyed by MAC.
  // Merge those, or the dropdown shows the same printer twice (one entry
  // with a port, one without). Two printers that genuinely share a name
  // but have different MACs stay separate entries.
  const addPaired = (name: string, status: string, mac: string, instanceId: string) => {
    const key = mac || name.toUpperCase();
    let existing = pairedByName.get(key);
    let existingKey = key;
    if (!existing) {
      for (const [k, v] of pairedByName) {
        if (v.name.toUpperCase() === name.toUpperCase() && (!v.mac || !mac)) {
          existing = v; existingKey = k; break;
        }
      }
    }
    if (existing && existingKey !== key) pairedByName.delete(existingKey);
    pairedByName.set(key, {
      name,
      status: status === 'OK' || existing?.status === 'OK' ? 'OK' : (status || existing?.status || 'OK'),
      mac: mac || existing?.mac || '',
      instanceId: instanceId || existing?.instanceId || '',
    });
  };
  for (const d of btRaw) {
    const name = String(d.FriendlyName || '').trim();
    if (!name || BT_NOISE.test(name)) continue;
    addPaired(name, String(d.Status || ''), macOf(String(d.InstanceId || '')), String(d.InstanceId || ''));
  }

  // Registry paired names override/complete PnP: JP80M_02DC etc. by MAC.
  for (const r of asArray(raw.btRegistry)) {
    const mac = String(r.Mac || '').toUpperCase().replace(/[^0-9A-F]/g, '');
    const name = String(r.Name || '').replace(/\0/g, '').trim();
    if (!name || BT_NOISE.test(name)) continue;
    addPaired(name, '', mac, '');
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
      // MAC identity first: two printers can share one name (both just
      // "JP80M"), and a name substring match must never beat the MAC.
      const byMac = mac ? [...pairedByName.values()].find((dev) => dev.mac && dev.mac === mac) : undefined;
      const byName = byMac ? undefined : [...pairedByName.values()]
        .find((dev) => friendlyName.toUpperCase().includes(dev.name.toUpperCase()));
      bluetoothName = byMac?.name || byName?.name || '';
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
  // Map by MAC first and claim each port once: name-only mapping gave
  // two same-named printers ("JP80M" x2) the SAME first port, so one
  // physical printer took both slots and the other never printed.
  const claimedPorts = new Set<string>();
  const bluetoothDevices: DiscoveredBluetoothDevice[] = [...pairedByName.values()].map((dev) => {
    const btPorts = comPorts.filter((p) => p.kind === 'BLUETOOTH' && p.mac !== '000000000000' && !claimedPorts.has(p.port));
    const mapped = (dev.mac ? btPorts.find((p) => p.mac === dev.mac) : undefined)
      || btPorts.find((p) => p.bluetoothName.toUpperCase() === dev.name.toUpperCase());
    if (mapped) claimedPorts.add(mapped.port);
    return { name: dev.name, comPort: mapped?.port || '', status: dev.status, mac: dev.mac };
  });
  const unmappedBtPorts = comPorts.filter(
    (p) => p.kind === 'BLUETOOTH' && p.mac !== '000000000000' && !bluetoothDevices.some((d) => d.comPort === p.port)
  );
  const unmappedDevices = bluetoothDevices.filter((d) => !d.comPort);
  // Only when the port carries no MAC identity at all. A leftover port
  // from a removed pairing has a different real MAC: mapping it to this
  // device would hide the honest "paired but no port" guidance and send
  // jobs to a dead port.
  if (unmappedBtPorts.length === 1 && unmappedDevices.length === 1 && !unmappedBtPorts[0].mac) {
    unmappedDevices[0].comPort = unmappedBtPorts[0].port;
    unmappedBtPorts[0].bluetoothName = unmappedDevices[0].name;
  }

  return {
    comPorts,
    bluetoothDevices: bluetoothDevices.sort((a, b) => a.name.localeCompare(b.name)),
    usbPrinters: [...new Set(printersRaw.map((d) => String(d.FriendlyName || '').trim()).filter(Boolean))],
    fetchedAt: new Date().toISOString(),
    note: '',
  };
}

const PS_SCRIPT = [
  "$bt=@(Get-PnpDevice -PresentOnly -Class Bluetooth -ErrorAction SilentlyContinue | Select-Object FriendlyName,Status,Class,InstanceId)",
  "$ports=@(Get-PnpDevice -PresentOnly -Class Ports -ErrorAction SilentlyContinue | ForEach-Object { $pn=''; try { $pn=[string](Get-ItemProperty -Path ('HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\'+$_.InstanceId+'\\Device Parameters') -Name PortName -ErrorAction Stop).PortName } catch {}; [pscustomobject]@{FriendlyName=$_.FriendlyName;Status=$_.Status;Class=$_.Class;InstanceId=$_.InstanceId;PortName=$pn} })",
  "$printers=@(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.Class -eq 'Printer' -or $_.InstanceId -like 'USBPRINT*' } | Select-Object FriendlyName,Status,Class,InstanceId)",
  "$com=@([System.IO.Ports.SerialPort]::GetPortNames())",
  // BTHPORT Name is REG_BINARY (UTF-8 bytes) on most builds but can be a
  // plain string; a blind [byte[]] cast throws on the string form and
  // that device silently loses its real name (Generic Access Profile
  // class of bug). Decode whichever form Windows returns.
  "$reg=@(); try { $reg=@(Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\BTHPORT\\Parameters\\Devices' -ErrorAction Stop | ForEach-Object { $n=$null; try { $n=(Get-ItemProperty -Path $_.PSPath -Name Name -ErrorAction Stop).Name } catch {}; if ($n) { $name=''; try { $name=if ($n -is [string]) { $n } else { [System.Text.Encoding]::UTF8.GetString([byte[]]$n) } } catch {}; if ($name) { [pscustomobject]@{Mac=$_.PSChildName;Name=$name.Trim([char]0)} } } }) } catch {}",
  "[pscustomobject]@{bluetooth=$bt;ports=$ports;printers=$printers;comPorts=$com;btRegistry=$reg} | ConvertTo-Json -Compress -Depth 4",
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
