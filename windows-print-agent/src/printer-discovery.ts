/**
 * ZillBill Print Agent — Printer Discovery
 * Publisher: Rektrs (Private) Limited
 *
 * Three slots always exist (Bill, Kitchen 1 KOT, Kitchen 2 KOT). Only
 * devices Windows actually reports are listed; no synthetic port list
 * is generated. A paired Bluetooth printer is identified by its MAC
 * address: the name is a display label only, because two printers can
 * share one name. The outgoing COM port is resolved from the MAC
 * address, so same-name printers keep separate slots and ports.
 */

import { execFile } from 'node:child_process';
import { normalizeBluetoothAddress } from './routing-policy.js';

export interface DiscoveredComPort {
  port: string;
  friendlyName: string;
  kind: 'BLUETOOTH' | 'USB' | 'SERIAL';
  bluetoothName: string;
  status: string;
  /** Bluetooth MAC identity from the instance id ('' when none / incoming port). */
  mac?: string;
  /** PnP present flag: false = installed but not present (disconnected
   *  Bluetooth SPP node, or a stale node from an earlier pairing). */
  present?: boolean;
}

export interface DiscoveredBluetoothDevice {
  /** Display label only; two paired printers may share it. */
  name: string;
  /** Windows outgoing serial port mapped to this paired device ('' if none). */
  comPort: string;
  status: string;
  /** Primary identity: 12 uppercase hex digits ('' when Windows reports none). */
  mac?: string;
}

export interface PrinterDiscovery {
  comPorts: DiscoveredComPort[];
  bluetoothDevices: DiscoveredBluetoothDevice[];
  usbPrinters: string[];
  fetchedAt: string;
  /** Explicit note when discovery cannot run (non-Windows or
   *  PowerShell failure). */
  note: string;
}

interface RawPnp {
  FriendlyName?: string;
  Status?: string;
  Class?: string;
  InstanceId?: string;
  PortName?: string;
  /** DEVPKEY_Bluetooth_DeviceAddress of the port node (12 hex digits). */
  BluetoothAddress?: string;
  /** DEVPKEY_Device_Parent instance id (the DEV_<MAC> device node). */
  Parent?: string;
  /** PnP present flag; a disconnected Bluetooth SPP port is installed
   *  but not present, and opening its COM port starts the link. */
  Present?: boolean;
}

// Service/profile nodes are NOT devices: a paired printer also creates
// "Generic Access Profile" / "Generic Attribute Profile" / SPP nodes in
// Class Bluetooth. Field case (2026-12-21): the dropdown showed three
// "Generic Access Profile (paired, no port yet)" and no JP80M names.
const BT_NOISE = /adapter|radio|enumerator|protocol|service|profile|rfcomm|\bpan\b|audio|hands-?free|headset|a2dp|avrcp|\bhid\b|keyboard|mouse|wireless bluetooth|bluetooth\(r\)|bluetooth le generic|generic access|generic attribute|device information/i;

function asArray<T>(v: T | T[] | null | undefined): T[] {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

function macOf(instanceId: string): string {
  const m = String(instanceId || '').toUpperCase().match(/DEV_([0-9A-F]{12})/)
    || String(instanceId || '').toUpperCase().match(/[_&]([0-9A-F]{12})(?:[_&\\]|$)/);
  // The all-zero address is kept here so incoming ports can be told
  // apart from outgoing ones; it is never a device identity.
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

  // Paired Bluetooth devices keyed by MAC address. Service and
  // adapter entries are not printers;
  // a real paired device usually carries DEV_<MAC> in its InstanceId.
  const pairedByMac = new Map<string, { name: string; status: string; mac: string; instanceId: string }>();
  // One physical device can appear twice: a PnP node keyed by name only
  // (no MAC in its InstanceId) plus the registry entry keyed by MAC.
  // Merge those, or the dropdown shows the same printer twice (one entry
  // with a port, one without). Two printers that genuinely share a name
  // but have different MACs stay separate entries.
  const addPaired = (name: string, status: string, mac: string, instanceId: string) => {
    const key = mac || name.toUpperCase();
    let existing = pairedByMac.get(key);
    let existingKey = key;
    if (!existing) {
      for (const [k, v] of pairedByMac) {
        if (v.name.toUpperCase() === name.toUpperCase() && (!v.mac || !mac)) {
          existing = v; existingKey = k; break;
        }
      }
    }
    if (existing && existingKey !== key) pairedByMac.delete(existingKey);
    pairedByMac.set(key, {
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
    const mac = normalizeBluetoothAddress(r.Mac);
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
    // A real SPP port node carries the service GUID in its InstanceId,
    // not the device MAC address. The MAC identity comes from the
    // DEVPKEY_Bluetooth_DeviceAddress property, or from the parent
    // DEV_<MAC> device node; the InstanceId is only a fallback.
    const mac = normalizeBluetoothAddress(d.BluetoothAddress)
      || macOf(String(d.Parent || ''))
      || macOf(instanceId);
    // Field case (2026-12-21): Windows showed COM5 (JP80M_A6CF) and
    // COM6 (JP80M_02DC) as outgoing ports in Bluetooth settings, but
    // both printers were disconnected, so their SPP port nodes were
    // installed yet not present and a present-only query hid them.
    // The app then reported "paired but no serial port" for printers
    // that had a port. A non-present Bluetooth port whose MAC address
    // belongs to a paired device is the real outgoing assignment:
    // opening that COM port is what starts the Bluetooth link. A
    // non-present port with no paired owner is a stale leftover from
    // a removed pairing or an unplugged adapter and stays hidden.
    if (d.Present === false) {
      const pairedOwner = isBt && mac && mac !== '000000000000'
        && [...pairedByMac.values()].some((dev) => dev.mac === mac);
      if (!pairedOwner) continue;
    }
    let bluetoothName = '';
    const isIncomingBtPort = isBt && mac === '000000000000';
    if (isBt && !isIncomingBtPort) {
      // MAC identity first: two printers can share one name (both just
      // "JP80M"), and a name substring match must never beat the MAC.
      const byMac = mac ? [...pairedByMac.values()].find((dev) => dev.mac && dev.mac === mac) : undefined;
      const byName = byMac ? undefined : [...pairedByMac.values()]
        .find((dev) => friendlyName.toUpperCase().includes(dev.name.toUpperCase()));
      bluetoothName = byMac?.name || byName?.name || '';
    }
    // A present entry for the same COM number wins over a
    // non-present duplicate; the live node is the truth.
    const existingPort = portMap.get(port);
    if (existingPort && d.Present === false && existingPort.status === 'OK') continue;
    portMap.set(port, {
      port,
      friendlyName: friendlyName || port,
      kind: isBt ? 'BLUETOOTH' : (/^USB/i.test(instanceId) ? 'USB' : 'SERIAL'),
      bluetoothName,
      status: String(d.Status || ''),
      mac,
      present: d.Present !== false,
    });
  }
  for (const port of serialNames) {
    if (!portMap.has(port)) {
      portMap.set(port, { port, friendlyName: port, kind: 'SERIAL', bluetoothName: '', status: '' });
    }
  }
  const comPorts = [...portMap.values()].sort((a, b) => Number(a.port.slice(3)) - Number(b.port.slice(3)));

  // Map each paired Bluetooth device to its outgoing serial port by
  // MAC address, claiming each port once: name-only mapping gave two
  // same-named printers ("JP80M" twice) the same first port, so one
  // physical printer took both slots and the other never printed.
  // When exactly one Bluetooth serial port exists and exactly one
  // paired device has no mapping, that port belongs to that device
  // (the usual one-kitchen-printer cashier PC).
  const claimedPorts = new Set<string>();
  const bluetoothDevices: DiscoveredBluetoothDevice[] = [...pairedByMac.values()].map((dev) => {
    // Present ports first: after a re-pair Windows can leave two SPP
    // nodes for one MAC address (the old pairing's stale COM number
    // and the new live one). Picking the stale lower COM number sends
    // every connect to a dead port while the printer sits on the new
    // one, so a present node always wins over a non-present duplicate.
    const btPorts = comPorts
      .filter((p) => p.kind === 'BLUETOOTH' && p.mac !== '000000000000' && !claimedPorts.has(p.port))
      .sort((a, b) => Number(b.present === true) - Number(a.present === true)
        || Number(a.port.slice(3)) - Number(b.port.slice(3)));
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
  // device would hide the accurate "paired but no port" guidance and send
  // jobs to a dead port.
  if (unmappedBtPorts.length === 1 && unmappedDevices.length === 1 && !unmappedBtPorts[0].mac) {
    unmappedDevices[0].comPort = unmappedBtPorts[0].port;
    unmappedBtPorts[0].bluetoothName = unmappedDevices[0].name;
  }

  return {
    comPorts,
    // Display order by name; MAC address breaks ties so two same-name
    // printers keep a stable, distinct order in the dropdown.
    bluetoothDevices: bluetoothDevices.sort(
      (a, b) => a.name.localeCompare(b.name) || String(a.mac || '').localeCompare(String(b.mac || '')),
    ),
    usbPrinters: [...new Set(printersRaw.map((d) => String(d.FriendlyName || '').trim()).filter(Boolean))],
    fetchedAt: new Date().toISOString(),
    note: '',
  };
}

const PS_SCRIPT = [
  "$bt=@(Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Select-Object FriendlyName,Status,Class,InstanceId)",
  // No -PresentOnly here: a disconnected Bluetooth printer's SPP port
  // node is installed but not present, and hiding it made the app
  // report "paired but no serial port" while Windows Bluetooth
  // settings showed the outgoing COM port. The parser keeps a
  // non-present port only when its Bluetooth address belongs to a
  // paired device, so stale leftovers stay hidden. The SPP node
  // InstanceId carries the service GUID, not the device MAC address,
  // so the address and parent device node are read as properties.
  "$ports=@(Get-PnpDevice -Class Ports -ErrorAction SilentlyContinue | ForEach-Object { $pn=''; try { $pn=[string](Get-ItemProperty -Path ('HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\'+$_.InstanceId+'\\Device Parameters') -Name PortName -ErrorAction Stop).PortName } catch {}; $ba=''; try { $v=(Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Bluetooth_DeviceAddress' -ErrorAction Stop).Data; if ($v -is [byte[]]) { $ba=($v | ForEach-Object { $_.ToString('X2') }) -join '' } elseif ($v) { $ba=[string]$v } } catch {}; $par=''; try { $par=[string](Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_Parent' -ErrorAction Stop).Data } catch {}; [pscustomobject]@{FriendlyName=$_.FriendlyName;Status=$_.Status;Class=$_.Class;InstanceId=$_.InstanceId;PortName=$pn;BluetoothAddress=$ba;Parent=$par;Present=[bool]$_.Present} })",
  "$printers=@(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.Class -eq 'Printer' -or $_.InstanceId -like 'USBPRINT*' } | Select-Object FriendlyName,Status,Class,InstanceId)",
  "$com=@([System.IO.Ports.SerialPort]::GetPortNames())",
  // BTHPORT Name is REG_BINARY (UTF-8 bytes) on most builds but can be a
  // plain string; an unconditional [byte[]] cast throws on the string form and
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

/** The paired Bluetooth device with this MAC address, if present. */
export function bluetoothDeviceForAddress(
  discovery: PrinterDiscovery,
  address: string | undefined | null,
): DiscoveredBluetoothDevice | undefined {
  const mac = normalizeBluetoothAddress(address);
  if (!mac) return undefined;
  return discovery.bluetoothDevices.find((d) => normalizeBluetoothAddress(d.mac) === mac);
}

/** Resolve a Bluetooth MAC address to its Windows outgoing serial port. */
export function comPortForBluetoothAddress(
  discovery: PrinterDiscovery,
  address: string | undefined | null,
): string {
  const mac = normalizeBluetoothAddress(address);
  if (!mac) return '';
  return bluetoothDeviceForAddress(discovery, mac)?.comPort
    || discovery.comPorts
      .filter((p) => p.kind === 'BLUETOOTH' && normalizeBluetoothAddress(p.mac) === mac)
      .sort((a, b) => Number(b.present === true) - Number(a.present === true))[0]?.port
    || '';
}

/**
 * Legacy migration helper: resolve a saved display name to a port only
 * when exactly one paired device carries that name. When two printers
 * share the name the result is empty rather than a guess, so a legacy
 * slot can never silently move to the other same-name printer; the
 * saved COM port or a fresh selection must disambiguate it.
 */
export function comPortForBluetoothName(discovery: PrinterDiscovery, name: string): string {
  const wanted = String(name || '').trim().toUpperCase();
  if (!wanted) return '';
  const matches = discovery.bluetoothDevices.filter((d) => d.name.toUpperCase() === wanted);
  if (matches.length === 1) return matches[0].comPort;
  if (matches.length > 1) return '';
  const portMatches = discovery.comPorts.filter((p) => p.bluetoothName.toUpperCase() === wanted);
  return portMatches.length === 1 ? portMatches[0].port : '';
}

/**
 * Resolve a slot's Bluetooth device from discovery. The MAC address is
 * the primary key; a legacy name-only slot migrates through a unique
 * name match, or through its saved COM port when that port's MAC
 * address (or the device mapped to it) identifies one printer. An
 * ambiguous same-name legacy slot resolves to nothing instead of
 * guessing between two physical printers.
 */
export function resolveBluetoothDevice(
  discovery: PrinterDiscovery,
  identity: { bluetoothAddress?: string; deviceName?: string; comPort?: string },
): DiscoveredBluetoothDevice | undefined {
  const byMac = bluetoothDeviceForAddress(discovery, identity.bluetoothAddress);
  if (byMac) return byMac;
  if (normalizeBluetoothAddress(identity.bluetoothAddress)) return undefined;
  const savedPort = String(identity.comPort || '').trim().toUpperCase();
  const wanted = String(identity.deviceName || '').trim().toUpperCase();
  const nameMatches = wanted
    ? discovery.bluetoothDevices.filter((d) => d.name.toUpperCase() === wanted)
    : [];
  // A unique legacy name outranks the saved port, which Windows may
  // have reassigned to another printer since the slot was saved.
  if (nameMatches.length === 1) return nameMatches[0];
  if (nameMatches.length > 1) {
    return savedPort ? nameMatches.find((d) => d.comPort === savedPort) : undefined;
  }
  // No name match (for example the printer was renamed): the saved
  // port's MAC address still identifies the physical device.
  if (savedPort) {
    const portMac = normalizeBluetoothAddress(
      discovery.comPorts.find((p) => p.port === savedPort)?.mac,
    );
    return bluetoothDeviceForAddress(discovery, portMac)
      || discovery.bluetoothDevices.find((d) => d.comPort === savedPort);
  }
  return undefined;
}

/** True only when discovery proves this COM port belongs to this MAC. */
export function bluetoothEndpointMatchesMac(
  discovery: PrinterDiscovery, address: string | undefined | null, comPort: string | undefined | null,
): boolean {
  const mac = normalizeBluetoothAddress(address);
  const port = String(comPort || '').trim().toUpperCase();
  if (!mac || !port) return false;
  return comPortForBluetoothAddress(discovery, mac) === port
    || discovery.comPorts.some((p) => p.port === port
      && normalizeBluetoothAddress(p.mac) === mac);
}
