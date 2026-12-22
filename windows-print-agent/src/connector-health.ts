/**
 * ZillBill Print Agent — Connector Health
 * Publisher: Rektrs (Private) Limited
 *
 * Every slot reports one clear reason with guidance instead of a silent
 * Not Connected state: not paired, paired without a serial port, held
 * by another driver, or turned off. A Bluetooth slot is identified by
 * MAC address (the name is a display label only), so when Windows
 * moves the COM port the slot follows its own printer, and a legacy
 * name-only slot migrates to the MAC identity on first discovery.
 * The test-print gate completes setup only when every enabled slot has
 * passed a test print on its own printer; a fallback print does not
 * pass the gate.
 */
import type { AgentPrinterDescriptor, AgentPrinterSlot } from './routing-policy.js';
import { bluetoothAddressOf, normalizeBluetoothAddress, slotOfPrinter } from './routing-policy.js';
import {
  bluetoothDeviceForAddress,
  comPortForBluetoothAddress,
  resolveBluetoothDevice,
  type PrinterDiscovery,
} from './printer-discovery.js';

export type ConnectorState =
  | 'READY'
  | 'TEST_PRINT_PENDING'
  | 'NOT_PAIRED'
  | 'PAIRED_NO_PORT'
  | 'DRIVER_CLAIMED'
  | 'SLOT_OFF'
  | 'NO_DEVICE'
  | 'NOT_CONNECTED';

export type ConnectorAction = 'bluetooth-settings' | 'refresh-devices' | 'test-print' | 'printer-settings' | null;

export interface ConnectorHealth {
  slot: AgentPrinterSlot;
  state: ConnectorState;
  /** One-line reason the cashier can act on (professional English). */
  guidance: string;
  action: ConnectorAction;
  testPassed: boolean;
}

export interface TestPrintRecord {
  identity: string;
  at: string;
}
export type TestPrintRecords = Partial<Record<AgentPrinterSlot, TestPrintRecord>>;

/** Identity of the physical assignment; changing it voids the test pass. */
export function printerIdentity(printer: AgentPrinterDescriptor): string {
  if (printer.transport === 'LAN_9100') return `LAN:${printer.lanHost || ''}:${printer.lanPort || 9100}`;
  if (printer.transport === 'BLUETOOTH') {
    const mac = bluetoothAddressOf(printer);
    if (mac) return `BT:${mac}`;
    const name = (printer.deviceName || printer.bluetoothName || '').trim().toUpperCase();
    return `BT:NAME:${name}`;
  }
  return `USB:${(printer.comPort || '').toUpperCase()}`;
}

/** Identity recorded by older name-based versions, for migration only. */
function legacyPrinterIdentity(printer: AgentPrinterDescriptor): string {
  const name = (printer.deviceName || printer.bluetoothName || '').trim().toUpperCase();
  return printer.transport === 'BLUETOOTH' && name ? `BT:${name}` : '';
}

export function testPassedFor(
  printer: AgentPrinterDescriptor,
  records: TestPrintRecords | undefined,
): boolean {
  if (!records) return false;
  const identities = new Set([printerIdentity(printer), legacyPrinterIdentity(printer)].filter(Boolean));
  // Same physical printer on several slots (single-printer setup): one
  // passed test print on that printer proves every slot mapped to it,
  // so the owner is not forced to test-print the same printer 3 times.
  // A pass recorded under the legacy name identity still counts after
  // the slot migrates to its MAC address; renaming the same printer
  // does not void it, because the name is only a display label.
  return Object.values(records).some((r) => !!r && identities.has(r.identity));
}

const DRIVER_CLAIMED = /EBUSY|EACCES|EPERM|access is denied|being used by another|in use/i;

export function connectorHealth(input: {
  printer: AgentPrinterDescriptor;
  connected: boolean;
  disconnectReason: string | null;
  discovery: PrinterDiscovery | null;
  testRecords?: TestPrintRecords;
}): ConnectorHealth {
  const { printer, connected, disconnectReason, discovery } = input;
  const slot = slotOfPrinter(printer) as AgentPrinterSlot;
  const testPassed = testPassedFor(printer, input.testRecords);
  const name = (printer.deviceName || printer.bluetoothName || '').trim();

  if (printer.enabled === false) {
    // An off slot never shows a test-print pass: the check mark belongs
    // to an enabled slot that proved its own printer.
    return {
      slot, state: 'SLOT_OFF', testPassed: false, action: 'printer-settings',
      guidance: 'This slot is off. Turn it on in Printer Settings and select a printer, then run a test print.',
    };
  }
  if (printer.transport === 'BLUETOOTH') {
    const mac = bluetoothAddressOf(printer);
    if (!name && !mac) {
      return {
        slot, state: 'NO_DEVICE', testPassed, action: 'printer-settings',
        guidance: 'No Bluetooth printer is selected for this slot. Select the paired printer by name in Printer Settings.',
      };
    }
    if (discovery && !connected) {
      // A live connection is the truth: discovery can lag behind it
      // (paired device listed without its serial port while the slot
      // is printing), and a connected slot must never carry a
      // "no serial port" warning. Discovery guidance is only for a
      // slot that is not connected.
      // Identity is the MAC address. A legacy name-only slot matches by
      // name until discovery migrates it; a same-name printer with a
      // different MAC address never counts as this slot's printer.
      const device = mac
        ? bluetoothDeviceForAddress(discovery, mac)
        : resolveBluetoothDevice(discovery, {
          deviceName: name, comPort: printer.comPort,
        });
      const displayName = name || device?.name || 'Bluetooth printer';
      if (!device) {
        return {
          slot, state: 'NOT_PAIRED', testPassed, action: 'bluetooth-settings',
          guidance: `Printer "${displayName}" is not paired. Pair it in Windows Bluetooth settings, then press Refresh Devices.`,
        };
      }
      const mappedPort = mac
        ? comPortForBluetoothAddress(discovery, mac)
        : device.comPort;
      if (!mappedPort) {
        return {
          slot, state: 'PAIRED_NO_PORT', testPassed, action: 'bluetooth-settings',
          guidance: `Printer "${displayName}" is paired but Windows gave it no serial port. Remove it in Windows Bluetooth settings, pair it again, then press Refresh Devices.`,
        };
      }
      if (!connected && (printer.comPort || '').toUpperCase() !== mappedPort
        && !(disconnectReason && DRIVER_CLAIMED.test(disconnectReason))) {
        // Slot still points at an old port (the stale COM4 case): say so
        // plainly instead of "check power and range".
        return {
          slot, state: 'NOT_CONNECTED', testPassed, action: 'refresh-devices',
          guidance: `Printer "${displayName}" is paired, but this slot still points at an old connection. Press Refresh Devices and the app will reconnect it automatically.`,
        };
      }
    }
  } else if (printer.transport !== 'LAN_9100' && !printer.comPort) {
    return {
      slot, state: 'NO_DEVICE', testPassed, action: 'printer-settings',
      guidance: 'No printer is selected for this slot. Select one in Printer Settings, then run a test print.',
    };
  }
  if (!connected && disconnectReason && DRIVER_CLAIMED.test(disconnectReason)) {
    return {
      slot, state: 'DRIVER_CLAIMED', testPassed, action: 'refresh-devices',
      guidance: 'Another Windows driver or program is holding this printer. Close other printing software, then press Connect / Reconnect.',
    };
  }
  if (!connected) {
    return {
      slot, state: 'NOT_CONNECTED', testPassed, action: 'refresh-devices',
      guidance: printer.transport === 'BLUETOOTH'
        ? 'Printer is not answering. Check power and range, disconnect it from any laptop, phone or browser that may be holding it, restart the printer, then press Connect / Reconnect.'
        : 'Printer is not answering. Check power and range, then press Connect / Reconnect.',
    };
  }
  if (!testPassed) {
    return {
      slot, state: 'TEST_PRINT_PENDING', testPassed, action: 'test-print',
      guidance: 'Printer is connected. Run a test print on this slot to finish setup.',
    };
  }
  return {
    slot, state: 'READY', testPassed, action: null,
    guidance: 'Ready. Test print passed on this printer.',
  };
}

export interface SetupGate {
  complete: boolean;
  message: string;
  slots: ConnectorHealth[];
}

/**
 * Setup is complete only when at least one slot is on and every ON slot
 * is READY (connected + test print passed on its own printer).
 */
export function setupGate(slots: ConnectorHealth[]): SetupGate {
  const on = slots.filter((s) => s.state !== 'SLOT_OFF');
  if (!on.length) {
    return {
      complete: false, slots,
      message: 'Setup is not complete: no printer slot is on. Turn on a slot, select its printer, and run a test print.',
    };
  }
  const pending = on.filter((s) => s.state !== 'READY');
  if (pending.length) {
    return {
      complete: false, slots,
      message: `Setup is not complete: ${pending.length} printer slot${pending.length === 1 ? '' : 's'} still need attention. Follow the guidance on each printer card.`,
    };
  }
  return { complete: true, slots, message: 'Setup complete. Every printer slot passed its test print.' };
}

/**
 * COM numbers move when Windows re-pairs a Bluetooth printer. The MAC
 * address is the identity: each Bluetooth slot follows its own printer
 * to the port Windows now gives that address, and the display name is
 * refreshed from discovery. A legacy name-only slot migrates here: it
 * adopts the MAC address of the one printer its name (or, for a shared
 * name, its saved port) identifies. An ambiguous same-name slot is
 * left unchanged rather than guessed onto the wrong printer.
 * Returns the printers (copies) and what changed, including a pure
 * identity migration with no port move, so the caller persists it.
 */
export function remapBluetoothPorts(
  printers: AgentPrinterDescriptor[],
  discovery: PrinterDiscovery,
): {
  printers: AgentPrinterDescriptor[];
  changes: Array<{ slot: AgentPrinterSlot; name: string; from: string; to: string; bluetoothAddress: string; migrated: boolean }>;
} {
  const changes: Array<{ slot: AgentPrinterSlot; name: string; from: string; to: string; bluetoothAddress: string; migrated: boolean }> = [];
  const out = printers.map((printer) => {
    if (printer.transport !== 'BLUETOOTH') return printer;
    const savedMac = bluetoothAddressOf(printer);
    const device = resolveBluetoothDevice(discovery, {
      bluetoothAddress: savedMac,
      deviceName: printer.deviceName || printer.bluetoothName || '',
      comPort: printer.comPort,
    });
    const mac = normalizeBluetoothAddress(device?.mac) || savedMac;
    const port = (device?.comPort || '')
      || (mac ? comPortForBluetoothAddress(discovery, mac) : '');
    if (!port) {
      // Saved COM now belongs to a different MAC: never print to the
      // stale endpoint. Clear it until discovery proves the right port.
      const savedPort = (printer.comPort || '').toUpperCase();
      const portMac = normalizeBluetoothAddress(
        discovery.comPorts.find((p) => p.port === savedPort)?.mac);
      if (savedMac && savedPort && portMac && portMac !== savedMac) {
        changes.push({ slot: slotOfPrinter(printer) as AgentPrinterSlot,
          name: printer.deviceName || printer.bluetoothName || '', from: savedPort,
          to: '(none)', bluetoothAddress: savedMac, migrated: false });
        return { ...printer, comPort: '' };
      }
      return printer;
    }
    const displayName = device?.name || printer.deviceName || printer.bluetoothName || '';
    const migrated = !savedMac && !!mac;
    const next: AgentPrinterDescriptor = {
      ...printer,
      deviceName: displayName,
      bluetoothName: displayName,
      bluetoothAddress: mac,
      comPort: port || printer.comPort,
    };
    if (next.comPort === printer.comPort && next.bluetoothAddress === printer.bluetoothAddress
      && next.deviceName === printer.deviceName && next.bluetoothName === printer.bluetoothName) {
      return printer;
    }
    changes.push({
      slot: slotOfPrinter(printer) as AgentPrinterSlot,
      name: displayName,
      from: printer.comPort || '(none)',
      to: next.comPort || '(none)',
      bluetoothAddress: mac,
      migrated,
    });
    return next;
  });
  return { printers: out, changes };
}

/**
 * Field case 2026-12-21 (v1.5.0 screenshot): all three slots showed
 * "USB printer" although the owner assignment was Bluetooth
 * (Bill JP80M_02DC, Kitchen JP80M_A6CF, Kitchen 2 off). A settings
 * save whose form transport had fallen back to USB kept the hidden
 * Bluetooth name/MAC but wiped the transport identity, so the cards
 * lied and every slot reported a driver-held USB port. Restore the
 * Bluetooth identity whenever the evidence is unambiguous: the slot
 * still carries a Bluetooth MAC/name, or its saved COM port is a
 * Bluetooth serial port belonging to a paired device. Enabled state
 * and kitchen names are preserved exactly; a genuine USB slot (no
 * Bluetooth identity, non-Bluetooth port) is never touched.
 */
export function restoreBluetoothIdentity(
  printers: AgentPrinterDescriptor[],
  discovery: PrinterDiscovery | null,
): { printers: AgentPrinterDescriptor[]; changes: Array<{ slot: AgentPrinterSlot; name: string }> } {
  const changes: Array<{ slot: AgentPrinterSlot; name: string }> = [];
  const out = printers.map((printer) => {
    if (printer.transport === 'BLUETOOTH' || printer.transport === 'LAN_9100') return printer;
    const mac = bluetoothAddressOf(printer);
    const name = (printer.bluetoothName || printer.deviceName || '').trim();
    const port = (printer.comPort || '').toUpperCase();
    const btPort = discovery?.comPorts.find(
      (p) => p.port === port && p.kind === 'BLUETOOTH' && p.mac !== '000000000000',
    );
    const device = discovery ? resolveBluetoothDevice(discovery, {
      bluetoothAddress: mac || btPort?.mac || '',
      deviceName: name || btPort?.bluetoothName || '',
      comPort: port,
    }) : undefined;
    if (!mac && !name && !btPort) return printer;
    if (!device && !mac && !printer.bluetoothName && !btPort) return printer;
    const displayName = device?.name || name || btPort?.bluetoothName || '';
    const next: AgentPrinterDescriptor = {
      ...printer,
      transport: 'BLUETOOTH',
      deviceName: displayName,
      bluetoothName: displayName,
      bluetoothAddress: normalizeBluetoothAddress(device?.mac) || mac
        || normalizeBluetoothAddress(btPort?.mac),
      comPort: device?.comPort || port,
    };
    changes.push({ slot: slotOfPrinter(printer) as AgentPrinterSlot, name: displayName });
    return next;
  });
  return { printers: out, changes };
}

/** Professional English for a disconnect reason; internal codes are
 *  never displayed. */
export function humanDisconnectReason(reason: string | null | undefined): string {
  const s = String(reason || '');
  if (!s) return 'no response from the printer';
  if (s.startsWith('PORT_UNAVAILABLE')) return 'the saved printer port is not available on this computer';
  if (s === 'COM_PORT_NOT_CONFIGURED') return 'no printer port is saved for this slot';
  if (s === 'CONNECTING') return 'the printer is still connecting';
  if (s === 'SLOT_OFF') return 'this slot is turned off';
  if (s.startsWith('LAN_9100')) return 'the network printer did not answer';
  if (/^[A-Z][A-Z0-9_]+(:.*)?$/.test(s)) return 'the printer is not answering';
  // Raw OS/driver messages can carry internal codes, paths and IP
  // addresses; those never belong on the cashier screen.
  if (/\bE[A-Z]{3,}\b|\\\\|\/dev\/|\b\d{1,3}(\.\d{1,3}){3}\b|COM[0-9]+/i.test(s)) {
    return 'the printer is not answering';
  }
  return s;
}

export interface BluetoothSetupPlan {
  needed: boolean;
  devices: string[];
  message: string;
  slots: Array<{ slot: AgentPrinterSlot; enabled: boolean; transport: 'BLUETOOTH'; deviceName: string; bluetoothAddress: string; comPort: string; kitchenName: string }>;
}

/**
 * One-click Bluetooth setup (field case, 2026-12-21): slots stuck on
 * an old USB COM port while the paired Bluetooth printers are
 * already available.
 * "Needed" (which also drives the automatic stale-slot repair) is strict:
 * paired Bluetooth printers exist, no enabled slot uses one of them, and
 * NO enabled slot is connected at all. One slot merely being off while
 * another prints must never trigger a repair that reassigns the owner's
 * USB/LAN slots to Bluetooth. The manual button passes no connection
 * state, so the owner can still run setup deliberately at any time.
 * The plan assigns by MAC address: one printer -> every slot
 * (single-printer setup); two or more -> Bill first, Kitchen 1 second,
 * Kitchen 2 third when a third real printer exists. Two printers that
 * share one display name are still two devices here. Slots the owner
 * already set to a paired Bluetooth printer keep that exact printer
 * (matched by MAC address, never swapped),
 * and owner kitchen names are preserved. Owner can change everything
 * afterwards in Printer Settings; nothing is hard-fixed.
 */
export function planBluetoothSetup(
  printers: AgentPrinterDescriptor[],
  discovery: PrinterDiscovery | null,
  connectedBySlot: Partial<Record<AgentPrinterSlot, boolean>>,
): BluetoothSetupPlan {
  const seen = new Set<string>();
  const rank = (n: string) => (/^JP\d/i.test(n) ? 0 : /thermal|pos|receipt/i.test(n) ? 1 : 2);
  const pairedAll = (discovery?.bluetoothDevices || [])
    .filter((d) => {
      // One entry per physical printer: MAC address first, port second.
      const key = normalizeBluetoothAddress(d.mac) || d.comPort;
      return !!d.comPort && !seen.has(key) && seen.add(key);
    })
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name)
      || String(a.mac || '').localeCompare(String(b.mac || '')));
  // Real POS printers first (JP80M Bill/Kitchen); a third paired device
  // such as "micro-printer" must not take a slot while real printers
  // exist. It is only used when it is the only paired device.
  const realPrinters = pairedAll.filter((d) => rank(d.name) < 2);
  const paired = realPrinters.length ? realPrinters : pairedAll;
  // Display labels; a shared name gets its MAC suffix so the two
  // printers remain distinguishable on screen.
  const devices = paired.map((d) => {
    const mac = normalizeBluetoothAddress(d.mac);
    const shared = paired.filter((x) => x.name.toUpperCase() === d.name.toUpperCase()).length > 1;
    return shared && mac ? `${d.name} (${mac.slice(-4)})` : d.name;
  });
  const enabled = printers.filter((p) => p.enabled !== false);
  const nameOf = (p: AgentPrinterDescriptor) => (p.deviceName || p.bluetoothName || '').trim();
  const usesPairedBluetooth = enabled.some(
    (p) => p.transport === 'BLUETOOTH' && !!resolveBluetoothDevice(
      discovery as PrinterDiscovery,
      { bluetoothAddress: bluetoothAddressOf(p), deviceName: nameOf(p), comPort: p.comPort },
    ) && paired.some((d) => {
      const mac = normalizeBluetoothAddress(d.mac);
      const slotMac = bluetoothAddressOf(p);
      return slotMac ? mac === slotMac : d.name.toUpperCase() === nameOf(p).toUpperCase();
    }),
  );
  const anyConnected = enabled.some((p) => {
    const slot = slotOfPrinter(p);
    return slot ? connectedBySlot[slot] === true : false;
  });
  const needed = paired.length > 0 && enabled.length > 0 && !usesPairedBluetooth && !anyConnected;

  const bySlot = new Map<AgentPrinterSlot, AgentPrinterDescriptor>();
  for (const p of printers) {
    const slot = slotOfPrinter(p);
    if (slot && !bySlot.has(slot)) bySlot.set(slot, p);
  }
  const mk = (slot: AgentPrinterSlot, dev: { name: string; comPort: string; mac?: string } | null, on: boolean) => ({
    slot, enabled: on, transport: 'BLUETOOTH' as const,
    deviceName: dev?.name || '', bluetoothAddress: normalizeBluetoothAddress(dev?.mac),
    comPort: dev?.comPort || '',
    kitchenName: slot === 'BILL' ? '' : ((bySlot.get(slot)?.kitchenName || '').trim() || (slot === 'KOT1' ? 'Kitchen 1' : 'Kitchen 2')),
  });

  let slots: BluetoothSetupPlan['slots'];
  if (paired.length === 1) {
    // Single-printer setup: the one printer serves all three slots.
    slots = [mk('BILL', paired[0], true), mk('KOT1', paired[0], true), mk('KOT2', paired[0], true)];
  } else {
    const pool = [...paired];
    const assigned = new Map<AgentPrinterSlot, { name: string; comPort: string; mac?: string }>();
    // Preserve owner assignments: match the exact printer by MAC
    // address, falling back to the legacy name/port resolution.
    for (const slot of ['BILL', 'KOT1', 'KOT2'] as AgentPrinterSlot[]) {
      const p = bySlot.get(slot);
      if (!p || p.enabled === false || p.transport !== 'BLUETOOTH') continue;
      const resolved = discovery ? resolveBluetoothDevice(discovery, {
        bluetoothAddress: bluetoothAddressOf(p), deviceName: nameOf(p), comPort: p.comPort,
      }) : undefined;
      const dev = resolved && paired.includes(resolved) ? resolved : undefined;
      if (dev) {
        assigned.set(slot, dev);
        const i = pool.indexOf(dev);
        if (i >= 0) pool.splice(i, 1);
      }
    }
    slots = (['BILL', 'KOT1', 'KOT2'] as AgentPrinterSlot[]).map((slot) => {
      const kept = assigned.get(slot);
      if (kept) return mk(slot, kept, true);
      const p = bySlot.get(slot);
      if (p && p.enabled === false) return mk(slot, null, false);
      const dev = pool.shift() || null;
      return mk(slot, dev, !!dev);
    });
  }
  return {
    needed, devices, slots,
    message: needed
      ? `${devices.length} paired Bluetooth printer${devices.length === 1 ? '' : 's'} found (${devices.join(', ')}), but the slots are still set to an old connection. Press "Set Up Bluetooth Printers" and the app will assign them automatically.`
      : '',
  };
}
