/**
 * Windows Print Agent — Hard-Locked Deterministic Routing Policy
 * Publisher: Rektrs (Private) Limited
 *
 * IMMUTABLE HARD LOCKS:
 * - BILL, PRE_BILL, Z_REPORT, DOCUMENT -> Attached USB / COM receipt printer ONLY.
 *   Never Bluetooth, never LAN cross-fallback, never Windows OS/PDF print dialog.
 * - KOT -> Bluetooth kitchen printer JP80M_A6CF ONLY.
 *   Never USB fallback, NEVER JP80M_02DC (which is the POS/USB printer's Bluetooth name).
 * - LAN 9100 -> Private RFC1918 subnet only (never public/WAN TCP 9100).
 */

export type AgentDocumentType = 'BILL' | 'PRE_BILL' | 'Z_REPORT' | 'DOCUMENT' | 'KOT';
export type AgentTransportType = 'USB' | 'COM' | 'BLUETOOTH' | 'LAN_9100';
export type AgentDevicePurpose = 'BILL_DOCUMENT' | 'KOT_KITCHEN' | 'AUXILIARY';

export const AUTHORIZED_KOT_BLUETOOTH_NAME = 'JP80M_A6CF';
export const FORBIDDEN_KOT_BLUETOOTH_NAMES = new Set(['JP80M_02DC']);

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
  printer: AgentPrinterDescriptor
): { ok: true } | { ok: false; error: string; message: string } {
  const btUpper = String(printer.bluetoothName || '').trim().toUpperCase();

  if (printer.purpose === 'KOT_KITCHEN') {
    if (FORBIDDEN_KOT_BLUETOOTH_NAMES.has(btUpper)) {
      return {
        ok: false,
        error: 'FORBIDDEN_KOT_PRINTER_JP80M_02DC',
        message: 'JP80M_02DC is the POS/USB printer Bluetooth name and must never be configured as the KOT printer.',
      };
    }
    if (printer.transport !== 'BLUETOOTH') {
      return {
        ok: false,
        error: 'KOT_MUST_USE_BLUETOOTH',
        message: `KOT printer must use Bluetooth (${AUTHORIZED_KOT_BLUETOOTH_NAME}), not ${printer.transport}.`,
      };
    }
    if (btUpper !== AUTHORIZED_KOT_BLUETOOTH_NAME) {
      return {
        ok: false,
        error: 'UNAUTHORIZED_KOT_BLUETOOTH_NAME',
        message: `KOT printer is locked to ${AUTHORIZED_KOT_BLUETOOTH_NAME}; "${printer.bluetoothName || ''}" is rejected.`,
      };
    }
  }

  if (printer.purpose === 'BILL_DOCUMENT') {
    if (printer.transport !== 'USB' && printer.transport !== 'COM') {
      return {
        ok: false,
        error: 'BILL_MUST_USE_USB_COM',
        message: `Bill/Pre-Bill/Z-Report printer must use attached USB or COM, not ${printer.transport}.`,
      };
    }
  }

  if (printer.transport === 'LAN_9100') {
    if (!printer.lanHost || !isPrivateIpv4Address(printer.lanHost)) {
      return {
        ok: false,
        error: 'WAN_9100_FORBIDDEN',
        message: 'TCP 9100 is allowed only on private local LAN IPv4 addresses. Never expose or dial 9100 over WAN.',
      };
    }
  }

  return { ok: true };
}

export function validateAgentRouteForJob(
  documentType: AgentDocumentType,
  printer: AgentPrinterDescriptor
): { ok: true } | { ok: false; error: string; message: string } {
  const binding = validateAgentPrinterBinding(printer);
  if (!binding.ok) return binding;

  if (documentType === 'KOT') {
    if (printer.transport !== 'BLUETOOTH' || printer.purpose !== 'KOT_KITCHEN') {
      return {
        ok: false,
        error: 'KOT_ROUTE_LOCK_VIOLATION',
        message: `KOT is locked to Bluetooth ${AUTHORIZED_KOT_BLUETOOTH_NAME}; cross-fallback to ${printer.transport} is forbidden.`,
      };
    }
    const btUpper = String(printer.bluetoothName || '').trim().toUpperCase();
    if (btUpper !== AUTHORIZED_KOT_BLUETOOTH_NAME) {
      return {
        ok: false,
        error: 'KOT_BLUETOOTH_IDENTITY_MISMATCH',
        message: `KOT requires ${AUTHORIZED_KOT_BLUETOOTH_NAME}, got "${printer.bluetoothName || 'unknown'}".`,
      };
    }
    return { ok: true };
  }

  // BILL, PRE_BILL, Z_REPORT, DOCUMENT -> USB/COM only
  if (printer.transport !== 'USB' && printer.transport !== 'COM') {
    return {
      ok: false,
      error: 'DOCUMENT_ROUTE_LOCK_VIOLATION',
      message: `${documentType} is locked to attached USB/COM printer; cross-fallback to ${printer.transport} is forbidden.`,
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
