/**
 * ZillBill Print Agent — Connector Health (P05, 2026-12-19)
 * Publisher: Rektrs (Private) Limited
 *
 * Connector sakhti: har slot ki halat ek line wajah + guide ke sath.
 * - Bluetooth pair na ho / port na mile / driver claim kare / slot off
 *   ho — wajah screen par saaf, khamoshi se Not Connected nahi.
 * - COM badle to Bluetooth naam se khud dobara pehchan (remap).
 * - Test-print gate: setup tab mukammal jab har ON slot ka test print
 *   usi printer par pass ho (fallback print gate pass nahi karta).
 *   SLOT_OFF wala masla (enroll ho gaya, kuch print nahi) dobara nahi.
 */
import type { AgentPrinterDescriptor, AgentPrinterSlot } from './routing-policy.js';
import { slotOfPrinter } from './routing-policy.js';
import { comPortForBluetoothName, type PrinterDiscovery } from './printer-discovery.js';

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
  const name = (printer.deviceName || printer.bluetoothName || '').trim().toUpperCase();
  if (printer.transport === 'LAN_9100') return `LAN:${printer.lanHost || ''}:${printer.lanPort || 9100}`;
  if (printer.transport === 'BLUETOOTH') return `BT:${name}`;
  return `USB:${(printer.comPort || '').toUpperCase()}`;
}

export function testPassedFor(
  printer: AgentPrinterDescriptor,
  records: TestPrintRecords | undefined,
): boolean {
  if (!records) return false;
  const identity = printerIdentity(printer);
  // Same physical printer on several slots (single-printer setup): one
  // passed test print on that printer proves every slot mapped to it,
  // so the owner is not forced to test-print the same printer 3 times.
  return Object.values(records).some((r) => r?.identity === identity);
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
    return {
      slot, state: 'SLOT_OFF', testPassed, action: 'printer-settings',
      guidance: 'This slot is off. Turn it on in Printer Settings and select a printer, then run a test print.',
    };
  }
  if (printer.transport === 'BLUETOOTH') {
    if (!name) {
      return {
        slot, state: 'NO_DEVICE', testPassed, action: 'printer-settings',
        guidance: 'No Bluetooth printer is selected for this slot. Select the paired printer by name in Printer Settings.',
      };
    }
    if (discovery) {
      const paired = discovery.bluetoothDevices.some(
        (d) => d.name.toUpperCase() === name.toUpperCase(),
      );
      if (!paired) {
        return {
          slot, state: 'NOT_PAIRED', testPassed, action: 'bluetooth-settings',
          guidance: `Printer "${name}" is not paired. Pair it in Windows Bluetooth settings, then press Refresh Devices.`,
        };
      }
      if (!comPortForBluetoothName(discovery, name)) {
        return {
          slot, state: 'PAIRED_NO_PORT', testPassed, action: 'bluetooth-settings',
          guidance: `Printer "${name}" is paired but Windows gave it no serial port. Remove it in Windows Bluetooth settings, pair it again, then press Refresh Devices.`,
        };
      }
      const mappedPort = comPortForBluetoothName(discovery, name);
      if (!connected && mappedPort && (printer.comPort || '').toUpperCase() !== mappedPort
        && !(disconnectReason && DRIVER_CLAIMED.test(disconnectReason))) {
        // Slot still points at an old port (the stale COM4 case): say so
        // plainly instead of "check power and range".
        return {
          slot, state: 'NOT_CONNECTED', testPassed, action: 'refresh-devices',
          guidance: `Printer "${name}" is paired, but this slot still points at an old connection. Press Refresh Devices and the app will reconnect it by name.`,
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
      guidance: 'Printer is not answering. Check power and range, then press Connect / Reconnect.',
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
 * COM numbers move when Windows re-pairs a Bluetooth printer. The NAME is
 * the identity: remap each Bluetooth slot to the port Windows now gives
 * that name. Returns the printers (copies) and what changed.
 */
export function remapBluetoothPorts(
  printers: AgentPrinterDescriptor[],
  discovery: PrinterDiscovery,
): { printers: AgentPrinterDescriptor[]; changes: Array<{ slot: AgentPrinterSlot; name: string; from: string; to: string }> } {
  const changes: Array<{ slot: AgentPrinterSlot; name: string; from: string; to: string }> = [];
  const out = printers.map((printer) => {
    if (printer.transport !== 'BLUETOOTH') return printer;
    const name = (printer.deviceName || printer.bluetoothName || '').trim();
    if (!name) return printer;
    const port = comPortForBluetoothName(discovery, name);
    if (!port || port === (printer.comPort || '').toUpperCase()) return printer;
    const slot = slotOfPrinter(printer) as AgentPrinterSlot;
    changes.push({ slot, name, from: printer.comPort || '(none)', to: port });
    return { ...printer, comPort: port };
  });
  return { printers: out, changes };
}

/** Professional English for a disconnect reason; internal codes never show. */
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
  slots: Array<{ slot: AgentPrinterSlot; enabled: boolean; transport: 'BLUETOOTH'; deviceName: string; comPort: string; kitchenName: string }>;
}

/**
 * One-click Bluetooth setup (Assad screenshot 2026-12-21): slots stuck on
 * an old USB COM port while the paired Bluetooth printers are right there.
 * "Needed" (which also drives the automatic stale-slot repair) is strict:
 * paired Bluetooth printers exist, no enabled slot uses one by name, and
 * NO enabled slot is connected at all. One slot merely being off while
 * another prints must never trigger a repair that reassigns the owner's
 * USB/LAN slots to Bluetooth. The manual button passes no connection
 * state, so the owner can still run setup deliberately at any time.
 * The plan assigns by name: one printer -> every slot (single-printer
 * setup); two or more -> Bill first, Kitchen 1 second, Kitchen 2 third
 * when a third real printer exists. Slots the owner already set to a
 * paired Bluetooth printer by name keep that printer (never swapped),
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
    .filter((d) => d.comPort && !seen.has(d.comPort) && seen.add(d.comPort))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  // Real POS printers first (JP80M Bill/Kitchen); a third paired device
  // such as "micro-printer" must not take a slot while real printers
  // exist. It is only used when it is the only paired device.
  const realPrinters = pairedAll.filter((d) => rank(d.name) < 2);
  const paired = realPrinters.length ? realPrinters : pairedAll;
  const devices = paired.map((d) => d.name);
  const enabled = printers.filter((p) => p.enabled !== false);
  const nameOf = (p: AgentPrinterDescriptor) => (p.deviceName || p.bluetoothName || '').trim();
  const usesBluetoothByName = enabled.some(
    (p) => p.transport === 'BLUETOOTH'
      && devices.some((n) => n.toUpperCase() === nameOf(p).toUpperCase()),
  );
  const anyConnected = enabled.some((p) => {
    const slot = slotOfPrinter(p);
    return slot ? connectedBySlot[slot] === true : false;
  });
  const needed = paired.length > 0 && enabled.length > 0 && !usesBluetoothByName && !anyConnected;

  const bySlot = new Map<AgentPrinterSlot, AgentPrinterDescriptor>();
  for (const p of printers) {
    const slot = slotOfPrinter(p);
    if (slot && !bySlot.has(slot)) bySlot.set(slot, p);
  }
  const mk = (slot: AgentPrinterSlot, dev: { name: string; comPort: string } | null, on: boolean) => ({
    slot, enabled: on, transport: 'BLUETOOTH' as const,
    deviceName: dev?.name || '', comPort: dev?.comPort || '',
    kitchenName: slot === 'BILL' ? '' : ((bySlot.get(slot)?.kitchenName || '').trim() || (slot === 'KOT1' ? 'Kitchen 1' : 'Kitchen 2')),
  });

  let slots: BluetoothSetupPlan['slots'];
  if (paired.length === 1) {
    // Single-printer sahulat: the one printer serves all three slots.
    slots = [mk('BILL', paired[0], true), mk('KOT1', paired[0], true), mk('KOT2', paired[0], true)];
  } else {
    const pool = [...paired];
    const assigned = new Map<AgentPrinterSlot, { name: string; comPort: string }>();
    // Preserve owner assignments that already name a paired printer.
    for (const slot of ['BILL', 'KOT1', 'KOT2'] as AgentPrinterSlot[]) {
      const p = bySlot.get(slot);
      if (!p || p.enabled === false || p.transport !== 'BLUETOOTH') continue;
      const dev = paired.find((d) => d.name.toUpperCase() === nameOf(p).toUpperCase());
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
      ? `${devices.length} paired Bluetooth printer${devices.length === 1 ? '' : 's'} found (${devices.join(', ')}), but the slots are still set to an old connection. Press "Set Up Bluetooth Printers" and the app will assign them by name.`
      : '',
  };
}
