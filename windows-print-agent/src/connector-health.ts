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
  const slot = slotOfPrinter(printer);
  if (!slot || !records?.[slot]) return false;
  return records[slot]!.identity === printerIdentity(printer);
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
