/**
 * Windows Print Agent — Routing Policy
 * Publisher: Rektrs (Private) Limited
 *
 * Owner 2026-12-18: koi hard lock nahi. Owner-set primary printer
 * pehle (bill/Z/documents aam tor par USB/COM, KOT kitchen ka
 * admin-saved Bluetooth printer). Printer fallback ON (default,
 * Hardware setting, cloud config se ata hai) ho to primary band/na
 * mile par doosra available printer (Bluetooth/USB/LAN) print karta
 * hai. OFF ho to purana sakht rule. OS/PDF dialog kabhi nahi.
 * - LAN 9100 -> Private RFC1918 subnet only (never public/WAN TCP 9100).
 */

export type AgentDocumentType = 'BILL' | 'PRE_BILL' | 'Z_REPORT' | 'DOCUMENT' | 'KOT';
export type AgentTransportType = 'USB' | 'COM' | 'BLUETOOTH' | 'LAN_9100';
export type AgentDevicePurpose = 'BILL_DOCUMENT' | 'KOT_KITCHEN' | 'AUXILIARY';

/** Legacy default kitchen printer name; admin-saved naam authoritative hai. */
export const AUTHORIZED_KOT_BLUETOOTH_NAME = 'JP80M_A6CF';
export const FORBIDDEN_KOT_BLUETOOTH_NAMES = new Set<string>();

export interface AgentPrinterDescriptor {
  stableHardwareId: string;
  displayName: string;
  transport: AgentTransportType;
  purpose: AgentDevicePurpose;
  bluetoothName?: string;
  bluetoothAddress?: string;
  comPort?: string;
  lanHost?: string;
  lanPort?: number;
}

export function isPrivateIpv4Address(host: string): boolean {
  const h = host.trim();
  if (h === '127.0.0.1' || h === 'localhost') return true;
  const parts = h.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

export function validateAgentPrinterBinding(
  printer: AgentPrinterDescriptor,
  opts?: { fallbackEnabled?: boolean }
): { ok: true } | { ok: false; error: string; message: string } {
  const fallbackOn = opts?.fallbackEnabled !== false;
  const btUpper = String(printer.bluetoothName || '').trim().toUpperCase();

  if (printer.transport === 'LAN_9100') {
    if (!printer.lanHost || !isPrivateIpv4Address(printer.lanHost)) {
      return {
        ok: false,
        error: 'WAN_9100_FORBIDDEN',
        message: 'TCP 9100 is allowed only on private local LAN IPv4 addresses. Never expose or dial 9100 over WAN.',
      };
    }
  }
  if (printer.transport === 'BLUETOOTH' && !btUpper) {
    return {
      ok: false,
      error: 'PRINTER_NAME_MISSING',
      message: 'Bluetooth printer ka naam save karein (Hardware settings).',
    };
  }
  if (fallbackOn) return { ok: true };

  // Fallback OFF: purana sakht rule.
  if (printer.purpose === 'KOT_KITCHEN') {
    if (printer.transport !== 'BLUETOOTH') {
      return {
        ok: false,
        error: 'KOT_MUST_USE_BLUETOOTH',
        message: `KOT printer must use Bluetooth, not ${printer.transport} (printer fallback is OFF).`,
      };
    }
    if (!btUpper) {
      return {
        ok: false,
        error: 'KOT_PRINTER_NAME_MISSING',
        message: 'KOT kitchen printer ka Bluetooth naam save karein (Hardware settings).',
      };
    }
  }
  if (printer.purpose === 'BILL_DOCUMENT' && printer.transport !== 'USB' && printer.transport !== 'COM') {
    return {
      ok: false,
      error: 'BILL_MUST_USE_USB_COM',
      message: `Bill/Pre-Bill/Z-Report printer must use attached USB or COM, not ${printer.transport} (printer fallback is OFF).`,
    };
  }
  return { ok: true };
}

/** Ye printer is document ka owner-set primary hai? */
export function isAgentPrimaryPrinter(
  documentType: AgentDocumentType,
  printer: AgentPrinterDescriptor
): boolean {
  if (documentType === 'KOT') {
    return printer.transport === 'BLUETOOTH' && printer.purpose === 'KOT_KITCHEN' && Boolean(String(printer.bluetoothName || '').trim());
  }
  return (printer.transport === 'USB' || printer.transport === 'COM') && printer.purpose === 'BILL_DOCUMENT';
}

export function validateAgentRouteForJob(
  documentType: AgentDocumentType,
  printer: AgentPrinterDescriptor,
  opts?: { fallbackEnabled?: boolean }
): { ok: true } | { ok: false; error: string; message: string } {
  const fallbackOn = opts?.fallbackEnabled !== false;
  const binding = validateAgentPrinterBinding(printer, opts);
  if (!binding.ok) return binding;
  if (fallbackOn) return { ok: true };

  if (documentType === 'KOT') {
    if (printer.transport !== 'BLUETOOTH' || printer.purpose !== 'KOT_KITCHEN') {
      return {
        ok: false,
        error: 'KOT_ROUTE_LOCK_VIOLATION',
        message: `KOT must print only on the admin-saved Bluetooth kitchen printer; printer fallback is OFF, cross-fallback to ${printer.transport} is not allowed.`,
      };
    }
    if (!String(printer.bluetoothName || '').trim()) {
      return {
        ok: false,
        error: 'KOT_BLUETOOTH_IDENTITY_MISMATCH',
        message: 'KOT printer ka Bluetooth naam save nahi hai.',
      };
    }
    return { ok: true };
  }

  if (printer.transport !== 'USB' && printer.transport !== 'COM') {
    return {
      ok: false,
      error: 'DOCUMENT_ROUTE_LOCK_VIOLATION',
      message: `${documentType} must print only on attached USB/COM printer; printer fallback is OFF, cross-fallback to ${printer.transport} is not allowed.`,
    };
  }
  if (printer.purpose !== 'BILL_DOCUMENT') {
    return {
      ok: false,
      error: 'BILL_DEVICE_PURPOSE_MISMATCH',
      message: `Printer "${printer.displayName}" is not bound to BILL_DOCUMENT.`,
    };
  }
  return { ok: true };
}
