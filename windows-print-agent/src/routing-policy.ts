/**
 * Windows Print Agent — Owner-Set Printer Assignment + Printer Fallback
 * Publisher: Rektrs (Private) Limited
 *
 * Owner ruling 2026-12-18: no hard lock. The owner sets every printer slot
 * (Bill, Kitchen 1 KOT, Kitchen 2 KOT) in the desktop application: connection
 * type USB / Bluetooth / LAN and the device/COM/IP. Whatever the owner saves
 * is what runs, across refresh and restart. The only warning is when the
 * same device is assigned to two slots.
 *
 * Owner order 2026-12-18 18:46 PKT — Printer Fallback (default ON, GUI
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
  bluetoothName?: string;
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

/** Physical-device identity, so fallback never "falls back" to the same device via another slot. */
export function printerDeviceKey(printer: AgentPrinterDescriptor): string {
  if (printer.transport === 'LAN_9100') {
    return `LAN:${(printer.lanHost || '').trim()}:${printer.lanPort || 9100}`;
  }
  return `COM:${(printer.comPort || '').trim().toUpperCase()}`;
}

/** Human label used in jobs, logs and the application window, e.g. "Kitchen 1 KOT Printer (Bluetooth JP80M_A6CF COM5)". */
export function describePrinter(printer: AgentPrinterDescriptor): string {
  if (printer.transport === 'LAN_9100') {
    return `${printer.displayName} (LAN ${printer.lanHost || ''}:${printer.lanPort || 9100})`;
  }
  if (printer.transport === 'BLUETOOTH') {
    const name = printer.bluetoothName || printer.deviceName || 'Bluetooth';
    return `${printer.displayName} (Bluetooth ${name}${printer.comPort ? ` ${printer.comPort}` : ''})`;
  }
  return `${printer.displayName} (USB${printer.comPort ? ` ${printer.comPort}` : ''})`;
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

export function validateAgentPrinterBinding(
  printer: AgentPrinterDescriptor
): { ok: true } | { ok: false; error: string; message: string } {
  if (printer.enabled === false) return { ok: true };
  if (!slotOfPrinter(printer)) {
    return { ok: false, error: 'SLOT_NOT_SET', message: `Printer "${printer.displayName}" has no slot (Bill / Kitchen 1 KOT / Kitchen 2 KOT).` };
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
  if (!printer.comPort || !/^COM[0-9]+$/i.test(printer.comPort.trim())) {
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
      const sameDevice =
        (printerDeviceKey(a) !== 'COM:' && printerDeviceKey(a) === printerDeviceKey(b)) ||
        (!!a.bluetoothName && !!b.bluetoothName &&
          a.bluetoothName.trim().toUpperCase() === b.bluetoothName.trim().toUpperCase());
      if (sameDevice) {
        warnings.push(
          `Warning: the same device is assigned to ${a.displayName} and ${b.displayName}. Both will print on that one printer.`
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
  // attempt (owner order 2026-12-18 18:46 PKT, fallback ON in settings).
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
