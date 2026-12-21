/**
 * Windows Print Agent — Owner-Set Printer Assignment + Printer Fallback
 * Publisher: Rektrs (Private) Limited
 *
 * Design rule (2026-12-18): no hard lock. The owner sets every printer slot
 * (Bill, Kitchen 1 KOT, Kitchen 2 KOT) in the desktop application: connection
 * type USB / Bluetooth / LAN and the device/COM/IP. Whatever the owner saves
 * is what runs, across refresh and restart. The only warning is when the
 * same device is assigned to two slots.
 *
 * Printer Fallback (default ON, GUI
 * ON/OFF setting, saved): a job first tries the printer the owner set on
 * its slot. If that printer is off / not found / cannot be opened before
 * any byte is sent, the job prints on another available printer instead —
 * a Bill may print on the Bluetooth printer and a KOT may print on the USB
 * printer. The job, the log and the application window always show which
 * printer actually printed and whether fallback was used. With fallback
 * OFF the old behaviour returns: the job waits in queue for its own slot.
 *
 * Duplicate protection: fallback is allowed only when the first printer
 * provably received nothing (NOT_SENT). If a write may have partially
 * printed (UNKNOWN outcome) the job is never resent in full to another
 * printer; it stays UNKNOWN for the operator to verify on paper.
 *
 * LAN 9100 stays private-LAN only (never public/WAN) for safety.
 */

export type AgentDocumentType = 'BILL' | 'PRE_BILL' | 'Z_REPORT' | 'DOCUMENT' | 'KOT';
export type AgentTransportType = 'USB' | 'COM' | 'BLUETOOTH' | 'LAN_9100';
export type AgentDevicePurpose =
  | 'BILL_DOCUMENT'
  | 'KOT_KITCHEN'
  | 'KOT_KITCHEN_1'
  | 'KOT_KITCHEN_2'
  | 'AUXILIARY';
export type AgentPrinterSlot = 'BILL' | 'KOT1' | 'KOT2';

export interface AgentPrinterDescriptor {
  stableHardwareId: string;
  displayName: string;
  transport: AgentTransportType;
  purpose: AgentDevicePurpose;
  slot?: AgentPrinterSlot;
  enabled?: boolean;
  deviceName?: string;
  /** Display label only; never used as the slot identity. */
  bluetoothName?: string;
  /**
   * Primary Bluetooth identity: the paired device MAC address as 12
   * uppercase hex digits. Two printers may share one display name, so
   * slots, duplicate checks and port resolution key on this address.
   */
  bluetoothAddress?: string;
  comPort?: string;
  lanHost?: string;
  lanPort?: number;
  kitchenId?: string;
  kitchenName?: string;
}

export function slotOfPrinter(printer: AgentPrinterDescriptor): AgentPrinterSlot | null {
  if (printer.slot) return printer.slot;
  if (printer.purpose === 'BILL_DOCUMENT') return 'BILL';
  if (printer.purpose === 'KOT_KITCHEN_2') return 'KOT2';
  if (printer.purpose === 'KOT_KITCHEN' || printer.purpose === 'KOT_KITCHEN_1') return 'KOT1';
  return null;
}

export function purposeForSlot(slot: AgentPrinterSlot): AgentDevicePurpose {
  if (slot === 'BILL') return 'BILL_DOCUMENT';
  if (slot === 'KOT2') return 'KOT_KITCHEN_2';
  return 'KOT_KITCHEN_1';
}

/**
 * Slot preference order for a document: the owner-assigned slot first,
 * then the other slots as fallback (only used when Printer Fallback is
 * ON). For KOT the kitchen-matched kitchen slot is moved to the front by
 * the transport manager; Kitchen 1 is the default kitchen.
 */
export function slotPreferenceOrder(documentType: AgentDocumentType): AgentPrinterSlot[] {
  return documentType === 'KOT' ? ['KOT1', 'KOT2', 'BILL'] : ['BILL', 'KOT1', 'KOT2'];
}

/** Normalise a Bluetooth MAC address to 12 uppercase hex digits ('' when invalid). */
export function normalizeBluetoothAddress(raw: string | undefined | null): string {
  const hex = String(raw || '').toUpperCase().replace(/[^0-9A-F]/g, '');
  return /^[0-9A-F]{12}$/.test(hex) && hex !== '000000000000' ? hex : '';
}

/** The slot's Bluetooth MAC identity, or '' for a legacy name-only config. */
export function bluetoothAddressOf(printer: AgentPrinterDescriptor): string {
  return printer.transport === 'BLUETOOTH' ? normalizeBluetoothAddress(printer.bluetoothAddress) : '';
}

/**
 * Physical-device identity, so fallback never "falls back" to the same
 * device via another slot. A Bluetooth slot is identified by MAC
 * address; the COM port is only the current endpoint for that device
 * and the display name is never an identity. Legacy name-only slots
 * (not yet migrated) fall back to their COM endpoint until discovery
 * can attach the MAC address.
 */
export function printerDeviceKey(printer: AgentPrinterDescriptor): string {
  const mac = bluetoothAddressOf(printer);
  if (mac) return `BT:${mac}`;
  return printerEndpointKey(printer);
}

/**
 * Current connection endpoint. Writes serialise per endpoint, so two
 * slots that temporarily point at one COM port can never interleave
 * bytes even when their MAC identities differ.
 */
export function printerEndpointKey(printer: AgentPrinterDescriptor): string {
  if (printer.transport === 'LAN_9100') {
    return `LAN:${(printer.lanHost || '').trim()}:${printer.lanPort || 9100}`;
  }
  return `COM:${(printer.comPort || '').trim().toUpperCase()}`;
}

/**
 * Human label used in jobs, logs and the application window, e.g.
 * "Kitchen 1 KOT Printer (Bluetooth JP80M_A6CF MAC AABBCCDDEE02 COM6)".
 * The Bluetooth MAC address is part of the label on purpose: two
 * printers can share one display name, so the audit log must carry the
 * MAC identity of the printer that actually printed, not only a name
 * and a COM port that Windows may reassign to another printer.
 */
export function describePrinter(printer: AgentPrinterDescriptor): string {
  if (printer.transport === 'LAN_9100') {
    return `${printer.displayName} (LAN ${printer.lanHost || ''}:${printer.lanPort || 9100})`;
  }
  if (printer.transport === 'BLUETOOTH') {
    const name = printer.bluetoothName || printer.deviceName || 'Bluetooth';
    const mac = bluetoothAddressOf(printer);
    return `${printer.displayName} (Bluetooth ${name}${mac ? ` MAC ${mac}` : ''}${printer.comPort ? ` ${printer.comPort}` : ''})`;
  }
  return `${printer.displayName} (USB${printer.comPort ? ` ${printer.comPort}` : ''})`;
}

/**
 * True for a Bluetooth slot that still has no MAC identity (legacy
 * name/COM-only config not yet migrated by discovery). Such a slot is
 * identified only by its current COM endpoint, so a Windows port swap
 * can silently point it at the other printer; callers surface this so
 * the owner/discovery migration can attach the MAC address.
 */
export function bluetoothIdentityMissing(printer: AgentPrinterDescriptor): boolean {
  return printer.transport === 'BLUETOOTH' && !bluetoothAddressOf(printer);
}

/** True when two slots currently reach the printer through one endpoint. */
export function samePhysicalEndpoint(a: AgentPrinterDescriptor, b: AgentPrinterDescriptor): boolean {
  const key = printerEndpointKey(a);
  return key !== 'COM:' && key !== 'LAN::9100' && key === printerEndpointKey(b);
}

export function isPrivateIpv4Address(host: string): boolean {
  const h = host.trim();
  if (h === '127.0.0.1' || h === 'localhost') return true;
  // Plain decimal octets only: Number() would also accept hex
  // ("0xC0.168.1.1") and leading-zero forms that a resolver may read
  // differently, which must never slip past the private-LAN guard.
  const rawParts = h.split('.');
  if (rawParts.length !== 4 || rawParts.some((p) => !/^(0|[1-9][0-9]{0,2})$/.test(p))) {
    return false;
  }
  const parts = rawParts.map((p) => Number(p));
  if (parts.some((n) => n > 255)) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

const TRANSPORTS: ReadonlySet<string> = new Set(['USB', 'COM', 'BLUETOOTH', 'LAN_9100']);
const PURPOSES: ReadonlySet<string> = new Set([
  'BILL_DOCUMENT', 'KOT_KITCHEN', 'KOT_KITCHEN_1', 'KOT_KITCHEN_2', 'AUXILIARY',
]);
const SLOTS: ReadonlySet<string> = new Set(['BILL', 'KOT1', 'KOT2']);

export function validateAgentPrinterBinding(
  printer: AgentPrinterDescriptor
): { ok: true } | { ok: false; error: string; message: string } {
  // Identity fields are validated even for a disabled slot: a blank or
  // duplicated stableHardwareId would alias two slots onto one status /
  // connection record, and an unknown transport/purpose/slot value must
  // never fall through into the COM branch by accident.
  if (!printer || typeof printer !== 'object') {
    return { ok: false, error: 'PRINTER_DESCRIPTOR_INVALID', message: 'Printer setting is missing.' };
  }
  if (!String(printer.stableHardwareId || '').trim()) {
    return { ok: false, error: 'PRINTER_ID_NOT_SET', message: 'Printer setting has no stable identity.' };
  }
  if (!String(printer.displayName || '').trim()) {
    return { ok: false, error: 'PRINTER_NAME_NOT_SET', message: 'Printer setting has no display name.' };
  }
  if (!TRANSPORTS.has(printer.transport)) {
    return { ok: false, error: 'TRANSPORT_INVALID', message: `Printer "${printer.displayName}" has an unknown connection type.` };
  }
  if (!PURPOSES.has(printer.purpose)) {
    return { ok: false, error: 'PURPOSE_INVALID', message: `Printer "${printer.displayName}" has an unknown purpose.` };
  }
  if (printer.slot !== undefined && !SLOTS.has(printer.slot)) {
    return { ok: false, error: 'SLOT_INVALID', message: `Printer "${printer.displayName}" has an unknown slot.` };
  }
  if (printer.enabled === false) return { ok: true };
  if (!slotOfPrinter(printer)) {
    return { ok: false, error: 'SLOT_NOT_SET', message: `Printer "${printer.displayName}" has no slot (Bill / Kitchen 1 KOT / Kitchen 2 KOT).` };
  }
  // A Bluetooth MAC address that is present but malformed must fail
  // loudly. Silently ignoring it would drop the slot back to COM-port
  // identity, and a later Windows port swap could then print on the
  // other printer while every record claims this one.
  if (printer.transport === 'BLUETOOTH'
    && String(printer.bluetoothAddress || '').trim()
    && !normalizeBluetoothAddress(printer.bluetoothAddress)) {
    return {
      ok: false,
      error: 'BLUETOOTH_ADDRESS_INVALID',
      message: `Bluetooth address saved for "${printer.displayName}" is not a valid device address. Select the paired printer again from the dropdown.`,
    };
  }
  if (printer.transport === 'LAN_9100') {
    if (!printer.lanHost || !isPrivateIpv4Address(printer.lanHost)) {
      return {
        ok: false,
        error: 'LAN_IP_NOT_PRIVATE',
        message: 'LAN printer IP must be a private local network address (for example 192.168.1.60). Never expose or dial 9100 over the internet.',
      };
    }
    if (printer.lanPort !== undefined && (!Number.isInteger(printer.lanPort) || printer.lanPort < 1 || printer.lanPort > 65535)) {
      return { ok: false, error: 'LAN_PORT_INVALID', message: 'LAN printer port must be between 1 and 65535 (usually 9100).' };
    }
    return { ok: true };
  }
  // USB / COM / Bluetooth all reach the printer through a Windows COM port.
  const comMatch = /^COM([0-9]+)$/i.exec(String(printer.comPort || '').trim());
  const comNumber = comMatch ? Number(comMatch[1]) : 0;
  if (!comMatch || comNumber < 1 || comNumber > 256) {
    return {
      ok: false,
      error: 'COM_PORT_NOT_SET',
      message: `Select a printer for "${printer.displayName}" from the dropdown (${printer.transport === 'BLUETOOTH' ? 'choose the paired Bluetooth printer by name' : 'choose a USB printer detected on this computer'}), or choose Select Automatically.`,
    };
  }
  return { ok: true };
}

/** Same physical device on two slots: warning only, owner may still save. */
export function duplicateDeviceWarnings(printers: AgentPrinterDescriptor[]): string[] {
  const warnings: string[] = [];
  const active = printers.filter((p) => p.enabled !== false && slotOfPrinter(p));
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      const macA = bluetoothAddressOf(a);
      const macB = bluetoothAddressOf(b);
      // Same display name with different MAC addresses is two different
      // printers and must not warn. The name comparison only remains
      // for legacy slots that carry no MAC address yet.
      const sameDevice =
        (printerDeviceKey(a) !== 'COM:' && printerDeviceKey(a) === printerDeviceKey(b)) ||
        (!macA && !macB && !!a.bluetoothName && !!b.bluetoothName &&
          a.bluetoothName.trim().toUpperCase() === b.bluetoothName.trim().toUpperCase());
      if (sameDevice) {
        warnings.push(
          `Warning: the same device is assigned to ${a.displayName} and ${b.displayName}. Both will print on that one printer.`
        );
      } else if (samePhysicalEndpoint(a, b)) {
        // Different MAC identities but one COM/LAN endpoint: bytes for
        // both slots physically reach the same printer, so records
        // would claim the wrong printer printed. Warn at save time;
        // routing also refuses to use the second slot as a fallback
        // for the first while both point at one endpoint.
        warnings.push(
          `Warning: ${a.displayName} and ${b.displayName} are set to different printers but the same connection (${printerEndpointKey(a).replace(/^(COM|LAN):/, '')}). Both slots will reach that one printer. Select each printer again so its own connection is saved.`
        );
      }
    }
  }
  return warnings;
}

export function validateAgentRouteForJob(
  documentType: AgentDocumentType,
  printer: AgentPrinterDescriptor,
  options?: { fallbackEnabled?: boolean; isFallback?: boolean }
): { ok: true } | { ok: false; error: string; message: string } {
  const binding = validateAgentPrinterBinding(printer);
  if (!binding.ok) return binding;
  if (printer.enabled === false) {
    return { ok: false, error: 'SLOT_DISABLED', message: `Printer slot "${printer.displayName}" is turned off.` };
  }
  const slot = slotOfPrinter(printer);
  const onOwnerSlot = documentType === 'KOT' ? slot === 'KOT1' || slot === 'KOT2' : slot === 'BILL';
  if (onOwnerSlot) return { ok: true };
  // Cross-slot printing is allowed only as an explicit Printer Fallback
  // attempt (Printer Fallback ON in settings).
  if (options?.fallbackEnabled && options?.isFallback) return { ok: true };
  if (documentType === 'KOT') {
    return {
      ok: false,
      error: 'KOT_SLOT_MISMATCH',
      message: `KOT prints on the Kitchen KOT slot the owner assigned, not on "${printer.displayName}" (Printer Fallback is off).`,
    };
  }
  return {
    ok: false,
    error: 'BILL_SLOT_MISMATCH',
    message: `${documentType} prints on the Bill slot the owner assigned, not on "${printer.displayName}" (Printer Fallback is off).`,
  };
}
