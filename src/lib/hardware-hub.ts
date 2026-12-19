import { useEffect, useState } from 'react';
import { discountLabel, serviceChargeLabel, roundOffSigned } from './bill-labels';
import QRCode from 'qrcode';
import { encodeCanonicalEscPosBytes, renderCanonicalDocument, type DesignerBlock, type PaperWidthMm } from './canonical-print-renderer.ts';
import type { KdsTicket, KitchenProfile, Order, OrderItem, PrintRoutingConfig, PrinterProfile, TenderLine } from '../types/rektrs.ts';

export const ALL_KITCHEN_STATIONS = ['Grill', 'BBQ', 'Tandoor', 'Fryer', 'Karahi', 'Chinese', 'Rice & Biryani', 'Fast Food', 'Continental', 'Soup', 'Salad & Raita', 'Drinks', 'Dessert', 'Tea & Juice'];

/**
 * Every printer connect step gets a hard timeout. A hung
 * getPrimaryServices()/getDevices()/USB open used to leave the
 * single-flight reconnect promise pending forever, so auto-reconnect
 * never ran again and the cashier had to re-pair from Admin
 * (owner 2026-12-19). A timed-out attempt must settle so the next
 * automatic retry can run.
 */
export function withPrinterTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${label} timeout (${Math.round(ms / 1000)}s) — printer on aur range mein hai?`)), ms)),
  ]);
}

export function defaultKitchens(): KitchenProfile[] {
  return [
    {
      id: 'kitchen-1',
      name: 'Kitchen 1',
      stations: [...ALL_KITCHEN_STATIONS],
      output: 'AUTO',
      kotTransport: 'BLUETOOTH',
      enabled: true,
    },
    {
      id: 'kitchen-2',
      name: 'Kitchen 2',
      stations: [],
      output: 'KOT',
      kotTransport: 'BLUETOOTH',
      enabled: false,
    },
  ];
}

export function resolveKitchens(kitchens?: KitchenProfile[] | null): KitchenProfile[] {
  const list = (kitchens || []).filter((k) => k && k.id);
  if (list.length === 0) return defaultKitchens();
  // Stations added later (BBQ, Chinese, ...) must not be unassigned on
  // tenants saved with the old 5-station list: park them on the first
  // enabled kitchen until the owner reassigns them in Station Routing.
  const assigned = new Set(list.flatMap((k) => k.stations));
  const missing = ALL_KITCHEN_STATIONS.filter((s) => !assigned.has(s));
  if (missing.length === 0) return list;
  const firstEnabled = list.findIndex((k) => k.enabled);
  if (firstEnabled < 0) return list;
  return list.map((k, i) => (i === firstEnabled ? { ...k, stations: [...k.stations, ...missing] } : k));
}

export function newKitchen(existing: KitchenProfile[]): KitchenProfile {
  const n = existing.length + 1;
  return {
    id: `kitchen-${Date.now().toString(36)}-${n}`,
    name: `Kitchen ${n}`,
    stations: [],
    output: 'KOT',
    kotTransport: 'BLUETOOTH',
    enabled: true,
  };
}

export function defaultPrinters(kitchens?: KitchenProfile[] | null): PrinterProfile[] {
  const list: PrinterProfile[] = [
    { id: 'printer-receipt', name: 'POS Receipt Printer', kind: 'RECEIPT', transport: 'OS_PRINT', paperWidth: '80mm', enabled: true },
  ];
  for (const k of resolveKitchens(kitchens)) {
    list.push({
      id: `printer-${k.id}`,
      name: `${k.name} KOT Printer`,
      kind: 'KOT',
      transport: k.kotTransport === 'LAN' ? 'LAN' : k.kotTransport === 'USB' ? 'USB' : k.kotTransport === 'SERIAL' ? 'SERIAL' : k.kotTransport === 'OS_PRINT' ? 'OS_PRINT' : 'BLUETOOTH',
      ip: k.kotPrinterIp,
      port: 9100,
      bluetoothPrinterName: k.bluetoothPrinterName,
      paperWidth: '80mm',
      enabled: k.enabled,
    });
  }
  list.push({ id: 'printer-label', name: 'Label Printer', kind: 'LABEL', transport: 'BLUETOOTH', paperWidth: '58mm', enabled: false });
  return list;
}

export function resolvePrinters(
  printers?: PrinterProfile[] | null,
  kitchens?: KitchenProfile[] | null
): PrinterProfile[] {
  const list = (printers || []).filter((p) => p && p.id);
  return list.length > 0 ? list : defaultPrinters(kitchens);
}

export function newPrinter(existing: PrinterProfile[]): PrinterProfile {
  const n = existing.length + 1;
  return {
    id: `printer-${Date.now().toString(36)}-${n}`,
    name: `Printer ${n}`,
    kind: 'KOT',
    transport: 'LAN',
    port: 9100,
    paperWidth: '80mm',
    enabled: true,
  };
}

export function printersForKind(printers: PrinterProfile[], kind: PrinterProfile['kind']): PrinterProfile[] {
  return printers.filter((p) => p.enabled && (p.kind === kind || p.kind === 'ANY'));
}

/**
 * Printer fallback owner setting (2026-12-18): koi hard lock nahi.
 * Default ON — purane tenants (setting kabhi save nahi hui) ke liye bhi.
 * Sirf explicit false par purana sakht behavior (bill/Z USB only,
 * KOT kitchen Bluetooth only, cross-fallback band).
 */
export function isPrinterFallbackEnabled(routing?: PrintRoutingConfig | null): boolean {
  return routing?.printerFallbackEnabled !== false;
}

export function resolvePrintRouting(
  routing: PrintRoutingConfig | null | undefined,
  printers: PrinterProfile[]
): Required<PrintRoutingConfig> {
  // Owner-set id hi primary hai, kind/transport jo bhi ho (koi hard
  // lock nahi); id na mile to kind ke hisab se pehla enabled printer.
  const pick = (id: string | undefined, kind: PrinterProfile['kind']) =>
    printers.find((p) => p.enabled && p.id === id)?.id ||
    printersForKind(printers, kind)[0]?.id ||
    printers.find((p) => p.enabled)?.id ||
    '';
  const receipt = pick(routing?.receiptPrinterId, 'RECEIPT');
  return {
    receiptPrinterId: receipt,
    preBillPrinterId: pick(routing?.preBillPrinterId, 'RECEIPT') || receipt,
    labelPrinterId: pick(routing?.labelPrinterId, 'LABEL'),
    defaultKotPrinterId: pick(routing?.defaultKotPrinterId, 'KOT'),
    zReportPrinterId: pick(routing?.zReportPrinterId, 'RECEIPT') || receipt,
    printerFallbackEnabled: isPrinterFallbackEnabled(routing),
  };
}

/**
 * The POS/receipt printer chosen in the Hardware routing dropdowns.
 * Recipe cards and stock movement receipts print on this printer.
 */
export function resolveReceiptPrinter(
  printers?: PrinterProfile[] | null,
  routing?: PrintRoutingConfig | null,
  kitchens?: KitchenProfile[] | null
): PrinterProfile | null {
  const list = resolvePrinters(printers, kitchens);
  const routingResolved = resolvePrintRouting(routing, list);
  return list.find((p) => p.id === routingResolved.receiptPrinterId && p.enabled) || null;
}

/** KOT printer for a kitchen: its assigned printer, else Default KOT.
 *  Never the POS receipt printer when another KOT printer exists — a
 *  kitchen accidentally pointed at the USB receipt printer must not send
 *  every KOT to the counter (owner report 2026-12-17). */

/** Z-Report primary printer: jo owner ne set kiya wahi pehle.
 *  Fallback ON (default): owner-set Z/receipt printer kisi bhi transport
 *  (USB/Bluetooth/LAN) par ho sakta hai; wo na mile to transmit doosre
 *  available printer par fallback karega.
 *  Fallback OFF: purana sakht rule — Z sirf USB/COM, Bluetooth/LAN/OS
 *  routing record ignore. */
export function resolveZReportPrinter(
  printers?: PrinterProfile[] | null,
  routing?: PrintRoutingConfig | null,
  kitchens?: KitchenProfile[] | null
): PrinterProfile | null {
  const list = resolvePrinters(printers, kitchens);
  const resolved = resolvePrintRouting(routing, list);
  if (isPrinterFallbackEnabled(routing)) {
    const enabled = list.filter((x) => x.enabled);
    return (
      enabled.find((x) => x.id === routing?.zReportPrinterId) ||
      enabled.find((x) => x.id === routing?.receiptPrinterId) ||
      enabled.find((x) => x.id === resolved.zReportPrinterId) ||
      enabled.find((x) => x.kind === 'RECEIPT' || x.kind === 'ANY') ||
      enabled[0] ||
      null
    );
  }
  const usbOnly = list.filter((x) => x.enabled && (x.transport === 'USB' || x.transport === 'SERIAL'));
  return (
    usbOnly.find((x) => x.id === resolved.zReportPrinterId) ||
    usbOnly.find((x) => x.id === resolved.receiptPrinterId) ||
    usbOnly.find((x) => x.kind === 'RECEIPT' || x.kind === 'ANY') ||
    usbOnly[0] ||
    null
  );
}

export function resolveKotPrinter(
  printers?: PrinterProfile[] | null,
  routing?: PrintRoutingConfig | null,
  kitchens?: KitchenProfile[] | null,
  kitchen?: KitchenProfile | null
): PrinterProfile | null {
  const list = resolvePrinters(printers, kitchens);
  const resolved = resolvePrintRouting(routing, list);
  if (isPrinterFallbackEnabled(routing)) {
    // Owner-set kitchen printer hi primary hai, transport jo bhi ho
    // (Bluetooth/USB/LAN) — KOT USB par bhi nikal sakti hai agar owner
    // ne wahi set kiya. Assigned printer disabled/gayab ho to Default
    // KOT, phir koi bhi enabled printer primary banta hai; asal
    // fallback (primary band ho to doosra) transmit par hota hai.
    const enabled = list.filter((x) => x.enabled);
    if (kitchen?.printerId) {
      const assigned = enabled.find((x) => x.id === kitchen.printerId);
      if (assigned) return assigned;
    }
    return (
      enabled.find((x) => x.id === resolved.defaultKotPrinterId) ||
      printersForKind(list, 'KOT')[0] ||
      enabled[0] ||
      null
    );
  }
  // Fallback OFF — purana sakht rule: KOT only on Bluetooth/LAN kitchen
  // printers, never the USB receipt printer.
  const kotPrinters = printersForKind(list, 'KOT').filter((x) => x.transport === 'BLUETOOTH' || x.transport === 'LAN');
  const notReceipt = kotPrinters.filter((x) => x.id !== resolved.receiptPrinterId);
  const pool = notReceipt.length > 0 ? notReceipt : kotPrinters;
  // A kitchen with an assigned printer prints ONLY there. If that printer
  // is disabled or set to USB, the KOT queues honestly instead of landing
  // on another kitchen's printer (Printer 1 / Printer 2 alag alag).
  if (kitchen?.printerId) return pool.find((x) => x.id === kitchen.printerId) || null;
  return pool.find((x) => x.id === resolved.defaultKotPrinterId) || pool[0] || null;
}

/** Apply a kitchen's assigned printer onto its legacy transport fields. */
export function kitchenWithPrinter(kitchen: KitchenProfile, printers: PrinterProfile[]): KitchenProfile {
  const printer = printers.find((p) => p.id === kitchen.printerId && p.enabled);
  if (!printer) return kitchen;
  return {
    ...kitchen,
    kotTransport: printer.transport === 'LAN' ? 'LAN' : printer.transport === 'BLUETOOTH' ? 'BLUETOOTH' : printer.transport === 'USB' ? 'USB' : printer.transport === 'SERIAL' ? 'SERIAL' : 'OS_PRINT',
    kotPrinterIp: printer.ip,
    // Admin-saved printer wins outright: clearing/changing the Bluetooth
    // name must not resurrect the kitchen's old saved name (owner
    // 2026-12-18: pair-once printer cement ho gaya tha).
    bluetoothPrinterName: printer.bluetoothPrinterName,
  };
}
/** One clear mapping row: station -> kitchen -> printer. */
export interface StationRoutingRow {
  station: string;
  kitchenId: string;
  kitchenName: string;
  printerId: string;
  printerName: string;
}

export function stationRoutingRows(
  kitchens: KitchenProfile[],
  printers: PrinterProfile[],
  routing?: PrintRoutingConfig | null
): StationRoutingRow[] {
  const resolvedRouting = resolvePrintRouting(routing, printers);
  const stations = [...ALL_KITCHEN_STATIONS, ...kitchens.flatMap((k) => k.stations).filter((s) => !ALL_KITCHEN_STATIONS.includes(s))];
  return [...new Set(stations)].map((station) => {
    const kitchen = kitchens.find((k) => k.enabled && k.stations.includes(station));
    const printerId = kitchen?.printerId || resolvedRouting.defaultKotPrinterId || '';
    const printer = printers.find((p) => p.id === printerId);
    return {
      station,
      kitchenId: kitchen?.id || '',
      kitchenName: kitchen?.name || 'Not assigned',
      printerId,
      printerName: printer?.name || 'No printer — add one above',
    };
  });
}

/** Assign a station to exactly one kitchen (exclusive, no duplicate prints). */
export function assignStationToKitchen(kitchens: KitchenProfile[], station: string, kitchenId: string): KitchenProfile[] {
  return kitchens.map((k) => ({
    ...k,
    stations: k.id === kitchenId
      ? [...new Set([...k.stations, station])]
      : k.stations.filter((s) => s !== station),
  }));
}

/**
 * Migrate the old single-printer settings (receipt IP / KOT IP kept on the
 * terminal) into the printer registry so removing the old duplicate
 * section loses nothing. Registry values already set always win.
 */
export function migrateLegacyPrinterSettings(
  printers: PrinterProfile[],
  kitchens: KitchenProfile[],
  legacy: { receiptIp?: string; receiptPort?: number; kotIp?: string; bluetoothPrinterName?: string }
): { printers: PrinterProfile[]; kitchens: KitchenProfile[] } {
  const nextPrinters = printers.map((p) => {
    if (p.kind === 'RECEIPT' && !p.ip && legacy.receiptIp) {
      return { ...p, transport: 'LAN' as const, ip: legacy.receiptIp, port: legacy.receiptPort || 9100 };
    }
    if (p.kind === 'KOT' && !p.ip && legacy.kotIp && p.id === `printer-${kitchens[0]?.id}`) {
      return { ...p, transport: 'LAN' as const, ip: legacy.kotIp, port: 9100 };
    }
    if (p.kind === 'KOT' && !p.bluetoothPrinterName) {
      const ownKitchen = kitchens.find((k) => `printer-${k.id}` === p.id);
      if (ownKitchen?.bluetoothPrinterName) return { ...p, bluetoothPrinterName: ownKitchen.bluetoothPrinterName };
    }
    // Never fill a KOT printer name from the terminal's last-paired
    // Bluetooth name: that global can be the POS/USB printer's Bluetooth
    // (JP80M_02DC) and silently reroutes every KOT to the counter.
    return p;
  });
  // Every kitchen gets an explicit printer so dropdowns never look empty:
  // its own registry printer if present, else the first enabled KOT printer.
  const firstKot = nextPrinters.find((p) => p.enabled && (p.kind === 'KOT' || p.kind === 'ANY'));
  const nextKitchens = kitchens.map((k) => {
    // Kitchen galti se bill (RECEIPT) printer par point ho to KOT printer
    // par wapas — KOT bill par kabhi nahi, queue mein bhi na ruke.
    const assigned = nextPrinters.find((p) => p.id === k.printerId);
    if (assigned && assigned.kind === 'RECEIPT' && firstKot) return { ...k, printerId: firstKot.id };
    if (k.printerId && nextPrinters.some((p) => p.id === k.printerId)) return k;
    const own = nextPrinters.find((p) => p.id === `printer-${k.id}`);
    const chosen = own || firstKot;
    return chosen ? { ...k, printerId: chosen.id } : k;
  });
  return { printers: nextPrinters, kitchens: nextKitchens };
}

import { formatPKR, generateZatcaTlvBase64 } from '../utils/money.ts';
import { playDrawerKickSound } from '../utils/sound.ts';

export type PrinterTransport = 'OS_PRINT' | 'NETWORK_IP' | 'USB' | 'SERIAL' | 'BLUETOOTH';
export type KotPrinterTransport = 'BLUETOOTH' | 'LAN' | 'OS_PRINT';
export type ScaleTransport = 'SERIAL' | 'MANUAL';

export interface EscPosJob {
  id: string;
  kind: 'RECEIPT' | 'PRE_BILL' | 'KOT' | 'STICKER' | 'Z_REPORT' | 'DRAWER_KICK' | 'TEST_PAGE' | 'TRANSFER_CHALLAN' | 'MOVEMENT_RECEIPT' | 'RECIPE_CARD';
  title: string;
  width: '80mm' | '72mm' | '58mm' | 'A4';
  transport: PrinterTransport;
  textPreview: string;
  hexDump: string;
  byteLength: number;
  statusMessage: string;
  createdAt: string;
  // Production print recording: every attempt is auditable, never silently lost.
  printStatus?: 'PRINTED' | 'FAILED' | 'QUEUED_RETRY';
  orderNumber?: string;
  attempts?: number;
  /** Printer that actually printed (or was tried last): saaf pata chale. */
  printerName?: string;
  /** True when primary band tha aur fallback printer par print hua. */
  usedFallback?: boolean;
  /** Partial print mumkin: outcome unknown, auto dobara nahi bheja gaya. */
  outcomeUnknown?: boolean;
}

export interface PrintTxResult {
  transport: PrinterTransport;
  ok: boolean;
  statusMessage: string;
  printerName?: string;
  usedFallback?: boolean;
  outcomeUnknown?: boolean;
}

export interface FailedKotRecord {
  id: string;
  orderNumber: string;
  channel: string;
  tableName?: string;
  tableLocation?: string;
  waiterOrCashier: string;
  items: OrderItem[];
  orderNote?: string;
  branchName: string;
  lastError: string;
  outcomeUnknown?: boolean;
  attempts: number;
  firstFailedAt: string;
  lastAttemptAt: string;
}

export interface HardwareHubState {
  printerTransport: PrinterTransport;
  printerDeviceName: string;
  printerPaperWidth: '80mm' | '72mm' | '58mm';
  networkPrinterIp: string;
  networkPrinterPort: number;
  kotPrinterIp: string;
  autoPrintReceipt: boolean;
  autoPrintKot: boolean;
  // Kitchen mode: KDS screen on/off for this terminal. Off = paper KOT mode.
  kdsDisplayEnabled: boolean;
  kotPrinterTransport: KotPrinterTransport;
  bluetoothPrinterName: string;
  bluetoothPrinterConnected: boolean;
  usbPrinterName: string;
  usbPrinterConnected: boolean;
  // How the USB receipt printer was connected on this terminal:
  // WEBUSB (direct) or SERIAL (COM cable, Windows driver claimed).
  usbConnectionType: 'WEBUSB' | 'SERIAL' | '';
  // Every Bluetooth printer ever paired on this terminal, with live status.
  bluetoothPrinters: Array<{ name: string; connected: boolean; lastConnectedAt?: string | null; reconnectNote?: string }>;
  // This terminal is the Cashier Print Station (claims server KOT jobs).
  printStationTerminal: boolean;
  failedKotQueue: FailedKotRecord[];
  drawerAutoKickOnCash: boolean;
  drawerKickCount: number;
  lastDrawerKickAt: string | null;
  scaleTransport: ScaleTransport;
  scaleDeviceName: string;
  scaleRawGrams: number;
  scaleTareOffsetGrams: number;
  scaleConnected: boolean;
  jobs: EscPosJob[];
  lastPreviewJob: EscPosJob | null;
}

interface UsbDeviceLike {
  productName?: string;
  opened: boolean;
  open(): Promise<void>;
  selectConfiguration(configValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  selectAlternateInterface?(interfaceNumber: number, alternateSetting: number): Promise<void>;
  configurations?: Array<{ configurationValue: number }>;
  transferOut(endpointNumber: number, data: Uint8Array): Promise<unknown>;
  configuration?: {
    interfaces?: Array<{
      interfaceNumber: number;
      alternates: Array<{
        alternateSetting?: number;
        endpoints: Array<{ direction: string; endpointNumber: number; type?: string }>;
      }>;
    }>;
  };
}

interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

interface BleCharacteristicLike {
  properties?: { write?: boolean; writeWithoutResponse?: boolean };
  writeValue(data: Uint8Array): Promise<void>;
  writeValueWithoutResponse?(data: Uint8Array): Promise<void>;
}
interface BleServiceLike {
  getCharacteristics(): Promise<BleCharacteristicLike[]>;
}
interface BleDeviceLike {
  id: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect(): Promise<{ getPrimaryServices(): Promise<BleServiceLike[]> }>;
    disconnect(): void;
  };
  addEventListener?(type: string, fn: () => void): void;
  watchAdvertisements?(): Promise<void>;
  watchingAdvertisements?: boolean;
}
// Common BLE thermal-printer GATT services (58/80mm ESC/POS BLE printers).
export const BLE_PRINTER_SERVICES = [
  0x18f0, 0xffe0, 0xff00, 0xfff0,
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];

// Phase A trust fix: hardware/branding settings are scoped to this
// tenant host, so a shared browser never leaks one restaurant's printer
// or receipt branding into another restaurant.
function tenantStorageScope(): string {
  if (typeof window === 'undefined') return 'server';
  return window.location.hostname.toLowerCase().replace(/[^a-z0-9.-]/g, '') || 'local';
}
function scopedKey(base: string): string {
  return `${base}:${tenantStorageScope()}`;
}
const STORAGE_KEY = 'rektrs_hardware_hub_v2';
const FAILED_KOT_KEY = 'rektrs_failed_kot_queue_v1';
const BLE_PRINTERS_KEY = 'rektrs_bluetooth_printers_v1';
function loadSavedBlePrinterNames(): string[] {
  if (typeof window === 'undefined') return [];
  try { const v = JSON.parse(localStorage.getItem(scopedKey(BLE_PRINTERS_KEY)) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []; } catch { return []; }
}

const ESC = 0x1b;
const GS = 0x1d;

export const DRAWER_KICK_BYTES = new Uint8Array([ESC, 0x70, 0x00, 0x19, 0xfa]);

const encoder = new TextEncoder();

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function padRow(left: string, right: string, cols: number): string {
  const cleanLeft = left.replace(/\s+/g, ' ').trim();
  const cleanRight = right.trim();
  const maxLeft = Math.max(8, cols - cleanRight.length - 1);
  const clippedLeft = cleanLeft.length > maxLeft ? `${cleanLeft.slice(0, maxLeft - 1)}…` : cleanLeft;
  const spaces = Math.max(1, cols - clippedLeft.length - cleanRight.length);
  return `${clippedLeft}${' '.repeat(spaces)}${cleanRight}`;
}

function centerLine(text: string, cols: number): string {
  const trimmed = text.trim();
  if (trimmed.length >= cols) return trimmed.slice(0, cols);
  const pad = Math.floor((cols - trimmed.length) / 2);
  return `${' '.repeat(pad)}${trimmed}`;
}

export function formatHexDump(bytes: Uint8Array, maxBytes = 256): string {
  const slice = bytes.slice(0, maxBytes);
  const lines: string[] = [];
  for (let i = 0; i < slice.length; i += 16) {
    const chunk = slice.slice(i, i + 16);
    const offset = i.toString(16).padStart(4, '0').toUpperCase();
    const hex = Array.from(chunk)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join(' ')
      .padEnd(47, ' ');
    const ascii = Array.from(chunk)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    lines.push(`${offset}  ${hex}  |${ascii}|`);
  }
  if (bytes.length > maxBytes) {
    lines.push(`... (+${bytes.length - maxBytes} additional ESC/POS bytes)`);
  }
  return lines.join('\n');
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function generateQrDataUrl(payload: string, size = 140): Promise<string | null> {
  try {
    return await QRCode.toDataURL(payload.trim() || 'REKTRS-POS', {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
  } catch {
    return null;
  }
}

/**
 * SILENT PRINT ONLY (owner order 2026-12-16): the OS print / Save-as-PDF
 * dialog must NEVER open. Printing goes direct to the paired Bluetooth /
 * LAN / USB printer, or it is recorded + queued for retry. This former
 * iframe-dialog helper is now a permanent no-op so no code path can
 * open a print dialog again.
 */
export async function printHtmlViaIframe(_html: string): Promise<boolean> {
  return false;
}

function wrapThermalDocument(opts: { width: '80mm' | '72mm' | '58mm' | 'A4'; title: string; bodyHtml: string }): string {
  const pageSize =
    opts.width === '58mm' ? '58mm auto' : opts.width === '72mm' ? '72mm auto' : opts.width === '80mm' ? '80mm auto' : 'A4 portrait';
  const containerWidth =
    opts.width === '58mm' ? '54mm' : opts.width === '72mm' ? '68mm' : opts.width === '80mm' ? '74mm' : '190mm';
  const pagePadding = opts.width === 'A4' ? '12mm' : '3mm 2.5mm';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(opts.title)}</title>
<style>
  @page { size: ${pageSize}; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    color: #0f172a;
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, monospace;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .ticket {
    width: ${containerWidth};
    margin: 0 auto;
    padding: ${pagePadding};
    font-size: ${opts.width === 'A4' ? '12px' : opts.width === '58mm' ? '10.5px' : '11.5px'};
    line-height: 1.4;
  }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-variant-numeric: tabular-nums; }
  .center { text-align: center; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .rule { border-top: 1px dashed #94a3b8; margin: 7px 0; }
  .solid-rule { border-top: 1.5px solid #0f172a; margin: 7px 0; }
  .row { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; }
  .sub { font-size: 10px; color: #475569; }
  .urdu { direction: rtl; text-align: right; font-size: 12px; color: #334155; }
  .badge { display: inline-block; padding: 2px 6px; border: 1px solid #0f172a; border-radius: 3px; font-weight: 700; font-size: 10px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 4px 2px; text-align: left; vertical-align: top; }
  th { border-bottom: 1px solid #cbd5e1; font-size: 10px; text-transform: uppercase; color: #475569; }
</style>
</head>
<body>
  <div class="ticket">${opts.bodyHtml}</div>
</body>
</html>`;
}

export interface ReceiptBranding {
  businessName?: string;
  header?: string;
  footer?: string;
  logoUrl?: string;
  phone?: string;
  address?: string;
  ntn?: string;
  strn?: string;
  posId?: string;
  printFields?: Partial<import('../types/rektrs.ts').PrintFieldSelection>;
  customHeaderFields?: import('../types/rektrs.ts').PrintCustomField[];
  customFooterFields?: import('../types/rektrs.ts').PrintCustomField[];
  // Header/footer design template (Business Settings selection)
  template?: 'CLASSIC' | 'CENTERED' | 'MINIMAL';
  // Phase 04 Print Designer bundle (JSON string from business profile)
  printDesigner?: string;
  googleReviewUrl?: string;
  menuUrl?: string;
  wifiQrText?: string;
  paymentQrText?: string;
}
const BRANDING_KEY = 'zillbill_receipt_branding_v1';
export function loadReceiptBranding(): ReceiptBranding {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(scopedKey(BRANDING_KEY)) : null;
    return raw ? (JSON.parse(raw) as ReceiptBranding) : {};
  } catch { return {}; }
}
export const DEFAULT_PRINT_FIELDS: import('../types/rektrs.ts').PrintFieldSelection = {
  businessName: true, logo: true, branch: true, address: true, phone: true,
  ntn: false, strn: false, posId: false, fiscalProvider: true,
  orderNumber: true, channel: true, dateTime: true, table: true, guest: true,
  itemModifiers: true, itemNotes: true, subtotal: true, discount: true,
  serviceCharge: true, tax: true, deliveryFee: true, tip: true,
  tenders: true, change: true, fiscalInvoice: true, footer: true,
};
export function resolvePrintFields(b?: ReceiptBranding) {
  return { ...DEFAULT_PRINT_FIELDS, ...(b?.printFields || {}) };
}
function customFieldLines(fields: ReceiptBranding['customHeaderFields'], cols: number): string[] {
  return (fields || [])
    .filter((f) => f && (f.value?.trim() || f.label?.trim()))
    .map((f) => centerLine(f.showLabel && f.label?.trim() ? `${f.label.trim()}: ${f.value.trim()}` : f.value.trim(), cols));
}
export function saveReceiptBranding(b: ReceiptBranding) {
  try { localStorage.setItem(scopedKey(BRANDING_KEY), JSON.stringify(b)); } catch { /* ignore */ }
}


/** Shared receipt header — ONE design for receipt, pre-bill and previews. */
export function buildReceiptHeaderLines(
  branding: ReceiptBranding,
  branchName: string,
  cols: number,
  opts?: { brandOverride?: string; title?: string }
): string[] {
  const pf = resolvePrintFields(branding);
  const brand = opts?.brandOverride?.trim() || branding.businessName?.trim() || 'REKTRS KITCHEN';
  const lines: string[] = [];
  if (branding.template === 'CLASSIC') lines.push('='.repeat(cols));
  if (pf.businessName) lines.push(centerLine(brand, cols));
  if (opts?.title) lines.push(centerLine(opts.title, cols));
  for (const h of (branding.header || '').split('\n').map((x) => x.trim()).filter(Boolean)) {
    lines.push(branding.template === 'MINIMAL' ? h.slice(0, cols) : centerLine(h, cols));
  }
  lines.push(...customFieldLines(branding.customHeaderFields, cols));
  if (pf.branch && branchName) lines.push(centerLine(branchName, cols));
  if (pf.address && branding.address?.trim()) lines.push(centerLine(branding.address.trim(), cols));
  if (pf.phone && branding.phone?.trim()) lines.push(centerLine(branding.phone.trim(), cols));
  const taxIds = [
    pf.ntn && branding.ntn?.trim() ? `NTN: ${branding.ntn.trim()}` : '',
    pf.strn && branding.strn?.trim() ? `STRN: ${branding.strn.trim()}` : '',
    pf.posId && branding.posId?.trim() ? `POS ID: ${branding.posId.trim()}` : '',
  ].filter(Boolean);
  if (taxIds.length) lines.push(centerLine(taxIds.join(' · '), cols));
  if (branding.template === 'CLASSIC') lines.push('='.repeat(cols));
  return lines;
}

export function buildReceiptFooterLines(branding: ReceiptBranding, cols: number): string[] {
  const pf = resolvePrintFields(branding);
  const lines: string[] = [...customFieldLines(branding.customFooterFields, cols)];
  if (pf.footer) {
    for (const ftr of (branding.footer?.trim() || 'Thank you for dining with us!').split('\n')) {
      if (ftr.trim()) lines.push(centerLine(ftr.trim(), cols));
    }
  }
  return lines;
}

/**
 * Thermal logo raster (GS v 0). The logo MUST print on paper — receipt and
 * pre-bill both prepend these bytes when the Logo field is on. Pure pixel
 * packer is exported for tests; browser path decodes the data URL on canvas.
 */
export function packLogoRaster(pixels: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const bytesPerRow = Math.ceil(width / 8);
  const out = new Uint8Array(8 + bytesPerRow * height);
  out.set([GS, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const alpha = pixels[i + 3] / 255;
      const lum = (0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]) * alpha + 255 * (1 - alpha);
      if (lum < 160) out[8 + y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

export async function buildLogoRasterBytes(
  logoUrl: string | undefined,
  width: '80mm' | '72mm' | '58mm'
): Promise<Uint8Array | null> {
  const url = logoUrl?.trim();
  if (!url || typeof document === 'undefined') return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('logo load failed'));
      img.src = url;
    });
    // Fit inside a generous box PRESERVING aspect ratio (upscale small
    // logos too): the old code capped height alone, squashing tall logos,
    // and never upscaled, so the logo printed tiny (owner 2026-12-17).
    const maxW = width === '58mm' ? 320 : 432;
    const maxH = width === '58mm' ? 140 : 190;
    const scale = Math.min(maxW / Math.max(1, img.naturalWidth), maxH / Math.max(1, img.naturalHeight));
    const w = Math.max(8, Math.floor((img.naturalWidth * scale) / 8) * 8);
    const h = Math.max(1, Math.round(img.naturalHeight * (w / Math.max(1, img.naturalWidth))));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const cx = canvas.getContext('2d');
    if (!cx) return null;
    cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, w, h);
    cx.drawImage(img, 0, 0, w, h);
    const data = cx.getImageData(0, 0, w, h);
    // Center align + raster + line feed
    return concatBytes([new Uint8Array([ESC, 0x61, 0x01]), packLogoRaster(data.data, w, h), new Uint8Array([0x0a, ESC, 0x61, 0x00])]);
  } catch {
    return null;
  }
}

export interface PreBillParams {
  branchName: string;
  tableName: string;
  guestsCount?: number;
  items: OrderItem[];
  subtotalPaisa: number;
  discountPaisa: number;
  discountPercentBps?: number;
  serviceChargePaisa: number;
  serviceChargeBps?: number;
  roundOffPaisa?: number;
  cashTaxPaisa: number;
  digitalTaxPaisa: number;
  cashTotalPaisa: number;
  digitalTotalPaisa: number;
  customerName?: string;
  dualTaxActive?: boolean;
}

/** Pre-bill uses the SAME header/footer design as the paid receipt. */
export function buildEscPosPreBill(
  params: PreBillParams,
  width: '80mm' | '72mm' | '58mm' = '80mm',
  branding: ReceiptBranding = loadReceiptBranding(),
  logoBytes?: Uint8Array | null
): { bytes: Uint8Array; textPreview: string } {
  const cols = width === '58mm' ? 32 : 42;
  const rule = '-'.repeat(cols);
  const pf = resolvePrintFields(branding);
  const lines: string[] = [
    ...buildReceiptHeaderLines(branding, params.branchName, cols, { title: 'GUEST CHECK (PRE-BILL)' }),
    rule,
    padRow(`Table: ${params.tableName}`, params.guestsCount ? `Guests: ${params.guestsCount}` : 'Dine-In', cols),
    ...(pf.guest && params.customerName ? [padRow('Guest', params.customerName, cols)] : []),
    padRow('Time', new Date().toLocaleString(), cols),
    rule,
    ...params.items.flatMap((it) => [
      padRow(`${it.qty}x ${it.name}${it.qty % 1 === 0.5 ? ' (Half)' : ''}`, formatPKR(Math.round(it.unitPricePaisa * it.qty)), cols),
      ...(pf.itemModifiers && it.modifiers.length > 0
        ? [`   + ${it.modifiers.map((m) => m.label).join(', ')}`.slice(0, cols)] : []),
      ...(pf.itemNotes && it.note ? [`   * Note: ${it.note}`.slice(0, cols)] : []),
    ]),
    rule,
    ...(pf.subtotal ? [padRow('Subtotal', formatPKR(params.subtotalPaisa), cols)] : []),
    ...(pf.discount && params.discountPaisa > 0 ? [padRow(discountLabel(params.discountPaisa, params.discountPercentBps), `-${formatPKR(params.discountPaisa)}`, cols)] : []),
    ...(pf.serviceCharge && params.serviceChargePaisa > 0 ? [padRow(serviceChargeLabel(params.serviceChargePaisa, Math.max(0, params.subtotalPaisa - params.discountPaisa), params.serviceChargeBps), formatPKR(params.serviceChargePaisa), cols)] : []),
     ...(params.cashTaxPaisa>0?[padRow('Tax',formatPKR(params.cashTaxPaisa),cols)]:[]),
    ...((params.roundOffPaisa || 0) !== 0 ? [padRow('Round Off', roundOffSigned(params.roundOffPaisa!, formatPKR), cols)] : []),
    padRow(params.dualTaxActive?'Cash Total':'Total', formatPKR(params.cashTotalPaisa), cols),
    ...(params.dualTaxActive ? [padRow('Card / Digital Total', formatPKR(params.digitalTotalPaisa), cols)] : []),
    rule,
    centerLine(params.cashTaxPaisa > 0 || params.digitalTaxPaisa > 0 ? 'NOT A TAX RECEIPT - PRE-BILL' : 'PRE-BILL', cols),
    ...buildReceiptFooterLines(branding, cols),
  ];
  const textPreview = lines.join('\n');
  const bytes = concatBytes([
    new Uint8Array([ESC, 0x40]),
    ...(logoBytes && pf.logo ? [logoBytes] : []),
    encoder.encode(`${textPreview}\n\n\n`),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ]);
  return { bytes, textPreview };
}

export function buildEscPosReceipt(
  order: Order,
  branchName: string,
  width: '80mm' | '72mm' | '58mm' = '80mm',
  includeDrawerKick = false,
  branding: ReceiptBranding = loadReceiptBranding(),
  logoBytes?: Uint8Array | null
): { bytes: Uint8Array; textPreview: string } {
  // Phase 04 Binding: if a saved Print Designer RECEIPT template exists in branding,
  // render through the exact same canonical layout pipeline as Canvas Preview & WhatsApp.
  const rawDesigner = (branding as unknown as { printDesigner?: string })?.printDesigner;
  if (typeof rawDesigner === 'string' && rawDesigner.trim()) {
    try {
      const parsed = JSON.parse(rawDesigner);
      const receiptBlocks: DesignerBlock[] | null =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.RECEIPT?.blocks)
          ? parsed.RECEIPT.blocks
          : Array.isArray(parsed) && parsed.length > 0
            ? parsed
            : null;
      if (receiptBlocks && receiptBlocks.length > 0) {
        const paperMm: PaperWidthMm = width === '58mm' ? 58 : width === '72mm' ? 72 : (parsed?.RECEIPT?.paperWidthMm || 80);
        const bp = branding as unknown as Record<string, unknown>;
        const rendered = renderCanonicalDocument({
          blocks: receiptBlocks,
          paperWidthMm: paperMm,
          snapshot: {
            documentType: 'RECEIPT',
            orderNumber: order.orderNumber,
            channel: order.channel,
            createdAt: order.paidAt || order.createdAt,
            tableName: order.tableName,
            customerName: order.customerName,
            businessName: branding.businessName?.trim() || branchName || 'Restaurant',
            address: branding.address,
            phone: branding.phone,
            logoDataUrl: branding.logoUrl,
            taxConfigured: order.taxPaisa > 0,
            taxRateLabel: order.taxRateLabel,
            fiscalProvider: order.fiscalProvider,
            fiscalInvoiceNo: order.fiscalInvoiceNo,
            subtotalPaisa: order.subtotalPaisa,
            discountPaisa: order.discountPaisa,
            serviceChargePaisa: order.serviceChargePaisa || 0,
            taxPaisa: order.taxPaisa,
            deliveryFeePaisa: order.deliveryFeePaisa || 0,
            tipPaisa: order.tipPaisa || 0,
            totalPaisa: order.totalPaisa,
            tenders: order.tenders,
            changeDuePaisa: order.changeDuePaisa || 0,
            items: order.items.map((it) => ({
              itemId: it.itemId,
              lineId: it.lineId,
              name: it.name,
              urduName: urduNameForItem(it.name, it.urduName),
              qty: it.qty,
              unitPricePaisa: it.unitPricePaisa,
              courseNo: it.courseNo || 1,
              station: it.station,
              modifiers: it.modifiers,
              note: it.note,
            })),
            qrReviewUrl: typeof bp.googleReviewUrl === 'string' ? bp.googleReviewUrl : undefined,
            qrMenuUrl: typeof bp.menuUrl === 'string' ? bp.menuUrl : undefined,
            qrWifiSsid: typeof bp.wifiQrText === 'string' ? bp.wifiQrText : undefined,
            qrWifiPassword: undefined,
            qrPaymentRaastId: typeof bp.paymentQrText === 'string' ? bp.paymentQrText : undefined,
            thankYouText: branding.footer || undefined,
          },
        });
        if (rendered.ok) {
          return {
            bytes: encodeCanonicalEscPosBytes(rendered, { includeDrawerKick, logoRasterBytes: logoBytes }),
            textPreview: rendered.whatsappText,
          };
        }
      }
    } catch {
      // Fall through to legacy ESC/POS receipt renderer safely
    }
  }
  const cols = width === '58mm' ? 32 : 42;
  const rule = '-'.repeat(cols);
  const lines: string[] = [];

  const brand =
    order.virtualBrand && order.virtualBrand !== 'REKTRS_MAIN'
      ? order.virtualBrand.replace(/_/g, ' ')
      : (branding.businessName?.trim() || 'REKTRS KITCHEN');

  const pf = resolvePrintFields(branding);
  lines.push(...buildReceiptHeaderLines(branding, branchName, cols, { brandOverride: brand }));
  if (pf.fiscalProvider && branding.template !== 'MINIMAL') {
    if (order.fiscalProvider && order.taxPaisa>0) lines.push(centerLine(order.fiscalProvider, cols));
  }
  lines.push(rule);
  if (pf.orderNumber || pf.channel) {
    lines.push(padRow(pf.orderNumber ? `Order: ${order.orderNumber}` : '', pf.channel ? order.channel : '', cols));
  }
  if (pf.dateTime || pf.table) {
    lines.push(padRow(
      pf.dateTime ? new Date(order.paidAt || order.createdAt).toLocaleString() : '',
      pf.table ? (order.tableName || 'Counter') : '',
      cols
    ));
  }
  if (pf.guest && order.customerName) {
    lines.push(padRow('Guest', order.customerName, cols));
  }
  lines.push(rule);

  for (const item of order.items) {
    lines.push(padRow(`${item.qty}x ${item.name}${item.qty % 1 === 0.5 ? ' (Half)' : ''}`, formatPKR(Math.round(item.unitPricePaisa * item.qty)), cols));
    if (pf.itemModifiers && item.modifiers.length > 0) {
      lines.push(`   + ${item.modifiers.map((m) => m.label).join(', ')}`.slice(0, cols));
    }
    if (pf.itemNotes && item.note) {
      lines.push(`   * Note: ${item.note}`.slice(0, cols));
    }
  }

  lines.push(rule);
  if (pf.subtotal) lines.push(padRow('Subtotal', formatPKR(order.subtotalPaisa), cols));
  if (pf.discount && order.discountPaisa > 0) {
    lines.push(padRow(discountLabel(order.discountPaisa, order.discountPercentBps), `-${formatPKR(order.discountPaisa)}`, cols));
  }
  if (pf.serviceCharge && (order.serviceChargePaisa || 0) > 0) {
    lines.push(padRow(serviceChargeLabel(order.serviceChargePaisa || 0, Math.max(0, order.subtotalPaisa - order.discountPaisa), order.serviceChargeBps), formatPKR(order.serviceChargePaisa || 0), cols));
  }
  // Non-tax business: no tax row at all (never "Tax Rs 0").
  if (pf.tax && order.taxPaisa > 0) lines.push(padRow(order.taxRateLabel || 'Tax', formatPKR(order.taxPaisa), cols));
  if (pf.deliveryFee && order.deliveryFeePaisa > 0) {
    lines.push(padRow('Delivery Fee', formatPKR(order.deliveryFeePaisa), cols));
  }
  if (pf.tip && order.tipPaisa > 0) {
    lines.push(padRow('Tip', formatPKR(order.tipPaisa), cols));
  }
  lines.push(rule);
  if ((order.roundOffPaisa || 0) !== 0) lines.push(padRow('Round Off', roundOffSigned(order.roundOffPaisa!, formatPKR), cols));
  lines.push(padRow('TOTAL DUE', formatPKR(order.totalPaisa), cols));
  for (const t of pf.tenders ? order.tenders : []) {
    lines.push(padRow(`Paid (${t.method})`, formatPKR(t.amountPaisa), cols));
  }
  if (pf.change && order.changeDuePaisa > 0) {
    lines.push(padRow('Change Returned', formatPKR(order.changeDuePaisa), cols));
  }
  lines.push(rule);
  if (pf.fiscalInvoice && order.fiscalInvoiceNo && order.taxPaisa > 0) {
    lines.push(centerLine(`Fiscal Inv: ${order.fiscalInvoiceNo}`, cols));
  }
  lines.push(...buildReceiptFooterLines(branding, cols));

  const textPreview = lines.join('\n');

  const chunks: Uint8Array[] = [
    // Open line spacing so the receipt reads clean, restored before cut;
    // generous feed so footer text never sits under the cutter.
    new Uint8Array([ESC, 0x40, GS, 0x21, 0x00, ESC, 0x33, 34]),
    ...(logoBytes && pf.logo ? [logoBytes] : []),
    new Uint8Array([ESC, 0x61, 0x01, ESC, 0x45, 0x01]),
    encoder.encode(`${pf.businessName ? brand : (lines[0] || '')}\n`),
    new Uint8Array([ESC, 0x45, 0x00, ESC, 0x61, 0x00]),
    encoder.encode(`${lines.slice(1).join('\n')}\n`),
    new Uint8Array([ESC, 0x32]),
    encoder.encode('\n\n\n\n\n'),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ];

  if (includeDrawerKick) {
    chunks.push(DRAWER_KICK_BYTES);
  }

  return { bytes: concatBytes(chunks), textPreview };
}

export function buildEscPosTestSlip(branchName: string, width: '80mm' | '72mm' | '58mm'): { bytes: Uint8Array; textPreview: string } {
  const cols = width === '58mm' ? 32 : 42;
  const rule = '='.repeat(cols);
  const lines = [
    centerLine('REKTRS HARDWARE HUB', cols),
    centerLine(`ESC/POS ${width.toUpperCase()} SELF-TEST`, cols),
    rule,
    padRow('Outlet', branchName, cols),
    padRow('Columns', `${cols} chars`, cols),
    padRow('Codepage', 'CP437 / UTF-8', cols),
    padRow('Cutter Cmd', 'GS V 66 0 (Partial)', cols),
    padRow('Drawer Pin', 'ESC p 0 25 250 (Pin 2)', cols),
    rule,
    centerLine('PRINTER & RJ11 LINK OK', cols),
    centerLine(new Date().toLocaleTimeString(), cols),
  ];
  const textPreview = lines.join('\n');
  const bytes = concatBytes([
    new Uint8Array([ESC, 0x40]),
    encoder.encode(`${textPreview}\n\n\n`),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ]);
  return { bytes, textPreview };
}


const URDU_WORDS: Record<string,string> = {
  '2':'2','person':'پرسن','bbq':'باربی کیو','platter':'پلیٹر','achari':'اچاری','boti':'بوٹی','handi':'ہانڈی','afghani':'افغانی','naan':'نان','alfredo':'الفریڈو','pasta':'پاستا','arabic':'عربک','cheese':'چیز','batair':'بٹیر','tikka':'ٹکا','beef':'بیف','kebab':'کباب','black':'بلیک','pepper':'پیپر','steak':'اسٹیک','bread':'بریڈ','basket':'باسکٹ','chicken':'چکن','karahi':'کڑاہی','full':'فل','half':'ہاف','american':'امریکن','chop':'چوپ','suey':'سوئی','bharta':'بھرتا','butt':'بٹ','desi':'دیسی','murgh':'مرغ','cashew':'کیشیو','nut':'نٹ','chest':'چسٹ','piece':'پیس','chow':'چاؤ','mein':'مین','corn':'کارن','soup':'سوپ','fingers':'فنگرز','flaifil':'فلافل','flafil':'فلافل','with':'ود','olive':'اولیو','oil':'آئل','fried':'فرائیڈ','rice':'رائس','garlic':'گارلک','green':'گرین','honey':'ہنی','wings':'ونگز','jalapeno':'ہالپینو','sandwich':'سینڈوچ','lahori':'لاہوری','leg':'لیگ','manchurian':'منچورین','mandi':'مندی','masala':'مصالحہ','nuggets':'نگٹس','patty':'پیٹی','burger':'برگر','pineapple':'پائن ایپل','salad':'سلاد','shahjahani':'شاہجہانی','spicy':'اسپائسی','sweet':'سویٹ','&':'اینڈ','sour':'ساور','szechuan':'سیچوان','tarragon':'ٹیراگون','thai':'تھائی','egg':'ایگ','vegetable':'ویجیٹیبل','white':'وائٹ','almonds':'آلمنڈز','chullu':'چلو','cold':'کولڈ','dajaj':'دجاج','al-faham':'الفحم','al':'ال','faham':'فحم','ghee':'گھی','roti':'روٹی','dhaka':'ڈھاکہ','fish':'فش','drumsticks':'ڈرم اسٹکس','dynamite':'ڈائنامائٹ','finger':'فنگر','crackers':'کریکرز','french':'فرنچ','fries':'فرائز','fresh':'فریش','lime':'لائم','glass':'گلاس','mushroom':'مشروم','punjabi':'پنجابی','hot':'ہاٹ','hyderabadi':'حیدرآبادی','biryani':'بریانی','italian':'اٹالین','jalfrezi':'جلفریزی','kachumar':'کچومر','kalmi':'قلمی','kalonji':'کلونجی','kasturi':'کستوری','laham':'لحم','lebanese':'لبنانی','makhmali':'مخملی','malai':'ملائی','matka':'مٹکا','mexican':'میکسیکن','mineral':'منرل','water':'واٹر','large':'لارج','small':'اسمال','mint':'منٹ','margarita':'مارگریٹا','raita':'رائتہ','mix':'مکس','mutton':'مٹن','adana':'عدانہ','pulao':'پلاؤ','chaap':'چانپ','hari':'ہری','mirch':'مرچ','kunna':'کنہ','madrasi':'مدراسی','red':'ریڈ','sauce':'سوس','namkeen':'نمکین','rajasthani':'راجستھانی','rosh':'روش','shinwari':'شنواری','sulemani':'سلیمانی','bone':'بون','pizza':'پیزا','plain':'پلین','steamed':'اسٹیمڈ','regular':'ریگولر','tea':'ٹی','reshmi':'ریشمی','bowl':'باؤل','roghani':'روغنی','roghni':'روغنی','per':'فی','head':'کس','russian':'رشین','saraye':'سرائے','nawab':'نواب','special':'اسپیشل','shahi':'شاہی','daal':'دال','shish':'شیش','taouk':'طاؤک','singaporean':'سنگاپورین','soft':'سافٹ','drink':'ڈرنک','tin':'ٹن','pack':'پیک','can':'کین','stuffed':'اسٹفڈ','tandoori':'تندوری','paratha':'پراٹھا','tavuk':'تاوک','shawaya':'شوایہ','tawa':'توا','turkish':'ترکش','tempura':'ٹیمپورا','zeera':'زیرہ','zinger':'زنگر','ginger':'جنجر','club':'کلب','grilled':'گرلڈ','kung':'کنگ','pao':'پاؤ','shashlik':'شاشلک','chilli':'چلی','lemon':'لیمن','pcs':'پیس','pc':'پیس','g':'گرام','400':'400','10':'10','6':'6','4':'4','1':'1'
};
/** Urdu KOT name: saved urduName wins; otherwise transliterate the dish
 *  name word-by-word so KOT always carries Urdu (catalogs imported
 *  without Urdu names printed English-only — owner report 2026-12-17). */
export function urduNameForItem(name: string, existing?: string): string {
  if (existing?.trim()) return existing.trim();
  const clean = String(name || '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  // Dish names transliterate, never translate (owner 2026-12-18: Fish
  // Crackers stays Fish Crackers in Urdu script). Dedupe repeats
  // ("Roti (Per Head) (Per Head)" must not print فی کس twice).
  const out: string[] = [];
  for (const w of clean.split(' ')) {
    const u = URDU_WORDS[w.toLowerCase()] || w;
    if (out[out.length - 1] === u) continue;
    if (out.slice(-2).join(' ') === u) continue;
    out.push(u);
  }
  return out.join(' ').replace('فی کس فی کس', 'فی کس');
}

/**
 * Urdu item names for KOT as raster (GS v 0): ESC/POS text cannot render
 * Urdu. Canvas draws each name in Jameel Noori Nastaleeq (cashier PC font
 * if installed) with Noto Nastaliq Urdu loaded as fallback, bold ~12pt
 * at 203dpi (34px), right-aligned under the English name.
 */
export async function buildKotUrduRasterBytes(
  items: OrderItem[],
  width: '80mm' | '72mm' | '58mm'
): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  if (typeof document === 'undefined') return out;
  const named = items.filter((it) => urduNameForItem(it.name, it.urduName));
  if (named.length === 0) return out;
  try {
    const FontFaceCtor = (window as unknown as { FontFace?: typeof FontFace }).FontFace;
    if (FontFaceCtor && document.fonts && !document.fonts.check('34px "Noto Nastaliq Urdu"')) {
      const face = new FontFaceCtor(
        'Noto Nastaliq Urdu',
        'url(https://fonts.gstatic.com/s/notonastaliqurdu/v25/LhWNMUPbN-oZdNFcBy1-DJYsEoTq5pudx9LqKP1Z9Q.woff2)'
      );
      await Promise.race([face.load().then((f) => document.fonts.add(f)), new Promise((r) => setTimeout(r, 2500))]);
    }
  } catch { /* system Nastaleeq fallback still draws */ }
  const paperDots = width === '58mm' ? 384 : 576;
  const indentDots = Math.round(paperDots * (10 / 42));
  for (const it of named) {
    try {
      const text = urduNameForItem(it.name, it.urduName);
      const canvas = document.createElement('canvas');
      const measure = canvas.getContext('2d');
      if (!measure) continue;
      const font = '700 40px "Jameel Noori Nastaleeq", "Noto Nastaliq Urdu", serif';
      measure.font = font;
      const textW = Math.ceil(measure.measureText(text).width);
      const w = Math.min(paperDots, Math.max(8, Math.ceil((indentDots + textW + 8) / 8) * 8));
      const h = 64;
      canvas.width = w; canvas.height = h;
      const cx = canvas.getContext('2d');
      if (!cx) continue;
      cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, w, h);
      cx.fillStyle = '#000000'; cx.font = font; cx.textBaseline = 'middle'; cx.direction = 'rtl';
      cx.fillText(text, w - 4, h / 2 + 2);
      const data = cx.getImageData(0, 0, w, h);
      out.set(it.lineId || it.name, concatBytes([packLogoRaster(data.data, w, h), new Uint8Array([0x0a])]));
    } catch { /* one bad name never blocks the KOT */ }
  }
  return out;
}

export function buildEscPosKot(
  ticket: {
    orderNumber: string;
    channel: string;
    tableName?: string;
    tableLocation?: string;
    waiterOrCashier: string;
    items: OrderItem[];
    orderNote?: string;
  },
  branchName: string,
  width: '80mm' | '72mm' | '58mm' = '80mm',
  urduRasterByItem?: Map<string, Uint8Array>,
  // Server-side callers (mobile print payload) pass the tenant branding
  // saved on the server, so the APK prints the exact same saved Print
  // Designer template as the web — never its own layout. Browser callers
  // omit it and keep reading the locally synced branding.
  branding?: ReceiptBranding
): { bytes: Uint8Array; textPreview: string } {
  // Phase 04 Binding: if a saved Print Designer KOT template exists, use the canonical renderer
  // while strictly preserving KOT rules (bold ~12pt non-stretched items, Urdu raster, no sheet/branch/kitchen number).
  const kotBranding = (branding ?? loadReceiptBranding()) as unknown as { printDesigner?: string };
  if (typeof kotBranding?.printDesigner === 'string' && kotBranding.printDesigner.trim()) {
    try {
      const parsed = JSON.parse(kotBranding.printDesigner);
      const kotBlocks: DesignerBlock[] | null =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.KOT?.blocks)
          ? parsed.KOT.blocks
          : null;
      if (kotBlocks && kotBlocks.length > 0) {
        const paperMm: PaperWidthMm = width === '58mm' ? 58 : width === '72mm' ? 72 : (parsed?.KOT?.paperWidthMm || 80);
        const rendered = renderCanonicalDocument({
          blocks: kotBlocks,
          paperWidthMm: paperMm,
          snapshot: {
            documentType: 'KOT',
            orderNumber: ticket.orderNumber,
            channel: ticket.channel,
            createdAt: new Date().toISOString(),
            tableName: ticket.tableName,
            floorSectionName: ticket.tableLocation,
            waiterOrCashier: ticket.waiterOrCashier,
            orderNote: ticket.orderNote,
            businessName: branchName || 'Kitchen',
            taxConfigured: false,
            items: ticket.items.map((it) => ({
              itemId: it.itemId,
              lineId: it.lineId,
              name: it.name,
              urduName: urduNameForItem(it.name, it.urduName),
              qty: it.qty,
              courseNo: it.courseNo || 1,
              station: it.station,
              modifiers: it.modifiers,
              note: it.note,
            })),
          },
        });
        if (rendered.ok) {
          const urduByLine = new Map<string, Uint8Array>();
          if (urduRasterByItem) {
            for (const it of ticket.items) {
              const r = urduRasterByItem.get(it.lineId) || urduRasterByItem.get(it.name);
              const u = urduNameForItem(it.name, it.urduName);
              if (r && u) urduByLine.set(u.trim(), r);
            }
          }
          return {
            bytes: encodeCanonicalEscPosBytes(rendered, { urduRasterByLine: urduByLine }),
            textPreview: rendered.whatsappText,
          };
        }
      }
    } catch {
      // Fall through to legacy ESC/POS KOT renderer safely
    }
  }
  const cols = width === '58mm' ? 32 : 42;
  const rule = '='.repeat(cols);
  const thin = '-'.repeat(cols);
  // Clean, open layout in the printer's normal font. No double-width or
  // double-height characters: stretched glyphs were hard to read in kitchen.
  // Quantity gets its own boxed column so it can be read at a glance.
  const qtyCol = 10; // "[ 2 x ] " style column
  const nameCols = cols - qtyCol;
  const wrap = (text: string, max: number): string[] => {
    const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    const out: string[] = []; let cur = '';
    for (const w of words) {
      if (w.length > max) { if (cur) out.push(cur); for (let i = 0; i < w.length; i += max) out.push(w.slice(i, i + max)); cur = ''; continue; }
      if (cur && cur.length + 1 + w.length > max) { out.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  };
  const qtyLabel = (qty: number) => `[ ${qty} x ]`.padEnd(qtyCol);
  const itemLines = (it: OrderItem): string[] => {
    const name = `${it.name}${it.qty % 1 === 0.5 ? ' (Half)' : ''}`;
    const out = wrap(name, nameCols).map((nl, i) => `${i === 0 ? qtyLabel(it.qty) : ' '.repeat(qtyCol)}${nl}`);
    const urdu = urduNameForItem(it.name, it.urduName); if (urdu) out.push(`${' '.repeat(qtyCol)}${urdu}`);
    const meta = [`Course ${it.courseNo || 1}`, it.station].filter(Boolean).join('  |  ');
    if (meta) out.push(`${' '.repeat(qtyCol)}${meta}`);
    if (it.modifiers.length > 0) for (const nl of wrap(`+ ${it.modifiers.map((m) => m.label).join(', ')}`, nameCols)) out.push(`${' '.repeat(qtyCol)}${nl}`);
    if (it.note) for (const nl of wrap(`NOTE: ${it.note}`, nameCols)) out.push(`${' '.repeat(qtyCol)}${nl}`);
    return out;
  };
  const time = new Date().toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' });
  const tableLine = ticket.tableName ? `Table: ${ticket.tableName}` : ticket.channel.replace(/_/g, ' ');
  const lines: string[] = [
    centerLine('KITCHEN ORDER (KOT)', cols),
    rule,
    padRow(`Order ${ticket.orderNumber}`, time, cols),
    tableLine,
    ...(ticket.tableLocation ? [ticket.tableLocation] : []),
    padRow('By', ticket.waiterOrCashier, cols),
    rule,
    `${'QTY'.padEnd(qtyCol)}ITEM`,
    thin,
  ];
  for (const it of ticket.items) {
    lines.push(...itemLines(it));
    lines.push(thin);
  }
  if (ticket.orderNote) {
    lines.push(...wrap(`CHECK NOTE: ${ticket.orderNote}`, cols));
    lines.push(rule);
  }
  const textPreview = lines.join('\n');

  const bold = (on: boolean) => new Uint8Array([ESC, 0x45, on ? 1 : 0]);
  const align = (n: number) => new Uint8Array([ESC, 0x61, n]);
  const txt = (t: string) => encoder.encode(t);
  // ESC 3 n: generous line spacing (open, airy). GS ! 0: normal size only.
  const parts: Uint8Array[] = [
    new Uint8Array([ESC, 0x40, GS, 0x21, 0x00, ESC, 0x33, 38]),
    align(1), bold(true), new Uint8Array([GS, 0x21, 0x01]), txt('KITCHEN ORDER (KOT)\n'), new Uint8Array([GS, 0x21, 0x00]), bold(false),
    align(0), txt(`${rule}\n`),
    bold(true), txt(`${padRow(`Order ${ticket.orderNumber}`, time, cols)}\n`),
    new Uint8Array([GS, 0x21, 0x01]), txt(`${tableLine}\n`), new Uint8Array([GS, 0x21, 0x00]),
    ...(ticket.tableLocation ? [txt(`${ticket.tableLocation}\n`)] : []), bold(false),
    txt(`${padRow('By', ticket.waiterOrCashier, cols)}\n${rule}\n`),
    bold(true), txt(`${'QTY'.padEnd(qtyCol)}ITEM\n`), bold(false), txt(`${thin}\n`),
  ];
  for (const it of ticket.items) {
    const ls = itemLines(it);
    // Item line: bold + double-HEIGHT only (never double-width/stretch)
    // so quantity + name read big (~12pt) in the kitchen.
    parts.push(bold(true), new Uint8Array([GS, 0x21, 0x01]), txt(`${ls[0]}\n`), new Uint8Array([GS, 0x21, 0x00]), bold(false));
    const urduRaster = urduRasterByItem?.get(it.lineId) || urduRasterByItem?.get(it.name);
    if (urduRaster) parts.push(urduRaster);
    for (const nl of ls.slice(1)) {
      // Urdu name prints as raster above; raw UTF-8 Urdu garbles on
      // ESC/POS printers, so never send it as text bytes.
      if (nl.trim() === urduNameForItem(it.name, it.urduName)) continue;
      parts.push(txt(`${nl}\n`));
    }
    parts.push(txt(`${thin}\n`));
  }
  if (ticket.orderNote) {
    parts.push(bold(true));
    for (const nl of wrap(`CHECK NOTE: ${ticket.orderNote}`, cols)) parts.push(txt(`${nl}\n`));
    parts.push(bold(false), txt(`${rule}\n`));
  }
  // Restore default line spacing before cut.
  parts.push(new Uint8Array([ESC, 0x32]), txt('\n\n\n'), new Uint8Array([GS, 0x56, 0x42, 0x00]));
  return { bytes: concatBytes(parts), textPreview };
}

export function stockTransferStatusLabel(status: string): string {
  switch (String(status || '').toUpperCase()) {
    case 'REQUESTED': return 'Requested';
    case 'APPROVED': return 'Approved';
    case 'DISPATCHED':
    case 'ISSUED_IN_TRANSIT': return 'Dispatched (In Transit)';
    case 'RETURNED': return 'Returned';
    case 'RECEIVED': return 'Received';
    case 'CANCELLED': return 'Cancelled';
    default: return String(status || '').replace(/_/g, ' ');
  }
}

export interface StockTransferChallanLine {
  ingredientName: string;
  unit: string;
  requestedQty: number;
  issuedQty?: number;
  receivedQty?: number;
  unitCostPaisa?: number;
  lotNumber?: string;
}

export interface StockTransferChallanParams {
  branchName?: string;
  transferNo: string;
  kind?: string;
  status: string;
  /** Receipt title override, e.g. STOCK MOVEMENT RECEIPT / STOCK ISSUE NOTE. */
  title?: string;
  /** OUT (stock gaya) / IN (stock aaya) / RETURN (wapas gaya). */
  direction?: 'OUT' | 'IN' | 'RETURN';
  approvedBy?: string;
  journalId?: string;
  fromWarehouseLabel: string;
  toWarehouseLabel: string;
  requestedBy?: string;
  issuedBy?: string;
  receivedBy?: string;
  createdAt?: string;
  lines: StockTransferChallanLine[];
  totalValuePaisa: number;
}

function formatTransferQty(qty: number): string {
  return String(Number((Number(qty) || 0).toFixed(3)));
}

export interface ZReportPrintParams {
  branchName: string;
  shiftNumber: number;
  cashierName: string;
  isSealed: boolean;
  orderCount: number;
  grossSalesPaisa: number;
  discountsPaisa: number;
  taxPaisa: number;
  serviceChargePaisa?: number;
  netSalesPaisa: number;
  cashSalesPaisa: number;
  digitalSalesPaisa: number;
  udhaarSalesPaisa: number;
  openingFloatPaisa: number;
  payInPaisa: number;
  payOutPaisa: number;
  cashDropPaisa?: number;
  retainedFloatPaisa?: number;
  denominations?: Record<string, number>;
  expectedCashPaisa: number;
  countedCashPaisa: number | null;
  variancePaisa: number | null;
}

/**
 * Z-Report ESC/POS builder — ek hi template web aur mobile (APK) ke liye.
 * Web printZReport bhi yahi chalata hai; server mobile print-payload bhi
 * yahi bytes bhejta hai, APK apna layout nahi banati (Assad 2026-12-19).
 */
export function buildEscPosZReport(params: ZReportPrintParams): { bytes: Uint8Array; textPreview: string } {
  const cols = 42;
  const rule = '-'.repeat(cols);
  const textPreview = [
    centerLine(`DAILY Z-REPORT SHIFT #${params.shiftNumber}`, cols),
    centerLine(params.branchName, cols),
    rule,
    padRow('Status', params.isSealed ? 'SEALED' : 'LIVE X-SNAPSHOT', cols),
    padRow('Cashier', params.cashierName, cols),
    padRow('Paid Bills', String(params.orderCount), cols),
    rule,
    padRow('Gross Sales (incl. service)', formatPKR(params.grossSalesPaisa), cols),
    padRow('Discounts', `-${formatPKR(params.discountsPaisa)}`, cols),
    ...(params.serviceChargePaisa ? [padRow('incl. Service Charges', formatPKR(params.serviceChargePaisa), cols)] : []),
    ...(params.taxPaisa ? [padRow('Fiscal Tax', formatPKR(params.taxPaisa), cols)] : []),
    padRow('Net Sales', formatPKR(params.netSalesPaisa), cols),
    padRow('Total Collected', formatPKR(params.cashSalesPaisa + params.digitalSalesPaisa + params.udhaarSalesPaisa), cols),
    rule,
    padRow('Cash Sales', formatPKR(params.cashSalesPaisa), cols),
    padRow('Digital Sales', formatPKR(params.digitalSalesPaisa), cols),
    padRow('Udhaar/Corp', formatPKR(params.udhaarSalesPaisa), cols),
    padRow('Opening Float', formatPKR(params.openingFloatPaisa), cols),
    padRow('Cash In', formatPKR(params.payInPaisa), cols),
    padRow('Cash Out', `-${formatPKR(params.payOutPaisa)}`, cols),
    padRow('Expected Drawer', formatPKR(params.expectedCashPaisa), cols),
    ...(params.cashDropPaisa ? [padRow('Safe/Bank Drop', formatPKR(params.cashDropPaisa), cols)] : []),
    ...(params.retainedFloatPaisa ? [padRow('Till Bakaya Next Open', formatPKR(params.retainedFloatPaisa), cols)] : []),
    ...(params.denominations ? Object.entries(params.denominations).sort((a, b) => Number(b[0]) - Number(a[0])).map(([v, c]) => padRow(`Rs ${Number(v).toLocaleString()} x ${c}`, formatPKR(Number(v) * c * 100), cols)) : []),
    ...(params.countedCashPaisa !== null ? [padRow('Counted Cash', formatPKR(params.countedCashPaisa || 0), cols)] : []),
    ...(params.variancePaisa !== null ? [padRow('Variance', formatPKR(params.variancePaisa || 0), cols)] : []),
    rule,
  ].join('\n');
  const bytes = concatBytes([
    new Uint8Array([ESC, 0x40]),
    encoder.encode(`${textPreview}\n\n\n`),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ]);
  return { bytes, textPreview };
}

/** Thermal stock transfer challan (Store Issue Note) — same header/footer design as the receipt. */
export function buildEscPosStockTransferChallan(
  params: StockTransferChallanParams,
  width: '80mm' | '72mm' | '58mm' = '80mm',
  branding: ReceiptBranding = loadReceiptBranding(),
  logoBytes?: Uint8Array | null
): { bytes: Uint8Array; textPreview: string } {
  const cols = width === '58mm' ? 32 : 42;
  const rule = '-'.repeat(cols);
  const pf = resolvePrintFields(branding);
  const directionLabel =
    params.direction === 'IN'
      ? 'STOCK IN (Received)'
      : params.direction === 'RETURN'
        ? 'STOCK RETURN (Wapas)'
        : params.direction === 'OUT'
          ? 'STOCK OUT (Issued)'
          : '';
  const lines: string[] = [
    ...buildReceiptHeaderLines(branding, params.branchName || '', cols, {
      title: params.title || 'STOCK TRANSFER CHALLAN',
    }),
    rule,
    ...(directionLabel ? [centerLine(`*** ${directionLabel} ***`, cols)] : []),
    padRow(`Ref: ${params.transferNo}`, stockTransferStatusLabel(params.status), cols),
    padRow(
      params.kind ? params.kind.replace(/_/g, ' ') : 'Store Issue Note',
      params.createdAt
        ? new Date(params.createdAt).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })
        : '',
      cols
    ),
    `From: ${params.fromWarehouseLabel}`.slice(0, cols),
    `To:   ${params.toWarehouseLabel}`.slice(0, cols),
    ...(params.requestedBy ? [padRow('Requested By', params.requestedBy, cols)] : []),
    ...(params.approvedBy ? [padRow('Approved By', params.approvedBy, cols)] : []),
    ...(params.issuedBy ? [padRow('Issued By', params.issuedBy, cols)] : []),
    ...(params.receivedBy ? [padRow('Received By', params.receivedBy, cols)] : []),
    ...(params.journalId ? [padRow('Ledger Journal', params.journalId, cols)] : []),
    rule,
    ...params.lines.flatMap((line) => {
      const lineValuePaisa = Math.round((Number(line.requestedQty) || 0) * (Number(line.unitCostPaisa) || 0));
      const detail = [
        (line.issuedQty || 0) > 0 ? `Issued ${formatTransferQty(line.issuedQty || 0)} ${line.unit}` : '',
        (line.receivedQty || 0) > 0 ? `Received ${formatTransferQty(line.receivedQty || 0)} ${line.unit}` : '',
        line.lotNumber ? `Lot ${line.lotNumber}` : '',
      ].filter(Boolean).join(' · ');
      return [
        padRow(`${formatTransferQty(line.requestedQty)} ${line.unit} x ${line.ingredientName}`, lineValuePaisa > 0 ? formatPKR(lineValuePaisa) : '', cols),
        ...(detail ? [`   ${detail}`.slice(0, cols)] : []),
      ];
    }),
    rule,
    padRow('TOTAL VALUE', formatPKR(params.totalValuePaisa || 0), cols),
    padRow('Lines', String(params.lines.length), cols),
    rule,
    '',
    padRow('Issued By: __________', 'Received By: __________', cols),
    ...buildReceiptFooterLines(branding, cols),
  ];
  const textPreview = lines.join('\n');
  const bytes = concatBytes([
    new Uint8Array([ESC, 0x40]),
    ...(logoBytes && pf.logo ? [logoBytes] : []),
    new Uint8Array([ESC, 0x61, 0x01, ESC, 0x45, 0x01]),
    encoder.encode(`${lines[0] || 'STOCK TRANSFER CHALLAN'}\n`),
    new Uint8Array([ESC, 0x45, 0x00, ESC, 0x61, 0x00]),
    encoder.encode(`${lines.slice(1).join('\n')}\n\n\n`),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ]);
  return { bytes, textPreview };
}


export interface RecipeCardLine {
  ingredientName: string;
  /** Quantity for one portion. */
  qtyPerPortion: number;
  unit: string;
  /** Cost of this line for one portion, when costing data exists. */
  costPerPortionPaisa?: number;
  prepNote?: string;
}

export interface RecipeCardParams {
  branchName?: string;
  dishName: string;
  category?: string;
  station?: string;
  /** Base recipe yield the ingredient quantities belong to. */
  yieldQty?: number;
  yieldUnit?: string;
  lines: RecipeCardLine[];
  /** Total recipe cost for one portion, when available. */
  costPerPortionPaisa?: number;
  sellingPricePaisa?: number;
  portionSpec?: string;
  methodSteps?: string[];
  notes?: string[];
  allergens?: string[];
}

function wrapThermalText(text: string, cols: number, indent = ''): string[] {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const out: string[] = [];
  let current = indent;
  for (const word of words) {
    if (current.trim() && current.length + 1 + word.length > cols) {
      out.push(current);
      current = `${indent}${word}`;
    } else {
      current = current.trim() ? `${current} ${word}` : `${indent}${word}`;
    }
  }
  if (current.trim()) out.push(current.slice(0, cols));
  return out;
}

/** Thermal recipe card for the POS/receipt printer — dish, per-portion ingredients, cost and method. */
export function buildEscPosRecipeCard(
  params: RecipeCardParams,
  width: '80mm' | '72mm' | '58mm' = '80mm',
  branding: ReceiptBranding = loadReceiptBranding(),
  logoBytes?: Uint8Array | null
): { bytes: Uint8Array; textPreview: string } {
  const cols = width === '58mm' ? 32 : 42;
  const rule = '-'.repeat(cols);
  const pf = resolvePrintFields(branding);
  const yieldLabel =
    params.yieldQty && params.yieldQty !== 1
      ? `Base yield: ${formatTransferQty(params.yieldQty)} ${params.yieldUnit || 'portions'}`
      : 'Per portion';
  const lines: string[] = [
    ...buildReceiptHeaderLines(branding, params.branchName || '', cols, { title: 'RECIPE CARD' }),
    rule,
    centerLine(params.dishName.toUpperCase(), cols),
    ...(params.category || params.station
      ? [centerLine([params.category, params.station].filter(Boolean).join(' · '), cols)]
      : []),
    padRow(yieldLabel, new Date().toLocaleDateString('en-PK'), cols),
    ...(params.portionSpec ? wrapThermalText(`Portion: ${params.portionSpec}`, cols) : []),
    rule,
    centerLine('INGREDIENTS (PER PORTION)', cols),
    ...(params.lines.length === 0
      ? [centerLine('No recipe ingredients mapped yet.', cols)]
      : params.lines.flatMap((line) => [
          padRow(
            `${formatTransferQty(line.qtyPerPortion)} ${line.unit} x ${line.ingredientName}`,
            line.costPerPortionPaisa ? formatPKR(line.costPerPortionPaisa) : '',
            cols
          ),
          ...(line.prepNote ? wrapThermalText(line.prepNote, cols, '   ') : []),
        ])),
    rule,
    ...(params.costPerPortionPaisa
      ? [padRow('RECIPE COST / PORTION', formatPKR(params.costPerPortionPaisa), cols)]
      : []),
    ...(params.sellingPricePaisa
      ? [padRow('Menu Price', formatPKR(params.sellingPricePaisa), cols)]
      : []),
    ...((params.methodSteps || []).length > 0
      ? [
          rule,
          centerLine('METHOD', cols),
          ...(params.methodSteps || []).flatMap((step, idx) =>
            wrapThermalText(`${idx + 1}. ${step}`, cols)
          ),
        ]
      : []),
    ...((params.notes || []).length > 0
      ? [rule, ...(params.notes || []).flatMap((note) => wrapThermalText(note, cols))]
      : []),
    ...((params.allergens || []).length > 0
      ? [wrapThermalText(`Allergens: ${(params.allergens || []).join(', ')}`, cols)].flat()
      : []),
    rule,
    ...buildReceiptFooterLines(branding, cols),
  ];
  const textPreview = lines.join('\n');
  const bytes = concatBytes([
    new Uint8Array([ESC, 0x40]),
    ...(logoBytes && pf.logo ? [logoBytes] : []),
    new Uint8Array([ESC, 0x61, 0x01, ESC, 0x45, 0x01]),
    encoder.encode(`${lines[0] || 'RECIPE CARD'}\n`),
    new Uint8Array([ESC, 0x45, 0x00, ESC, 0x61, 0x00]),
    encoder.encode(`${lines.slice(1).join('\n')}\n\n\n`),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ]);
  return { bytes, textPreview };
}

/**
 * Print Centre template gallery: every print design rendered from the SAME
 * builders that print on paper, with the owner's branding/fields applied.
 * Receipt and pre-bill share one header/footer design; KOT is kitchen-only.
 */
export function buildPrintTemplatePreviews(
  branding: ReceiptBranding,
  branchName: string,
  width: '80mm' | '72mm' | '58mm' = '80mm'
): Array<{ id: string; title: string; textPreview: string; hasLogo: boolean }> {
  const item = (name: string, qty: number, unitPricePaisa: number, station: string): OrderItem => ({
    lineId: `sample-${name}`, menuItemId: 'sample', name, qty, unitPricePaisa,
    discountPaisa: 0, station: station as OrderItem['station'], modifiers: [],
  } as unknown as OrderItem);
  const items = [item('Chicken Karahi (Half)', 1, 145000, 'Karahi'), item('Garlic Naan', 4, 12000, 'Tandoor'), item('Mint Margarita', 2, 35000, 'Drinks')];
  const sampleOrder = {
    id: 'sample', orderNumber: 'A-1024', idempotencyKey: 'sample', shiftId: 'sample',
    channel: 'DINE_IN', tableName: 'Table 7', customerName: 'Guest',
    deliveryFeePaisa: 0, status: 'PAID', items,
    subtotalPaisa: 263000, discountPaisa: 0, taxPaisa: 0, taxRateLabel: 'Tax',
    tipPaisa: 0, serviceChargePaisa: 0, totalPaisa: 263000,
    tenders: [{ method: 'CASH', amountPaisa: 263000 }], changeDuePaisa: 0,
    createdAt: new Date().toISOString(), paidAt: new Date().toISOString(),
  } as unknown as Order;
  const hasLogo = Boolean(resolvePrintFields(branding).logo && branding.logoUrl?.trim());
  return [
    { id: 'RECEIPT', title: 'Paid Receipt', hasLogo,
      textPreview: buildEscPosReceipt(sampleOrder, branchName, width, false, branding).textPreview },
    { id: 'PRE_BILL', title: 'Guest Check (Pre-Bill)', hasLogo,
      textPreview: buildEscPosPreBill({
        branchName, tableName: 'Table 7', guestsCount: 4, items,
        subtotalPaisa: 263000, discountPaisa: 0, serviceChargePaisa: 0,
        cashTaxPaisa: 0, digitalTaxPaisa: 0, cashTotalPaisa: 263000,
        digitalTotalPaisa: 263000, customerName: 'Guest',
      }, width, branding).textPreview },
    { id: 'KOT', title: 'Kitchen Order Ticket (KOT)', hasLogo: false,
      textPreview: buildEscPosKot({
        orderNumber: 'A-1024', channel: 'DINE_IN', tableName: 'Table 7',
        waiterOrCashier: 'Waiter', items,
      }, branchName, width).textPreview },
    { id: 'TRANSFER_CHALLAN', title: 'Stock Transfer Challan', hasLogo,
      textPreview: buildEscPosStockTransferChallan({
        branchName,
        transferNo: 'SIN-1001',
        kind: 'KITCHEN_REQUISITION',
        status: 'ISSUED_IN_TRANSIT',
        fromWarehouseLabel: 'Main Warehouse (WH-MAIN)',
        toWarehouseLabel: 'Kitchen Warehouse (WH-KITCHEN)',
        requestedBy: 'Kitchen Chef',
        issuedBy: 'Storekeeper',
        createdAt: new Date().toISOString(),
        lines: [
          { ingredientName: 'Chicken Boneless Breast', unit: 'kg', requestedQty: 10, issuedQty: 10, unitCostPaisa: 78000 },
          { ingredientName: 'Fresh Tomatoes (Mandi)', unit: 'kg', requestedQty: 5, issuedQty: 5, unitCostPaisa: 14000 },
        ],
        totalValuePaisa: 850000,
      }, width, branding).textPreview },
    { id: 'RECIPE_CARD', title: 'Recipe Card', hasLogo,
      textPreview: buildEscPosRecipeCard({
        branchName,
        dishName: 'Chicken Karahi (Half)',
        category: 'Karahi',
        station: 'Karahi',
        lines: [
          { ingredientName: 'Chicken Boneless Breast', qtyPerPortion: 0.35, unit: 'kg', costPerPortionPaisa: 27300 },
          { ingredientName: 'Fresh Tomatoes (Mandi)', qtyPerPortion: 0.15, unit: 'kg', costPerPortionPaisa: 2100 },
        ],
        costPerPortionPaisa: 29400,
        sellingPricePaisa: 145000,
      }, width, branding).textPreview },
    { id: 'TEST', title: 'Printer Test Slip', hasLogo: false,
      textPreview: buildEscPosTestSlip(branchName, width).textPreview },
  ];
}

function loadPersistedSettings(): Partial<HardwareHubState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(scopedKey(STORAGE_KEY));
    if (!raw) return {};
    return JSON.parse(raw) as Partial<HardwareHubState>;
  } catch {
    return {};
  }
}

function loadFailedKotQueue(): FailedKotRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(scopedKey(FAILED_KOT_KEY));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as FailedKotRecord[]) : [];
  } catch {
    return [];
  }
}

class HardwareHubController {
  private state: HardwareHubState;
  private listeners = new Set<() => void>();
  private usbPrinter: UsbDeviceLike | null = null;
  // Server printer registry + routing (Hardware settings). Owner-set
  // printer primary hai; printerFallbackEnabled (default ON) ho to
  // primary band/na mile par doosra available printer fallback banta
  // hai. OFF ho to purana sakht routing (bill/Z USB, KOT Bluetooth).
  private routingPrinters: PrinterProfile[] | null = null;
  private routingConfig: PrintRoutingConfig | null = null;
  private routingKitchens: KitchenProfile[] | null = null;
  public setPrintRoutingConfig(
    printers?: PrinterProfile[] | null,
    routing?: PrintRoutingConfig | null,
    kitchens?: KitchenProfile[] | null
  ) {
    if (printers && printers.length > 0) this.routingPrinters = printers;
    if (routing) this.routingConfig = routing;
    if (kitchens && kitchens.length > 0) this.routingKitchens = kitchens;
    if (this.routingPrinters) {
      // Routed USB receipt/Z printer must reconnect on load even when the
      // terminal transport was last saved as Bluetooth/OS (owner: Z and
      // documents silently queued because USB never reconnected).
      const usbRouted = [this.routedReceiptPrinter(), this.routedZReportPrinter()].some((x) => x?.transport === 'USB' || x?.transport === 'SERIAL');
      if (usbRouted && !this.usbPrinter && !this.serialPrinter) void this.reconnectUsbPrinter();
      this.registerBluetoothPrinters(
        this.routingPrinters.filter((x) => x.transport === 'BLUETOOTH' && x.bluetoothPrinterName).map((x) => x.bluetoothPrinterName as string)
      );
    }
  }
  private routedReceiptPrinter(): PrinterProfile | null {
    return this.routingPrinters
      ? resolveReceiptPrinter(this.routingPrinters, this.routingConfig, this.routingKitchens)
      : null;
  }
  private routedZReportPrinter(): PrinterProfile | null {
    return this.routingPrinters
      ? resolveZReportPrinter(this.routingPrinters, this.routingConfig, this.routingKitchens)
      : null;
  }
  private routedKotPrinter(kitchen?: KitchenProfile | null): PrinterProfile | null {
    return this.routingPrinters
      ? resolveKotPrinter(this.routingPrinters, this.routingConfig, this.routingKitchens, kitchen)
      : null;
  }
  private usbOutEndpoint = 1;
  private serialPrinter: SerialPortLike | null = null;
  private serialScale: SerialPortLike | null = null;
  private blePrinter: BleDeviceLike | null = null;
  private bleWriteChar: BleCharacteristicLike | null = null;
  private bleDevices = new Map<string, { device: BleDeviceLike; writeChar: BleCharacteristicLike | null }>();
  private bleListenerDevices = new WeakSet<object>();
  private bleAdvertisementDevices = new WeakSet<object>();
  private wakeLock: { release(): Promise<void> } | null = null;
  private bleReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private bleReconnectAttempts = 0;
  private bleReconnectInFlight = new Map<string, Promise<boolean>>();
  // Pairing ke dauran background reconnect/keepalive/advertisement kicks
  // band (owner 2026-12-19: pair karte hue browser "not responding").
  // Wajah: picker/gatt.connect ke sath 10s interval, focus kicks,
  // PrintStation loop aur advertisementreceived (har chand sau ms)
  // sab ek hi GATT device par concurrent connect/disconnect chala rahe
  // thay; Windows Chrome BLE stack is race par renderer wedge kar deta
  // hai. Timeout sirf promise settle karta tha, race khatam nahi karta tha.
  private blePairingInProgress = false;
  private bleAttachInFlight = new Map<string, Promise<void>>();
  private bleNextReconnectAt = new Map<string, number>();
  private bleReconnectFailures = new Map<string, number>();
  private lastEmitSerialized = new Map<string, string>();
  private bleLastWriteAt = 0;
  private bleWriteQueue: Promise<unknown> = Promise.resolve();
  private scaleReaderActive = false;

  constructor() {
    const saved = loadPersistedSettings();
    const initialTransport: PrinterTransport =
      saved.printerTransport === 'USB'
        ? 'USB'
        : saved.printerTransport === 'NETWORK_IP'
          ? 'NETWORK_IP'
          : saved.printerTransport === 'BLUETOOTH' && saved.bluetoothPrinterName
            ? 'BLUETOOTH'
            : 'OS_PRINT';
    this.state = {
      printerTransport: initialTransport,
      printerDeviceName:
        initialTransport === 'USB'
          ? `USB Printer (${saved.usbPrinterName || 'connect in Hardware settings'})`
          : initialTransport === 'NETWORK_IP' && saved.networkPrinterIp
          ? `LAN Thermal (${saved.networkPrinterIp}:${saved.networkPrinterPort || 9100})`
          : initialTransport === 'BLUETOOTH'
            ? `Bluetooth Printer (${saved.bluetoothPrinterName})`
            : 'OS System Printer Spooler (80mm / 58mm / PDF)',
      printerPaperWidth: saved.printerPaperWidth === '58mm' || saved.printerPaperWidth === '72mm' ? saved.printerPaperWidth : '80mm',
      networkPrinterIp: saved.networkPrinterIp || '',
      networkPrinterPort: typeof saved.networkPrinterPort === 'number' ? saved.networkPrinterPort : 9100,
      kotPrinterIp: saved.kotPrinterIp || '',
      // POS receipt auto-prints on checkout by default (owner order);
      // only an explicit OFF in Hardware settings stops it.
      autoPrintReceipt: saved.autoPrintReceipt !== false,
      autoPrintKot: saved.autoPrintKot === true || saved.kdsDisplayEnabled === false,
      kdsDisplayEnabled: saved.kdsDisplayEnabled !== false,
      kotPrinterTransport:
        saved.kotPrinterTransport === 'LAN' || saved.kotPrinterTransport === 'OS_PRINT'
          ? saved.kotPrinterTransport
          : 'BLUETOOTH',
      bluetoothPrinterName: saved.bluetoothPrinterName || '',
      bluetoothPrinterConnected: false,
      usbPrinterName: saved.usbPrinterName || '',
      usbPrinterConnected: false,
      usbConnectionType: saved.usbConnectionType === 'SERIAL' || saved.usbConnectionType === 'WEBUSB' ? saved.usbConnectionType : (saved.usbPrinterName === 'USB Serial (COM)' ? 'SERIAL' : ''),
      bluetoothPrinters: [...new Set([...(saved.bluetoothPrinterName ? [saved.bluetoothPrinterName] : []), ...loadSavedBlePrinterNames()])].map((name) => ({ name, connected: false })),
      printStationTerminal: saved.printStationTerminal === true,
      failedKotQueue: loadFailedKotQueue(),
      drawerAutoKickOnCash: saved.drawerAutoKickOnCash !== false,
      drawerKickCount: typeof saved.drawerKickCount === 'number' ? saved.drawerKickCount : 0,
      lastDrawerKickAt: saved.lastDrawerKickAt || null,
      scaleTransport: 'MANUAL',
      scaleDeviceName: 'No scale connected',
      scaleRawGrams: 0,
      scaleTareOffsetGrams: 0,
      scaleConnected: false,
      jobs: [],
      lastPreviewJob: null,
    };
    // Paired Bluetooth printer: reconnect silently on load so the first
    // print does not report "not connected" after a page refresh.
    if (typeof window !== 'undefined') {
      // Saved printers reconnect on their own: page load, internet back,
      // tab visible again, window focus, laptop wake (pageshow), and a
      // slow background retry while any saved printer is disconnected.
      const kick = () => void this.reconnectAllBluetoothPrinters();
      setTimeout(kick, 800);
      window.addEventListener('online', kick);
      window.addEventListener('focus', kick);
      window.addEventListener('pageshow', kick);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) { kick(); void this.ensurePrinterWakeLock(); } });
      setInterval(() => { if (this.state.bluetoothPrinters.some((b) => !b.connected)) kick(); }, 10000);
      // USB printer dobara lagay/unplug ho to khud jud jaye — pehle sirf
      // page load par reconnect hota tha, cable hilne par bill queue mein atakta tha.
      const usbNav = navigator as unknown as { usb?: { addEventListener?: (t: string, fn: () => void) => void }; serial?: { addEventListener?: (t: string, fn: () => void) => void } };
      usbNav.usb?.addEventListener?.('connect', () => void this.reconnectUsbPrinter());
      usbNav.usb?.addEventListener?.('disconnect', () => { this.usbPrinter = null; this.patch({ usbPrinterConnected: false }); setTimeout(() => void this.reconnectUsbPrinter(), 1000); });
      usbNav.serial?.addEventListener?.('connect', () => void this.reconnectUsbPrinter());
      usbNav.serial?.addEventListener?.('disconnect', () => { this.serialPrinter = null; this.patch({ usbPrinterConnected: false }); setTimeout(() => void this.reconnectUsbPrinter(), 1000); });
      setInterval(() => { if (!this.state.usbPrinterConnected && (this.state.printerTransport === 'USB' || this.routingPrinters)) void this.reconnectUsbPrinter(); }, 10000);
      void this.ensurePrinterWakeLock();
      // Keepalive: BLE thermal printers sleep/drop when idle, then the
      // operator has to pair/select again. A harmless NUL byte every 20s
      // (only when idle, serialized with real prints) keeps the link up.
      setInterval(() => { void this.bleKeepalive(); }, 10000);
    }
    if (this.state.printerTransport === 'USB' && typeof window !== 'undefined') {
      setTimeout(() => void this.reconnectUsbPrinter(), 600);
    }
  }

  public getState(): HardwareHubState {
    return this.state;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    if (typeof window !== 'undefined') {
      const writeOnce = (key: string, value: string) => {
        if (this.lastEmitSerialized.get(key) === value) return;
        this.lastEmitSerialized.set(key, value);
        try { localStorage.setItem(key, value); } catch { /* ignore storage quota */ }
      };
      try {
        writeOnce(
          scopedKey(STORAGE_KEY),
          JSON.stringify({
            printerTransport:
              this.state.printerTransport === 'SERIAL' ? 'OS_PRINT' : this.state.printerTransport,
            usbPrinterName: this.state.usbPrinterName,
            usbConnectionType: this.state.usbConnectionType,
            printerPaperWidth: this.state.printerPaperWidth,
            networkPrinterIp: this.state.networkPrinterIp,
            networkPrinterPort: this.state.networkPrinterPort,
            kotPrinterIp: this.state.kotPrinterIp,
            autoPrintReceipt: this.state.autoPrintReceipt,
            autoPrintKot: this.state.autoPrintKot,
            kdsDisplayEnabled: this.state.kdsDisplayEnabled,
            kotPrinterTransport: this.state.kotPrinterTransport,
            bluetoothPrinterName: this.state.bluetoothPrinterName,
            printStationTerminal: this.state.printStationTerminal,
            drawerAutoKickOnCash: this.state.drawerAutoKickOnCash,
            drawerKickCount: this.state.drawerKickCount,
            lastDrawerKickAt: this.state.lastDrawerKickAt,
          })
        );
      } catch {
        // ignore storage quota
      }
      writeOnce(scopedKey(BLE_PRINTERS_KEY), JSON.stringify(this.state.bluetoothPrinters.map((b) => b.name)));
      writeOnce(scopedKey(FAILED_KOT_KEY), JSON.stringify(this.state.failedKotQueue));
    }
    for (const fn of this.listeners) fn();
  }

  private patch(next: Partial<HardwareHubState>) {
    this.state = { ...this.state, ...next };
    this.emit();
  }

  /** Universal receipt branding from Business Settings (logo/header/footer). */
  public setReceiptBranding(b: ReceiptBranding) { saveReceiptBranding(b); }

  public setPaperWidth(width: '80mm' | '72mm' | '58mm') {
    this.patch({ printerPaperWidth: width });
  }

  public setDrawerAutoKick(enabled: boolean) {
    this.patch({ drawerAutoKickOnCash: enabled });
  }

  public setAutoPrintReceipt(enabled: boolean) {
    this.patch({ autoPrintReceipt: enabled });
  }

  public setAutoPrintKot(enabled: boolean) {
    this.patch({ autoPrintKot: enabled });
  }

  /** KDS screen off = paper-KOT kitchen: auto KOT print is forced on. */
  public setKdsDisplayEnabled(enabled: boolean) {
    this.patch({
      kdsDisplayEnabled: enabled,
      ...(enabled ? {} : { autoPrintKot: true }),
    });
  }

  public setPrintStationTerminal(enabled: boolean) {
    this.patch({ printStationTerminal: enabled });
  }

  public setKotPrinterTransport(transport: KotPrinterTransport) {
    this.patch({ kotPrinterTransport: transport });
  }

  /**
   * KOT must auto-print whenever there is no KDS screen to see the order:
   * KDS module off, KDS display turned off on this terminal, or the
   * operator explicitly enabled auto-print alongside KDS.
   */
  public shouldAutoPrintKot(kdsModuleActive: boolean): boolean {
    return !kdsModuleActive || !this.state.kdsDisplayEnabled || this.state.autoPrintKot;
  }

  public isWebBluetoothSupported(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  /** Keep the cashier terminal awake while it owns a Bluetooth printer
   *  profile: PC/tab sleep is a main cause of BLE link drops. Screen wake
   *  lock is best-effort (browser may refuse); reconnect stays automatic. */
  public async ensurePrinterWakeLock(): Promise<void> {
    try {
      const nav = navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void>; addEventListener?(t: string, fn: () => void): void }> } };
      if (!nav.wakeLock || this.wakeLock || typeof document === 'undefined' || document.hidden) return;
      if (this.state.bluetoothPrinters.length === 0 && !this.state.printStationTerminal) return;
      const lock = await nav.wakeLock.request('screen');
      this.wakeLock = lock;
      lock.addEventListener?.('release', () => { if (this.wakeLock === lock) this.wakeLock = null; });
    } catch { /* wake lock refused: reconnect logic still applies */ }
  }

  private async bleKeepalive(): Promise<void> {
    if (this.blePairingInProgress) return;
    if (Date.now() - this.bleLastWriteAt < 15000) return;
    for (const [name, entry] of this.bleDevices) {
      if (!entry.writeChar || !entry.device.gatt?.connected) continue;
      const run = async () => {
        if (!entry.writeChar || !entry.device.gatt?.connected) return;
        if (Date.now() - this.bleLastWriteAt < 15000) return;
        try {
          // Gentle keepalive ONLY: write-with-response NUL made JP80-class
          // printers drop the link (no ack for a bare NUL), so the
          // keepalive itself was disconnecting the printer every cycle.
          // Use writeWithoutResponse when available; otherwise skip —
          // never force an acked write just to keep the link warm.
          if (entry.writeChar.writeValueWithoutResponse) {
            await withPrinterTimeout(entry.writeChar.writeValueWithoutResponse(new Uint8Array([0])), 3000, 'Bluetooth keepalive');
            this.bleLastWriteAt = Date.now();
          }
        } catch {
          // A failed keepalive must NOT mark the printer disconnected or
          // null the characteristic — the gattserverdisconnected event is
          // the only truth for link loss. Just try reconnect silently.
          this.scheduleBleReconnect();
        }
      };
      const result = this.bleWriteQueue.then(run, run);
      this.bleWriteQueue = result.catch(() => undefined);
      await result.catch(() => undefined);
    }
  }

  private noteBleReconnect(name: string, note: string) {
    if (this.state.bluetoothPrinters.find((b) => b.name === name)?.reconnectNote === note) return;
    this.patch({ bluetoothPrinters: this.state.bluetoothPrinters.map((b) => (b.name === name ? { ...b, connected: false, reconnectNote: note } : b)) });
  }

  private async attachBlePrinter(device: BleDeviceLike): Promise<void> {
    const key = device.name || 'Bluetooth Kitchen Printer';
    const inFlight = this.bleAttachInFlight.get(key);
    if (inFlight) return inFlight;
    const attempt = this.attachBlePrinterGuarded(device).finally(() => {
      if (this.bleAttachInFlight.get(key) === attempt) this.bleAttachInFlight.delete(key);
    });
    this.bleAttachInFlight.set(key, attempt);
    return attempt;
  }

  private async attachBlePrinterGuarded(device: BleDeviceLike): Promise<void> {
    // Overall deadline (owner 2026-12-19: Bluetooth connect timeout par
    // web app hang ho jati thi): har step ka apna timeout tha lekin sab
    // mil kar 40s+ "Connecting..." mein phansa dete thay aur panel poori
    // POS rok deta tha. Ab poora connect zyada se zyada 15s, phir saaf
    // error + retry, UI responsive rehti hai.
    try {
      await withPrinterTimeout(this.attachBlePrinterNow(device), 15000, 'Bluetooth connect');
    } catch (err) {
      try { device.gatt?.disconnect(); } catch { /* already gone */ }
      throw err;
    }
  }

  private async attachBlePrinterNow(device: BleDeviceLike): Promise<void> {
    if (!device.gatt) throw new Error('Bluetooth printer has no GATT service.');
    // Already connected with a live characteristic: do not re-run
    // gatt.connect()/service discovery — racing reconnects are what made
    // the printer flap on/off and demand re-pairing.
    const existingName = device.name || 'Bluetooth Kitchen Printer';
    const existing = this.bleDevices.get(existingName);
    if (existing?.device === device && existing.writeChar && device.gatt.connected) {
      this.patch({
        bluetoothPrinterName: existingName,
        bluetoothPrinterConnected: true,
        bluetoothPrinters: [...this.state.bluetoothPrinters.filter((b) => b.name !== existingName), { name: existingName, connected: true, lastConnectedAt: new Date().toISOString() }],
      });
      return;
    }
    let server: { getPrimaryServices(): Promise<BleServiceLike[]> };
    try {
      server = await withPrinterTimeout(device.gatt.connect(), 10000, 'Bluetooth connect');
    } catch (err) {
      // Clear a half-open link so the next automatic attempt starts clean.
      try { device.gatt.disconnect(); } catch { /* already gone */ }
      throw err;
    }
    const services = await withPrinterTimeout(server.getPrimaryServices(), 8000, 'Bluetooth service discovery');
    let writeChar: BleCharacteristicLike | null = null;
    for (const svc of services) {
      try {
        const chars = await withPrinterTimeout(svc.getCharacteristics(), 5000, 'Bluetooth characteristics');
        // Prefer write-WITH-response: ack flow control stops the printer
        // detaching mid-bill on large jobs (writeWithoutResponse floods it).
        writeChar =
          chars.find((c) => c.properties?.write) ||
          chars.find((c) => c.properties?.writeWithoutResponse) ||
          null;
        if (writeChar) break;
      } catch {
        // try next service
      }
    }
    if (!writeChar) throw new Error('No writable BLE characteristic found on this printer.');
    const bleName = device.name || 'Bluetooth Kitchen Printer';
    this.bleDevices.set(bleName, { device, writeChar });
    this.blePrinter = device;
    this.bleWriteChar = writeChar;
    this.bleReconnectAttempts = 0;
    if (!this.bleListenerDevices.has(device)) {
      this.bleListenerDevices.add(device);
      device.addEventListener?.('gattserverdisconnected', () => {
        const entry = this.bleDevices.get(bleName);
        if (entry) entry.writeChar = null;
        if (this.blePrinter === device) this.bleWriteChar = null;
        this.patch({
          bluetoothPrinterConnected: this.state.bluetoothPrinterName === bleName ? false : this.state.bluetoothPrinterConnected,
          bluetoothPrinters: this.state.bluetoothPrinters.map((b) => (b.name === bleName ? { ...b, connected: false } : b)),
        });
        // Thermal printers drop BLE when idle/asleep: reconnect on our own
        // instead of leaving the terminal "unconnected" until a manual pair.
        this.scheduleBleReconnect();
      });
    }
    this.patch({
      bluetoothPrinterName: bleName,
      bluetoothPrinterConnected: true,
      bluetoothPrinters: [...this.state.bluetoothPrinters.filter((b) => b.name !== bleName), { name: bleName, connected: true, lastConnectedAt: new Date().toISOString(), reconnectNote: undefined }],
      kotPrinterTransport: 'BLUETOOTH',
      // Pairing kitchen Bluetooth must NOT steal POS receipt routing:
      // receipt transport stays whatever Hardware routing selected
      // (USB/LAN/OS). Only an explicit receipt-printer choice changes it.
    });
  }

  /** Pair a Bluetooth (BLE) thermal printer. Must run from a user tap.
   *  Default: picker shows only the saved name (safe reconnect pairing).
   *  change=true (admin "Change Printer"): picker shows ALL Bluetooth
   *  devices so a different physical printer can be selected and saved —
   *  the first paired name is never cemented (owner 2026-12-18). */
  public async connectBluetoothPrinter(expectedName?: string, opts?: { change?: boolean }): Promise<{ ok: boolean; message: string; name?: string }> {
    const nav = navigator as unknown as {
      bluetooth?: {
        requestDevice(opts: Record<string, unknown>): Promise<BleDeviceLike>;
      };
    };
    if (!nav.bluetooth) {
      return {
        ok: false,
        message:
          'Web Bluetooth is browser mein available nahi. Chrome/Edge use karein, ya desktop app se printer pair karein — wo khud connected rakhta hai.',
      };
    }
    if (this.blePairingInProgress) {
      return { ok: false, message: 'Bluetooth pairing pehle se chal rahi hai. Ek lamha ruk kar dobara try karein.' };
    }
    this.blePairingInProgress = true;
    try {
      // Pair-once profile: when the saved printer name is known, the
      // browser picker shows ONLY that exact printer, so the POS/USB
      // printer's Bluetooth can never be picked for KOT by mistake.
      const target = (expectedName || '').trim();
      const device = await nav.bluetooth.requestDevice(
        opts?.change || !target
          ? { acceptAllDevices: true, optionalServices: BLE_PRINTER_SERVICES }
          : { filters: [{ name: target }], optionalServices: BLE_PRINTER_SERVICES }
      );
      if (!opts?.change && target && device.name && device.name !== target) {
        return { ok: false, message: `Selected printer ${device.name} is not the saved printer ${target}. Use Change Printer to save a different printer.` };
      }
      await this.attachBlePrinter(device);
      const name = device.name || this.state.bluetoothPrinterName;
      return { ok: true, name, message: `Bluetooth printer connected: ${name}` };
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      const msg = /cancel|user cancelled|no device selected/i.test(raw)
        ? 'Bluetooth pairing cancel ho gayi. Printer on karke Pair / Connect dobara dabayein.'
        : /timeout/i.test(raw)
          ? 'Bluetooth printer connect nahi hua (timeout). Printer on aur qareeb rakhein, phir Pair / Connect dobara dabayein. POS use karte rahein, app hang nahi hogi.'
          : raw || 'Bluetooth pairing fail ho gayi. Dobara try karein.';
      return { ok: false, message: msg };
    } finally {
      this.blePairingInProgress = false;
    }
  }

  private scheduleBleReconnect() {
    if (this.blePairingInProgress) return;
    if (this.bleReconnectTimer || this.state.bluetoothPrinters.length === 0) return;
    const delays = [2000, 5000, 10000, 20000, 30000];
    const delay = delays[Math.min(this.bleReconnectAttempts, delays.length - 1)];
    this.bleReconnectAttempts += 1;
    this.bleReconnectTimer = setTimeout(() => {
      this.bleReconnectTimer = null;
      void this.reconnectAllBluetoothPrinters().then(() => {
        if (this.state.bluetoothPrinters.some((b) => !b.connected)) this.scheduleBleReconnect();
      });
    }, delay);
  }

  /** Saved Bluetooth profile = exactly the registry kitchen printers.
   *  Stale names saved on this terminal (e.g. the POS/USB printer's
   *  Bluetooth from an earlier wrong pairing) are dropped and never
   *  reconnected again, so they cannot steal the link or flap it.
   *  Pair once by exact name; after that reconnect is automatic and the
   *  browser picker is not shown again unless permission is cleared. */
  public registerBluetoothPrinters(names: string[]) {
    const clean = [...new Set(names.filter(Boolean))];
    if (clean.length === 0) return;
    // Same saved names as before (every context refresh re-registers):
    // no state churn, just retry the ones still disconnected.
    const currentNames = this.state.bluetoothPrinters.map((b) => b.name);
    if (currentNames.length === clean.length && clean.every((n) => currentNames.includes(n))) {
      if (this.state.bluetoothPrinters.some((b) => !b.connected)) void this.reconnectAllBluetoothPrinters();
      return;
    }
    for (const [name, entry] of [...this.bleDevices]) {
      if (!clean.includes(name)) {
        try { entry.device.gatt?.disconnect(); } catch { /* already gone */ }
        this.bleDevices.delete(name);
      }
    }
    const merged = clean.map((name) => this.state.bluetoothPrinters.find((b) => b.name === name) || { name, connected: false });
    const currentOk = clean.includes(this.state.bluetoothPrinterName);
    this.patch({
      bluetoothPrinters: merged,
      ...(currentOk ? {} : { bluetoothPrinterName: clean[0], bluetoothPrinterConnected: merged[0]?.connected === true }),
    });
    void this.ensurePrinterWakeLock();
    void this.reconnectAllBluetoothPrinters();
  }

  public bluetoothPrinterStatus(name?: string): boolean {
    if (!name) return this.state.bluetoothPrinterConnected;
    return this.state.bluetoothPrinters.find((b) => b.name === name)?.connected === true;
  }

  /** Reconnect every saved Bluetooth printer the browser still permits. */
  public async reconnectAllBluetoothPrinters(): Promise<boolean> {
    const names = this.state.bluetoothPrinters.map((b) => b.name);
    if (names.length === 0) return false;
    // Parallel: ek slow printer doosre ko aur panel ko na rokay.
    const results = await Promise.all(names.map((name) => this.reconnectBluetoothPrinter(name).catch(() => false)));
    return results.some(Boolean);
  }

  /** Reconnect one previously paired BLE printer without a picker, when the browser allows it. Single-flight: focus/interval/disconnect kicks share one attempt instead of racing gatt.connect() calls that flap the link. */
  public async reconnectBluetoothPrinter(name?: string, opts?: { force?: boolean }): Promise<boolean> {
    const target = name || this.state.bluetoothPrinterName;
    if (!target) return false;
    if (this.blePairingInProgress) return false;
    // Failure ke baad cooldown: interval/focus/advertisement kicks har
    // chand second mein naya gatt.connect na chalayein (storm = browser
    // not responding). Manual Pair/Connect force se bypass karta hai.
    if (!opts?.force && Date.now() < (this.bleNextReconnectAt.get(target) || 0)) return false;
    const inFlight = this.bleReconnectInFlight.get(target);
    if (inFlight) return inFlight;
    const attempt = this.reconnectBluetoothPrinterNow(target).then((ok) => {
      if (ok) {
        this.bleReconnectFailures.delete(target);
        this.bleNextReconnectAt.delete(target);
      } else {
        const fails = (this.bleReconnectFailures.get(target) || 0) + 1;
        this.bleReconnectFailures.set(target, fails);
        const cooldown = Math.min(60000, 10000 * 2 ** Math.min(fails - 1, 3));
        this.bleNextReconnectAt.set(target, Date.now() + cooldown);
      }
      return ok;
    }).finally(() => {
      if (this.bleReconnectInFlight.get(target) === attempt) this.bleReconnectInFlight.delete(target);
    });
    this.bleReconnectInFlight.set(target, attempt);
    return attempt;
  }

  private async reconnectBluetoothPrinterNow(target: string): Promise<boolean> {
    const known = this.bleDevices.get(target);
    if (known?.writeChar && known.device.gatt?.connected) return true;
    if (known) {
      try { await this.attachBlePrinter(known.device); return true; } catch { known.writeChar = null; }
    }
    const nav = navigator as unknown as {
      bluetooth?: { getDevices?: () => Promise<BleDeviceLike[]> };
    };
    if (!nav.bluetooth?.getDevices) {
      // Edge mein Web Bluetooth hai lekin silent getDevices() nahi
      // (owner screenshot 2026-12-19: Edge par "not supported in this
      // browser" ghalat lag raha tha). Sach ye hai: page reload ke baad
      // silent reconnect nahi hoga, Pair / Connect se select karna
      // parega — ya desktop app, jo printer khud connected rakhta hai.
      this.noteBleReconnect(target, 'Is browser (Edge) mein silent auto-reconnect nahi hai. Pair / Connect dabakar printer select karein, ya desktop app use karein — wo printer khud connected rakhta hai.');
      return false;
    }
    try {
      const devices = await withPrinterTimeout(nav.bluetooth.getDevices(), 5000, 'Bluetooth device list');
      // Exact saved name only: never grab a different printer.
      const match = devices.find((d) => d.name && d.name === target);
      if (!match) { this.noteBleReconnect(target, 'This browser has no saved permission for the printer yet — tap Pair / Connect here once, after that it reconnects automatically.'); return false; }
      // Wake on advertisement: when the printer powers back on it
      // advertises, and we reconnect without any manual re-pair/select.
      try {
        if (match.watchAdvertisements && !match.watchingAdvertisements) {
          if (!this.bleAdvertisementDevices.has(match)) {
            this.bleAdvertisementDevices.add(match);
            match.addEventListener?.('advertisementreceived', () => {
              // Advertisement har chand sau ms aata hai; cooldown/pairing
              // guard ke baghair ye reconnect storm bana deta tha.
              if (this.blePairingInProgress) return;
              if (Date.now() < (this.bleNextReconnectAt.get(target) || 0)) return;
              if (!match.gatt?.connected) void this.reconnectBluetoothPrinter(target);
            });
          }
          await withPrinterTimeout(match.watchAdvertisements(), 3000, 'Bluetooth advertisement watch');
        }
      } catch { /* optional API */ }
      await this.attachBlePrinter(match);
      return true;
    } catch (e) {
      this.noteBleReconnect(target, e instanceof Error ? e.message : 'Bluetooth reconnect fail — printer on aur range mein rakhein.');
      return false;
    }
  }

  /**
   * Manual Print tap: silent reconnect first; only if the browser has no
   * remembered permission for this site (Windows pairing alone is not
   * enough for Web Bluetooth) open the one-time pairing picker, then print.
   * Never opens the OS print/PDF dialog.
   */
  public async ensureBluetoothPrinterInteractive(name?: string): Promise<boolean> {
    if (await this.reconnectBluetoothPrinter(name)) return true;
    const res = await this.connectBluetoothPrinter(name);
    return res.ok;
  }

  private async writeBleEscPos(bytes: Uint8Array, printerName?: string, maxAttempts = 3): Promise<void> {
    // Serialize BLE writes: receipt + KOT firing together must not
    // interleave chunks on one characteristic (drops the connection).
    const run = () => this.writeBleEscPosNow(bytes, printerName, maxAttempts);
    const result = this.bleWriteQueue.then(run, run);
    this.bleWriteQueue = result.catch(() => undefined);
    return result;
  }

  private async writeBleEscPosNow(bytes: Uint8Array, printerName?: string, maxAttempts = 3): Promise<void> {
    const targetName = printerName || this.state.bluetoothPrinterName;
    if (targetName && !this.state.bluetoothPrinters.some((b) => b.name === targetName)) {
      this.patch({ bluetoothPrinters: [...this.state.bluetoothPrinters, { name: targetName, connected: false }] });
    }
    let lastErr: unknown = null;
    let bytesWritten = 0;
    for (let attempt = 0; attempt < Math.max(1, maxAttempts); attempt += 1) {
      try {
        let entry = targetName ? this.bleDevices.get(targetName) : undefined;
        if (!entry?.writeChar || !entry.device.gatt?.connected) {
          const ok = await this.reconnectBluetoothPrinter(targetName || undefined);
          entry = targetName ? this.bleDevices.get(targetName) : undefined;
          if (!ok || !entry?.writeChar) throw new Error('Bluetooth printer is not connected.');
        }
        const writeChar = entry.writeChar;
        const CHUNK = 100;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          const chunk = bytes.slice(i, i + CHUNK);
          // Har chunk par hard timeout: ek atka hua writeValue pehle
          // poori print queue aur POS screen ko hamesha ke liye hang
          // kar deta tha (owner 2026-12-19).
          if (writeChar.properties?.write) {
            await withPrinterTimeout(writeChar.writeValue(chunk), 5000, 'Bluetooth print');
          } else if (writeChar.writeValueWithoutResponse) {
            await withPrinterTimeout(writeChar.writeValueWithoutResponse(chunk), 5000, 'Bluetooth print');
          } else {
            await withPrinterTimeout(writeChar.writeValue(chunk), 5000, 'Bluetooth print');
          }
          bytesWritten += chunk.length;
          this.bleLastWriteAt = Date.now();
          // Small pacing delay: BLE thermal printers drop bytes on back-to-back writes.
          await new Promise((r) => setTimeout(r, 25));
        }
        this.patch({
          bluetoothPrinterConnected: this.state.bluetoothPrinterName === targetName ? true : this.state.bluetoothPrinterConnected,
          bluetoothPrinters: this.state.bluetoothPrinters.map((b) => (b.name === targetName ? { ...b, connected: true, lastConnectedAt: new Date().toISOString() } : b)),
        });
        return;
      } catch (err) {
        lastErr = err;
        const failed = targetName ? this.bleDevices.get(targetName) : undefined;
        if (failed) failed.writeChar = null;
        // Partial bill already printed: never retry the whole job (that
        // reprints from the top and looks like a duplicate/detach loop).
        if (bytesWritten > 0) break;
        if (attempt < Math.max(1, maxAttempts) - 1) await new Promise((r) => setTimeout(r, 700));
      }
    }
    this.patch({
      bluetoothPrinterConnected: this.state.bluetoothPrinterName === targetName ? false : this.state.bluetoothPrinterConnected,
      bluetoothPrinters: this.state.bluetoothPrinters.map((b) => (b.name === targetName ? { ...b, connected: false } : b)),
    });
    this.scheduleBleReconnect();
    const failure = lastErr instanceof Error ? lastErr : new Error('Bluetooth printer is not connected.');
    // Chunk-ack duplicate guard: kuch bytes printer tak pohanch gaye hon
    // to outcome UNKNOWN hai — fallback par poora job dobara bhejna
    // duplicate print karega, is liye caller fallback nahi karega.
    // bytesWritten 0 = kuch print nahi hua, fallback mehfooz hai.
    throw Object.assign(failure, { bytesWritten, outcomeUnknown: bytesWritten > 0 });
  }

  public setLastPreviewJob(job: EscPosJob | null) {
    this.patch({ lastPreviewJob: job });
  }

  public setNetworkPrinterConfig(ip: string, port = 9100, kotIp = '', activate = true) {
    const cleanIp = ip.trim();
    const cleanPort = Math.max(1, Math.min(65535, Math.round(port || 9100)));
    this.usbPrinter = null;
    this.serialPrinter = null;
    this.patch({
      networkPrinterIp: cleanIp,
      networkPrinterPort: cleanPort,
      kotPrinterIp: kotIp.trim(),
      ...(activate
        ? {
            printerTransport: 'NETWORK_IP',
            printerDeviceName: `LAN Thermal (${cleanIp}:${cleanPort})`,
          }
        : {}),
    });
  }

  public switchPrinterToOsSpooler() {
    this.usbPrinter = null;
    this.serialPrinter = null;
    this.patch({
      printerTransport: 'OS_PRINT',
      printerDeviceName: `OS System Printer Spooler (${this.state.printerPaperWidth})`,
    });
  }

  public isWebUsbSupported(): boolean {
    return typeof navigator !== 'undefined' && 'usb' in navigator;
  }

  public isWebSerialSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  private async openUsbDevice(device: UsbDeviceLike): Promise<void> {
    if (!device.opened) await device.open();
    if (!device.configuration) {
      const cfg = device.configurations?.[0]?.configurationValue ?? 1;
      await device.selectConfiguration(cfg);
    }
    const ifaces = device.configuration?.interfaces || [];
    let lastErr: unknown = null;
    for (const iface of ifaces) {
      for (const alt of iface.alternates || []) {
        const outEp = (alt.endpoints || []).find((ep) => ep.direction === 'out' && (ep.type === 'bulk' || !ep.type))
          || (alt.endpoints || []).find((ep) => ep.direction === 'out');
        if (!outEp) continue;
        try {
          await device.claimInterface(iface.interfaceNumber);
          if (alt.alternateSetting && device.selectAlternateInterface) {
            try { await device.selectAlternateInterface(iface.interfaceNumber, alt.alternateSetting); } catch { /* keep claimed */ }
          }
          this.usbOutEndpoint = outEp.endpointNumber;
          this.usbPrinter = device;
          this.serialPrinter = null;
          const name = device.productName || 'USB ESC/POS Thermal Printer';
          this.patch({
            printerTransport: 'USB',
            printerDeviceName: `USB Printer (${name})`,
            usbPrinterName: name,
            usbPrinterConnected: true,
            usbConnectionType: 'WEBUSB',
          });
          return;
        } catch (err) { lastErr = err; }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('USB printer interface could not be claimed.');
  }

  /** POS Receipt routing selected a USB printer: USB primary hai; band ho to fallback setting faisla karegi. */
  public selectUsbReceiptPrinter(name?: string): void {
    // NOTE: `name` is the registry label ("POS Receipt Printer"), NOT the
    // USB device productName. Storing it as usbPrinterName broke reconnect:
    // getDevices() never matches that label, so POS bills errored queued
    // while USB was plugged in (owner 2026-12-18).
    this.patch({
      printerTransport: 'USB',
      printerDeviceName: `USB Printer (${this.state.usbPrinterName && this.state.usbPrinterName !== 'POS Receipt Printer' ? this.state.usbPrinterName : name || 'connect in Hardware settings'})`,
      ...(this.state.usbPrinterName === 'POS Receipt Printer' ? { usbPrinterName: '' } : {}),
    });
    void this.reconnectUsbPrinter();
  }

  /** Reopen a previously granted COM (Web Serial) printer port. Chrome
   *  remembers the grant, so this needs no picker — without it a COM
   *  printer died on every refresh/deploy and Z/documents queued forever
   *  (owner report 2026-12-18). */
  public async reconnectSerialPrinter(): Promise<boolean> {
    const nav = navigator as unknown as { serial?: { getPorts(): Promise<SerialPortLike[]> } };
    if (!nav.serial?.getPorts) return false;
    try {
      const ports = await withPrinterTimeout(nav.serial.getPorts(), 5000, 'Serial port list');
      for (const port of ports) {
        try {
          if (!port.writable) await withPrinterTimeout(port.open({ baudRate: 9600 }), 5000, 'Serial port open');
          if (!port.writable) continue;
          this.serialPrinter = port;
          this.usbPrinter = null;
          this.patch({
            printerTransport: 'USB',
            printerDeviceName: 'USB Printer (Serial COM cable)',
            usbPrinterName: 'USB Serial (COM)',
            usbPrinterConnected: true,
            usbConnectionType: 'SERIAL',
          });
          return true;
        } catch { /* try next granted port */ }
      }
    } catch { /* no grant yet */ }
    return false;
  }

  private usbReconnectInFlight: Promise<boolean> | null = null;

  public async reconnectUsbPrinter(): Promise<boolean> {
    if (this.usbReconnectInFlight) return this.usbReconnectInFlight;
    const attempt = this.reconnectUsbPrinterNow().finally(() => {
      if (this.usbReconnectInFlight === attempt) this.usbReconnectInFlight = null;
    });
    this.usbReconnectInFlight = attempt;
    return attempt;
  }

  private async reconnectUsbPrinterNow(): Promise<boolean> {
    if (this.usbPrinter && !this.usbPrinter.opened) this.usbPrinter = null;
    if (this.serialPrinter && !this.serialPrinter.writable) this.serialPrinter = null;
    if (this.usbPrinter || this.serialPrinter?.writable) return true;
    const preferSerial = this.state.usbConnectionType === 'SERIAL' || this.state.usbPrinterName === 'USB Serial (COM)';
    if (preferSerial && (await this.reconnectSerialPrinter())) return true;
    const nav = navigator as unknown as { usb?: { getDevices(): Promise<UsbDeviceLike[]> } };
    if (nav.usb?.getDevices) {
      try {
        const devices = await withPrinterTimeout(nav.usb.getDevices(), 5000, 'USB device list');
        const device = (this.state.usbPrinterName && !preferSerial ? devices.find((d) => d.productName && d.productName === this.state.usbPrinterName) : undefined) || devices[0];
        if (device) {
          await withPrinterTimeout(this.openUsbDevice(device), 8000, 'USB printer open');
          return true;
        }
      } catch { /* fall through to serial */ }
    }
    if (!preferSerial && (await this.reconnectSerialPrinter())) return true;
    this.patch({ usbPrinterConnected: false });
    return false;
  }

  /**
   * Write bytes to whichever USB path is connected (COM or WebUSB).
   * outcomeUnknown=true jab connected device par write fail ho — kuch
   * bytes printer tak ja sakte hain, is liye caller poora job fallback
   * par dobara nahi bhejega (duplicate guard). Device hi na ho to
   * outcomeUnknown=false: kuch print nahi hua, fallback mehfooz hai.
   */
  private async writeUsbBytes(bytes: Uint8Array): Promise<{ ok: boolean; outcomeUnknown: boolean }> {
    if (this.serialPrinter?.writable) {
      try {
        const writer = this.serialPrinter.writable.getWriter();
        await writer.write(bytes);
        writer.releaseLock();
        this.patch({ printerTransport: 'USB', usbPrinterConnected: true });
        return { ok: true, outcomeUnknown: false };
      } catch {
        this.serialPrinter = null;
        this.patch({ usbPrinterConnected: false });
        return { ok: false, outcomeUnknown: true };
      }
    }
    if (this.usbPrinter) {
      try {
        await this.usbPrinter.transferOut(this.usbOutEndpoint, bytes);
        this.patch({ printerTransport: 'USB', usbPrinterConnected: true });
        return { ok: true, outcomeUnknown: false };
      } catch {
        this.usbPrinter = null;
        this.patch({ usbPrinterConnected: false });
        return { ok: false, outcomeUnknown: true };
      }
    }
    return { ok: false, outcomeUnknown: false };
  }

  public async connectUsbPrinter(): Promise<{ ok: boolean; message: string }> {
    const nav = navigator as unknown as { usb?: { requestDevice(opts: { filters: unknown[] }): Promise<UsbDeviceLike> } };
    if (!nav.usb) {
      return { ok: false, message: 'WebUSB requires Chrome/Edge over HTTPS. Connect the USB printer and use Chrome/Edge on this terminal.' };
    }
    try {
      const device = await nav.usb.requestDevice({ filters: [] });
      await this.openUsbDevice(device);
      return { ok: true, message: `USB receipt printer connected: ${this.state.usbPrinterName}. Primary printer band ho to fallback setting ke mutabiq doosra printer bhi chal sakta hai.` };
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const msg = err instanceof Error ? err.message : 'USB pairing cancelled.';
      if (name === 'NotFoundError') {
        return { ok: false, message: 'Printer USB list mein nahi aya. Windows driver printer ko pakar raha hai ya cable/port masla hai — "Connect USB Serial (COM)" button try karein, printer wahan COM port par ayega.' };
      }
      if (/claim|access|denied|unable/i.test(msg)) {
        return { ok: false, message: 'Windows driver ne USB printer claim kiya hua hai, browser direct nahi le sakta. "Connect USB Serial (COM)" button se connect karein — bill USB cable se hi niklega.' };
      }
      return { ok: false, message: msg };
    }
  }

  public async connectSerialPrinter(): Promise<{ ok: boolean; message: string }> {
    const nav = navigator as unknown as { serial?: { requestPort(): Promise<SerialPortLike> } };
    if (!nav.serial) {
      return {
        ok: false,
        message: 'Web Serial requires Chromium. OS Print Spooler & LAN IP remain active.',
      };
    }
    try {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 9600 });
      this.serialPrinter = port;
      this.usbPrinter = null;
      this.patch({
        printerTransport: 'USB',
        printerDeviceName: 'USB Printer (Serial COM cable)',
        usbPrinterName: 'USB Serial (COM)',
        usbPrinterConnected: true,
        usbConnectionType: 'SERIAL',
      });
      return { ok: true, message: 'USB printer connected via COM cable.' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Serial port selection cancelled.';
      return { ok: false, message: msg };
    }
  }

  /** Owner fallback setting (server profile se): default ON. */
  public printerFallbackEnabled(): boolean {
    return isPrinterFallbackEnabled(this.routingConfig);
  }

  private printerDeviceLabel(printer: PrinterProfile): string {
    if (printer.transport === 'BLUETOOTH') return printer.bluetoothPrinterName || printer.name;
    if (printer.transport === 'LAN') return `LAN ${printer.ip || ''}:${printer.port || 9100}`;
    if (printer.transport === 'USB' || printer.transport === 'SERIAL') {
      return this.state.usbPrinterName || printer.usbDeviceName || 'USB printer';
    }
    return printer.name;
  }

  private printerKnownConnected(printer: PrinterProfile): boolean {
    if (printer.transport === 'USB' || printer.transport === 'SERIAL') {
      return Boolean(this.usbPrinter || this.serialPrinter?.writable || this.state.usbPrinterConnected);
    }
    if (printer.transport === 'BLUETOOTH') {
      return Boolean(printer.bluetoothPrinterName && this.bluetoothPrinterStatus(printer.bluetoothPrinterName));
    }
    return false; // LAN ki live halat try kiye baghair maloom nahi
  }

  /**
   * Fallback candidates: registry ke baqi enabled printers (OS dialog
   * kabhi nahi) + is terminal par maloom connected devices. Connected
   * pehle, phir USB (quick reconnect probe), LAN, Bluetooth.
   * Primary wala physical device dobara candidate nahi banta.
   */
  private fallbackCandidates(primary: PrinterProfile): PrinterProfile[] {
    const pool: PrinterProfile[] = [...(this.routingPrinters || [])].filter(
      (x) => x.enabled && x.transport !== 'OS_PRINT' && x.id !== primary.id
    );
    // Terminal-known devices jo registry mein na hon (routing load na
    // hua ho tab bhi bill/KOT nikal sakay).
    for (const b of this.state.bluetoothPrinters) {
      if (b.connected && !pool.some((x) => x.transport === 'BLUETOOTH' && x.bluetoothPrinterName === b.name)) {
        pool.push({ id: `terminal-bt-${b.name}`, name: `Bluetooth printer ${b.name}`, kind: 'ANY', transport: 'BLUETOOTH', bluetoothPrinterName: b.name, enabled: true });
      }
    }
    if ((this.usbPrinter || this.serialPrinter?.writable) && !pool.some((x) => x.transport === 'USB' || x.transport === 'SERIAL')) {
      pool.push({ id: 'terminal-usb', name: 'USB printer', kind: 'ANY', transport: 'USB', enabled: true });
    }
    if (this.state.networkPrinterIp.trim() && !pool.some((x) => x.transport === 'LAN' && x.ip === this.state.networkPrinterIp.trim())) {
      pool.push({ id: 'terminal-lan', name: 'LAN printer', kind: 'ANY', transport: 'LAN', ip: this.state.networkPrinterIp.trim(), port: this.state.networkPrinterPort || 9100, enabled: true });
    }
    const samePhysical = (x: PrinterProfile): boolean => {
      if (x.transport === 'BLUETOOTH' && primary.transport === 'BLUETOOTH') {
        return Boolean(x.bluetoothPrinterName && x.bluetoothPrinterName === primary.bluetoothPrinterName);
      }
      if ((x.transport === 'USB' || x.transport === 'SERIAL') && (primary.transport === 'USB' || primary.transport === 'SERIAL')) return true;
      if (x.transport === 'LAN' && primary.transport === 'LAN') return Boolean(x.ip && x.ip === primary.ip);
      return false;
    };
    const seen = new Set<string>();
    const unique = pool.filter((x) => {
      if (samePhysical(x)) return false;
      const key =
        x.transport === 'BLUETOOTH' ? `BT:${x.bluetoothPrinterName || x.id}`
        : x.transport === 'LAN' ? `LAN:${x.ip || x.id}`
        : 'USB';
      if (seen.has(key)) return false;
      seen.add(key);
      // Naam/IP hi na ho to us printer tak pohanchna mumkin nahi.
      if (x.transport === 'BLUETOOTH' && !x.bluetoothPrinterName) return false;
      if (x.transport === 'LAN' && !x.ip?.trim()) return false;
      return true;
    });
    const rank = (x: PrinterProfile): number =>
      this.printerKnownConnected(x) ? 0
      : x.transport === 'USB' || x.transport === 'SERIAL' ? 1
      : x.transport === 'LAN' ? 2
      : 3;
    return unique.sort((a, b) => rank(a) - rank(b));
  }

  /** Ek printer par ek koshish — fallback ka faisla caller karta hai. */
  private async transmitToPrinter(
    bytes: Uint8Array,
    label: string,
    printer: PrinterProfile,
    opts?: { interactivePairing?: boolean; quick?: boolean }
  ): Promise<PrintTxResult> {
    const name = printer.name;
    const fail = (transport: PrinterTransport, statusMessage: string, outcomeUnknown = false): PrintTxResult => ({
      transport, ok: false, statusMessage, printerName: name, outcomeUnknown,
    });
    const done = (transport: PrinterTransport): PrintTxResult => ({
      transport,
      ok: true,
      printerName: name,
      statusMessage: `${label} printed on ${name} via ${transport === 'NETWORK_IP' ? 'LAN' : transport} (${this.printerDeviceLabel(printer)})`,
    });

    if (printer.transport === 'OS_PRINT') {
      return fail('OS_PRINT', `"${name}" is set to Direct / OS print, which cannot print silently — no dialog opened`);
    }
    if (printer.transport === 'LAN') {
      const host = printer.ip?.trim() || '';
      if (!host) return fail('NETWORK_IP', `"${name}" has no LAN IP saved in Hardware settings`);
      try {
        const res = await fetch('/api/v1/hardware/network-print', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ host, port: printer.port || 9100, bytesBase64: uint8ToBase64(bytes), label }),
        });
        const data = (await res.json()) as { ok?: boolean; message?: string; outcomeUnknown?: boolean };
        if (res.ok && data.ok) return done('NETWORK_IP');
        return fail(
          'NETWORK_IP',
          data.outcomeUnknown
            ? `${name} (LAN ${host}) par print shuru ho kar ruk gaya — outcome unknown, paper check karein`
            : `${name} (LAN ${host}) not reachable`,
          Boolean(data.outcomeUnknown)
        );
      } catch {
        return fail('NETWORK_IP', `${name} (LAN ${host}) not reachable`);
      }
    }
    if (printer.transport === 'USB' || printer.transport === 'SERIAL') {
      const transport: PrinterTransport = printer.transport === 'SERIAL' ? 'SERIAL' : 'USB';
      if (!this.usbPrinter && !this.serialPrinter?.writable) await this.reconnectUsbPrinter();
      if (!this.usbPrinter && !this.serialPrinter?.writable && opts?.interactivePairing) {
        const usb = await this.connectUsbPrinter();
        if (!usb.ok && !this.usbPrinter && !this.serialPrinter?.writable) {
          await this.connectSerialPrinter();
        }
      }
      let write = await this.writeUsbBytes(bytes);
      if (write.ok) return done(transport);
      if (write.outcomeUnknown) {
        return fail(transport, `${name} (USB) par print shuru ho kar ruk gaya — outcome unknown, paper check karein`, true);
      }
      // Device hi nahi mila tha: ek reconnect + retry (power-cycle ke
      // baad stale handle par document zaya na ho).
      if (await this.reconnectUsbPrinter()) {
        write = await this.writeUsbBytes(bytes);
        if (write.ok) return done(transport);
        if (write.outcomeUnknown) {
          return fail(transport, `${name} (USB) par print shuru ho kar ruk gaya — outcome unknown, paper check karein`, true);
        }
      }
      return fail(transport, `${name} (USB) is not connected on this terminal`);
    }
    // BLUETOOTH
    const btName = printer.bluetoothPrinterName || undefined;
    try {
      await this.writeBleEscPos(bytes, btName, opts?.quick ? 1 : 3);
      return done('BLUETOOTH');
    } catch (err) {
      const unknown = Boolean((err as { outcomeUnknown?: boolean })?.outcomeUnknown);
      if (unknown) {
        return fail('BLUETOOTH', `${name} (${btName || 'Bluetooth'}) par aadha print ho gaya — outcome unknown, paper check karein`, true);
      }
      if (opts?.interactivePairing && (await this.ensureBluetoothPrinterInteractive(btName))) {
        try {
          await this.writeBleEscPos(bytes, btName);
          return done('BLUETOOTH');
        } catch (retryErr) {
          const retryUnknown = Boolean((retryErr as { outcomeUnknown?: boolean })?.outcomeUnknown);
          return fail(
            'BLUETOOTH',
            retryUnknown
              ? `${name} (${btName || 'Bluetooth'}) par aadha print ho gaya — outcome unknown, paper check karein`
              : `${name} (${btName || 'Bluetooth'}) not reachable`,
            retryUnknown
          );
        }
      }
      return fail('BLUETOOTH', `${name} (${btName || 'Bluetooth'}) not reachable (${err instanceof Error ? err.message : 'not connected'})`);
    }
  }

  /**
   * Primary pehle; wo band/na mile aur fallback ON ho to doosra
   * available printer (Bluetooth/USB/LAN). Outcome unknown (aadha
   * print) par fallback kabhi nahi — duplicate rukta hai.
   * Fallback OFF: purana sakht behavior, sirf primary.
   */
  private async transmitWithFallback(
    bytes: Uint8Array,
    label: string,
    primary: PrinterProfile,
    opts?: { interactivePairing?: boolean; noFallback?: boolean }
  ): Promise<PrintTxResult> {
    const fallbackOn = !opts?.noFallback && this.printerFallbackEnabled();
    // Manual tap par bhi pehle silent primary, phir connected fallback;
    // picker tab khulta hai jab kuch bhi print na ho sakay.
    const first = await this.transmitToPrinter(bytes, label, primary);
    if (first.ok) return first;
    if (first.outcomeUnknown) {
      return {
        ...first,
        statusMessage: `${first.statusMessage}. Duplicate rokne ke liye fallback par dobara nahi bheja gaya — paper dekh kar zaroorat ho to Print dobara dabayein. Job recorded.`,
      };
    }
    if (!fallbackOn) {
      if (opts?.interactivePairing) {
        const picked = await this.transmitToPrinter(bytes, label, primary, { interactivePairing: true });
        if (picked.ok || picked.outcomeUnknown) {
          return picked.outcomeUnknown
            ? { ...picked, statusMessage: `${picked.statusMessage}. Duplicate rokne ke liye dobara nahi bheja gaya — paper check karein. Job recorded.` }
            : picked;
        }
      }
      return {
        ...first,
        statusMessage: `${label}: ${first.statusMessage} — job queued for retry. Printer fallback is OFF in Hardware settings, is liye doosre printer par nahi bheja gaya. No dialog opened.`,
      };
    }
    const candidates = this.fallbackCandidates(primary);
    const tried: string[] = [];
    for (const candidate of candidates) {
      tried.push(candidate.name);
      const tx = await this.transmitToPrinter(bytes, label, candidate, { quick: true });
      if (tx.ok) {
        return {
          ...tx,
          usedFallback: true,
          statusMessage: `${label} printed on fallback printer ${candidate.name} via ${tx.transport === 'NETWORK_IP' ? 'LAN' : tx.transport} (${this.printerDeviceLabel(candidate)}) — primary ${primary.name} available nahi tha`,
        };
      }
      if (tx.outcomeUnknown) {
        return {
          ...tx,
          usedFallback: true,
          statusMessage: `${tx.statusMessage}. Duplicate rokne ke liye aage dobara nahi bheja gaya — paper dekh kar zaroorat ho to Print dobara dabayein. Job recorded.`,
        };
      }
    }
    if (opts?.interactivePairing) {
      const picked = await this.transmitToPrinter(bytes, label, primary, { interactivePairing: true });
      if (picked.ok) return picked;
      if (picked.outcomeUnknown) {
        return { ...picked, statusMessage: `${picked.statusMessage}. Duplicate rokne ke liye dobara nahi bheja gaya — paper check karein. Job recorded.` };
      }
    }
    return {
      transport: first.transport,
      ok: false,
      printerName: primary.name,
      statusMessage:
        `${label}: primary ${primary.name} available nahi` +
        (tried.length > 0
          ? ` aur fallback printer(s) ${tried.join(', ')} bhi connected nahi mile`
          : ' aur koi doosra printer is terminal par connected nahi mila') +
        ` — job queued for retry. Koi printer ON/connect karke Print dobara dabayein. No dialog opened.`,
    };
  }

  private async transmitRawEscPos(
    bytes: Uint8Array,
    label: string,
    overrideHost?: string,
    opts?: {
      interactivePairing?: boolean;
      printer?: PrinterProfile | null;
      kitchen?: KitchenProfile | null;
      noFallback?: boolean;
    }
  ): Promise<PrintTxResult> {
    // Owner-set primary printer hi pehle chalta hai (bill Bluetooth par
    // bhi, KOT USB par bhi, agar owner ne wahi set kiya). Routing load
    // na hua ho to terminal ki halat se primary banta hai: bill/Z ke
    // liye USB, KOT ke liye kitchen Bluetooth/LAN — phir fallback ON
    // ho to doosra available printer try hota hai.
    let primary: PrinterProfile | null = opts?.printer || null;
    if (!primary && overrideHost?.trim()) {
      primary = {
        id: 'kitchen-lan', name: opts?.kitchen ? `${opts.kitchen.name} KOT Printer` : 'Kitchen LAN Printer',
        kind: 'KOT', transport: 'LAN', ip: overrideHost.trim(),
        port: this.state.networkPrinterPort || 9100, enabled: true,
      };
    }
    if (!primary) {
      const isKotJob = /^KOT\b/i.test(label);
      if (isKotJob && opts?.kitchen?.bluetoothPrinterName) {
        primary = {
          id: `kitchen-${opts.kitchen.id}`, name: `${opts.kitchen.name} KOT Printer`,
          kind: 'KOT', transport: 'BLUETOOTH',
          bluetoothPrinterName: opts.kitchen.bluetoothPrinterName, enabled: true,
        };
      } else if (isKotJob && this.state.bluetoothPrinterName) {
        primary = {
          id: 'terminal-kot-bt', name: 'Kitchen Bluetooth Printer', kind: 'KOT',
          transport: 'BLUETOOTH', bluetoothPrinterName: this.state.bluetoothPrinterName, enabled: true,
        };
      } else if (!isKotJob && this.state.printerTransport === 'NETWORK_IP' && this.state.networkPrinterIp.trim()) {
        primary = {
          id: 'terminal-lan', name: 'LAN Receipt Printer', kind: 'RECEIPT',
          transport: 'LAN', ip: this.state.networkPrinterIp.trim(),
          port: this.state.networkPrinterPort || 9100, enabled: true,
        };
      } else if (!isKotJob && this.state.printerTransport === 'BLUETOOTH' && this.state.bluetoothPrinterName) {
        primary = {
          id: 'terminal-receipt-bt', name: 'Bluetooth Receipt Printer', kind: 'RECEIPT',
          transport: 'BLUETOOTH', bluetoothPrinterName: this.state.bluetoothPrinterName, enabled: true,
        };
      } else {
        primary = {
          id: 'terminal-usb', name: isKotJob ? 'USB Printer' : 'POS Receipt Printer',
          kind: isKotJob ? 'KOT' : 'RECEIPT', transport: 'USB', enabled: true,
        };
      }
    }
    return this.transmitWithFallback(bytes, label, primary, opts);
  }

  private recordJob(
    kind: EscPosJob['kind'],
    title: string,
    width: '80mm' | '72mm' | '58mm' | 'A4',
    transport: PrinterTransport,
    textPreview: string,
    bytes: Uint8Array,
    statusMessage: string,
    openPreview = false,
    recording?: { printStatus?: EscPosJob['printStatus']; orderNumber?: string; attempts?: number; printerName?: string; usedFallback?: boolean; outcomeUnknown?: boolean }
  ): EscPosJob {
    const job: EscPosJob = {
      id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      kind,
      title,
      width,
      transport,
      textPreview,
      hexDump: formatHexDump(bytes),
      byteLength: bytes.length,
      statusMessage,
      createdAt: new Date().toISOString(),
      printStatus: recording?.printStatus,
      orderNumber: recording?.orderNumber,
      attempts: recording?.attempts,
      printerName: recording?.printerName,
      usedFallback: recording?.usedFallback,
      outcomeUnknown: recording?.outcomeUnknown,
    };
    const jobs = [job, ...this.state.jobs].slice(0, 25);
    this.patch({
      jobs,
      lastPreviewJob: openPreview ? job : this.state.lastPreviewJob,
    });
    return job;
  }

  public async printOrderReceipt(
    order: Order,
    branchName: string,
    opts?: {
      width?: '80mm' | '72mm' | '58mm';
      kickDrawer?: boolean;
      openOsPrint?: boolean;
      forceOsDialog?: boolean;
      zatcaActive?: boolean;
      logoUrl?: string;
      businessName?: string;
      receiptFooter?: string;
      isTaxFree?: boolean;
      ntn?: string;
      strn?: string;
      interactivePairing?: boolean;
    }
  ): Promise<EscPosJob> {
    const width = opts?.width || this.state.printerPaperWidth;
    const branding: ReceiptBranding = {
      ...loadReceiptBranding(),
      ...(opts?.businessName ? { businessName: opts.businessName } : {}),
      ...(opts?.receiptFooter ? { footer: opts.receiptFooter } : {}),
      ...(opts?.logoUrl ? { logoUrl: opts.logoUrl } : {}),
    };
    const logoBytes = resolvePrintFields(branding).logo
      ? await buildLogoRasterBytes(branding.logoUrl, width)
      : null;
    const { bytes, textPreview } = buildEscPosReceipt(
      order, branchName, width, Boolean(opts?.kickDrawer), branding, logoBytes
    );

    let tx = await this.transmitRawEscPos(bytes, `Receipt ${order.orderNumber}`, undefined, {
      interactivePairing: opts?.interactivePairing,
      printer: this.routedReceiptPrinter(),
    });
    // Silent direct print only: forceOsDialog/openOsPrint are ignored —
    // the OS/PDF dialog never opens (owner order).
    const shouldOpenOs = false;

    if (shouldOpenOs) {
      const qrPayload =
        opts?.zatcaActive || order.fiscalProvider?.includes('ZATCA')
          ? generateZatcaTlvBase64(
              'Rektrs Kitchen',
              '310982341200003',
              order.paidAt || order.createdAt,
              order.totalPaisa,
              order.taxPaisa
            )
          : `REKTRS-FISCAL|INV:${order.fiscalInvoiceNo || order.orderNumber}|TOTAL:${(order.totalPaisa / 100).toFixed(2)}|TAX:${(order.taxPaisa / 100).toFixed(2)}`;
      const qrDataUrl = await generateQrDataUrl(qrPayload, 130);
      const isTaxFree = Boolean(opts?.isTaxFree);
      const brand =
        order.virtualBrand && order.virtualBrand !== 'REKTRS_MAIN'
          ? order.virtualBrand.replace(/_/g, ' ')
          : (opts?.businessName?.trim() || 'REKTRS KITCHEN');
      const resolvedLogoUrl = opts?.logoUrl?.trim() || '';
      const logoHtml = resolvedLogoUrl
        ? `<img src="${escapeHtml(resolvedLogoUrl)}" alt="${escapeHtml(brand)} Logo" style="max-height:56px;max-width:160px;object-fit:contain;margin:0 auto 6px;display:block;" />`
        : '';
      const taxIdentityLine = isTaxFree
        ? ''
        : [
            opts?.ntn ? `NTN: ${opts.ntn}` : '',
            opts?.strn ? `STRN: ${opts.strn}` : '',
            order.fiscalProvider || '',
          ]
            .filter(Boolean)
            .join(' · ');

      const itemsHtml = order.items
        .map(
          (it) => `
          <div style="margin-bottom:5px;">
            <div class="row bold">
              <span>${it.qty}x ${escapeHtml(it.name)}</span>
              <span class="mono">${escapeHtml(formatPKR(it.unitPricePaisa * it.qty - (it.discountPaisa || 0)))}</span>
            </div>
            ${it.urduName ? `<div class="urdu">${escapeHtml(it.urduName)}</div>` : ''}
            ${
              it.modifiers.length > 0
                ? `<div class="sub">+ ${escapeHtml(it.modifiers.map((m) => m.label).join(', '))}</div>`
                : ''
            }
            ${it.note ? `<div class="sub">Note: ${escapeHtml(it.note)}</div>` : ''}
          </div>`
        )
        .join('');

      const html = wrapThermalDocument({
        width,
        title: `Receipt ${order.orderNumber}`,
        bodyHtml: `
          <div class="center">
            ${logoHtml}
            <div class="bold" style="font-size:15px;">${escapeHtml(brand)}</div>
            <div class="sub">${escapeHtml(branchName)}</div>
            ${taxIdentityLine ? `<div class="sub">${escapeHtml(taxIdentityLine)}</div>` : ''}
          </div>
          <div class="rule"></div>
          <div class="row sub">
            <span>Order: <strong class="mono">${escapeHtml(order.orderNumber)}</strong></span>
            <span>${escapeHtml(order.channel)}${order.tableName ? ` (${escapeHtml(order.tableName)})` : ''}</span>
          </div>
          <div class="row sub">
            <span>${escapeHtml(new Date(order.paidAt || order.createdAt).toLocaleString())}</span>
            <span>${order.customerName ? escapeHtml(order.customerName) : 'Walk-In'}</span>
          </div>
          <div class="rule"></div>
          ${itemsHtml}
          <div class="rule"></div>
          <div class="row"><span>Subtotal</span><span class="mono">${escapeHtml(formatPKR(order.subtotalPaisa))}</span></div>
          ${order.discountPaisa > 0 ? `<div class="row"><span>${discountLabel(order.discountPaisa, order.discountPercentBps)}</span><span class="mono">-${escapeHtml(formatPKR(order.discountPaisa))}</span></div>` : ''}
          ${(order.serviceChargePaisa || 0) > 0 ? `<div class="row"><span>${serviceChargeLabel(order.serviceChargePaisa || 0, Math.max(0, order.subtotalPaisa - order.discountPaisa), order.serviceChargeBps)}</span><span class="mono">${escapeHtml(formatPKR(order.serviceChargePaisa || 0))}</span></div>` : ''}
          ${order.deliveryFeePaisa > 0 ? `<div class="row"><span>Delivery Fee</span><span class="mono">${escapeHtml(formatPKR(order.deliveryFeePaisa))}</span></div>` : ''}
          ${order.tipPaisa > 0 ? `<div class="row"><span>Tip</span><span class="mono">${escapeHtml(formatPKR(order.tipPaisa))}</span></div>` : ''}
          ${isTaxFree ? '' : `<div class="row"><span>Tax (${escapeHtml(order.taxRateLabel)})</span><span class="mono">${escapeHtml(formatPKR(order.taxPaisa))}</span></div>`}
          ${(order.roundOffPaisa || 0) !== 0 ? `<div class="row"><span>Round Off</span><span class="mono">${roundOffSigned(order.roundOffPaisa!, formatPKR)}</span></div>` : ''}
          <div class="solid-rule"></div>
          <div class="row bold" style="font-size:14px;"><span>TOTAL</span><span class="mono">${escapeHtml(formatPKR(order.totalPaisa))}</span></div>
          ${order.tenders.map((t) => `<div class="row sub"><span>Tender: ${escapeHtml(t.method)}${t.reference ? ` (${escapeHtml(t.reference)})` : ''}</span><span class="mono">${escapeHtml(formatPKR(t.amountPaisa))}</span></div>`).join('')}
          ${order.changeDuePaisa > 0 ? `<div class="row bold"><span>Change Due</span><span class="mono">${escapeHtml(formatPKR(order.changeDuePaisa))}</span></div>` : ''}
          <div class="rule"></div>
          <div class="center">
            ${!isTaxFree && qrDataUrl ? `<img src="${qrDataUrl}" alt="Fiscal QR" style="width:92px;height:92px;margin:4px auto;display:block;" />` : ''}
            ${!isTaxFree ? `<div class="mono bold" style="font-size:10px;">${escapeHtml(order.fiscalInvoiceNo || `INV-${order.orderNumber.replace('#', '')}`)}</div>` : ''}
            <div class="sub" style="margin-top:4px;">${escapeHtml(opts?.receiptFooter?.trim() || 'Thank you for dining with us!')}</div>
          </div>
        `,
      });
      await printHtmlViaIframe(html);
    }

    if (opts?.kickDrawer) {
      playDrawerKickSound();
      this.patch({
        drawerKickCount: this.state.drawerKickCount + 1,
        lastDrawerKickAt: new Date().toISOString(),
      });
    }

    return this.recordJob(
      'RECEIPT',
      `Receipt ${order.orderNumber} (${width})`,
      width,
      tx.transport,
      textPreview,
      bytes,
      tx.statusMessage,
      true,
      { printStatus: tx.ok ? 'PRINTED' : 'FAILED', orderNumber: order.orderNumber, printerName: tx.printerName, usedFallback: tx.usedFallback, outcomeUnknown: tx.outcomeUnknown }
    );
  }

  public async printGuestPreBill(params: {
    branchName: string;
    tableName: string;
    guestsCount?: number;
    items: OrderItem[];
    subtotalPaisa: number;
    discountPaisa: number;
    discountPercentBps?: number;
    serviceChargePaisa: number;
    serviceChargeBps?: number;
    roundOffPaisa?: number;
    cashTaxPaisa: number;
    digitalTaxPaisa: number;
    cashTotalPaisa: number;
    digitalTotalPaisa: number;
    customerName?: string;
    dualTaxActive?: boolean;
    logoUrl?: string;
    businessName?: string;
    receiptFooter?: string;
  }): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const branding: ReceiptBranding = {
      ...loadReceiptBranding(),
      ...(params.businessName ? { businessName: params.businessName } : {}),
      ...(params.receiptFooter ? { footer: params.receiptFooter } : {}),
      ...(params.logoUrl ? { logoUrl: params.logoUrl } : {}),
    };
    const logoBytes = resolvePrintFields(branding).logo
      ? await buildLogoRasterBytes(branding.logoUrl, width)
      : null;
    const { bytes, textPreview } = buildEscPosPreBill(params, width, branding, logoBytes);
    const tx = await this.transmitRawEscPos(bytes, `Pre-Bill ${params.tableName}`, undefined, {
      printer: this.routedReceiptPrinter(),
    });
    if (false) { // silent print only
      const itemsHtml = params.items
        .map(
          (it) => `
          <div style="margin-bottom:4px;">
            <div class="row bold">
              <span>${it.qty}x ${escapeHtml(it.name)}</span>
              <span class="mono">${escapeHtml(formatPKR(it.unitPricePaisa * it.qty - (it.discountPaisa || 0)))}</span>
            </div>
            ${it.modifiers.length > 0 ? `<div class="sub">+ ${escapeHtml(it.modifiers.map((m) => m.label).join(', '))}</div>` : ''}
          </div>`
        )
        .join('');

      const html = wrapThermalDocument({
        width,
        title: `Guest Check · ${params.tableName}`,
        bodyHtml: `
          <div class="center">
            <div class="badge">GUEST CHECK · PRE-BILL</div>
            <div class="bold" style="font-size:14px;margin-top:4px;">REKTRS KITCHEN</div>
            <div class="sub">${escapeHtml(params.branchName)}</div>
          </div>
          <div class="rule"></div>
          <div class="row sub">
            <span>Table: <strong class="mono">${escapeHtml(params.tableName)}</strong></span>
            <span>${params.guestsCount ? `Guests: ${params.guestsCount}` : 'Dine-In'}</span>
          </div>
          ${params.customerName ? `<div class="sub">Guest: ${escapeHtml(params.customerName || '')}</div>` : ''}
          <div class="sub">Printed: ${escapeHtml(new Date().toLocaleTimeString())}</div>
          <div class="rule"></div>
          ${itemsHtml}
          <div class="rule"></div>
          <div class="row"><span>Subtotal</span><span class="mono">${escapeHtml(formatPKR(params.subtotalPaisa))}</span></div>
          ${params.discountPaisa > 0 ? `<div class="row"><span>${discountLabel(params.discountPaisa, params.discountPercentBps)}</span><span class="mono">-${escapeHtml(formatPKR(params.discountPaisa))}</span></div>` : ''}
          ${params.serviceChargePaisa > 0 ? `<div class="row"><span>${serviceChargeLabel(params.serviceChargePaisa, Math.max(0, params.subtotalPaisa - params.discountPaisa), params.serviceChargeBps)}</span><span class="mono">${escapeHtml(formatPKR(params.serviceChargePaisa))}</span></div>` : ''}
          <div class="row"><span>Cash Tax</span><span class="mono">${escapeHtml(formatPKR(params.cashTaxPaisa))}</span></div>
          ${(params.roundOffPaisa || 0) !== 0 ? `<div class="row"><span>Round Off</span><span class="mono">${roundOffSigned(params.roundOffPaisa!, formatPKR)}</span></div>` : ''}
          <div class="solid-rule"></div>
          <div class="row bold" style="font-size:13px;"><span>CASH TOTAL</span><span class="mono">${escapeHtml(formatPKR(params.cashTotalPaisa))}</span></div>
          ${
            params.dualTaxActive
              ? `<div class="row bold" style="margin-top:4px;padding:4px;border:1px solid #0f172a;">
                   <span>CARD / RAAST TOTAL</span>
                   <span class="mono">${escapeHtml(formatPKR(params.digitalTotalPaisa))}</span>
                 </div>`
              : ''
          }
          <div class="rule"></div>
          <div class="center sub">Please review check · Ask server for Card/Raast payment</div>
        `,
      });
      await printHtmlViaIframe(html);
    }

    return this.recordJob(
      'PRE_BILL',
      `Pre-Bill ${params.tableName}`,
      width,
      tx.transport,
      textPreview,
      bytes,
      tx.statusMessage,
      true,
      { printStatus: tx.ok ? 'PRINTED' : 'QUEUED_RETRY', printerName: tx.printerName, usedFallback: tx.usedFallback, outcomeUnknown: tx.outcomeUnknown }
    );
  }

  public async printKitchenKot(
    ticket: {
      orderNumber: string;
      channel: string;
      tableName?: string;
      tableLocation?: string;
      waiterOrCashier: string;
      items: OrderItem[];
      orderNote?: string;
    },
    branchName: string,
    opts?: { forceOsDialog?: boolean; isRetry?: boolean; kitchen?: KitchenProfile; noOsFallback?: boolean; interactivePairing?: boolean }
  ): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const urduRaster = await buildKotUrduRasterBytes(ticket.items, width);
    const { bytes, textPreview } = buildEscPosKot(ticket, branchName, width, urduRaster);
    const routedKot = this.routedKotPrinter(opts?.kitchen);
    const transport = opts?.kitchen?.kotTransport || this.state.kotPrinterTransport;
    // Kitchen ka owner-set printer primary hai (Bluetooth/USB/LAN jo
    // set ho). Wo band/na mile aur fallback ON ho to doosra available
    // printer (masalan USB receipt printer) KOT print karega aur
    // status mein saaf likha ayega kis printer par gaya. Fallback OFF
    // ho to purana sakht behavior: sirf kitchen printer, warna queue.
    let tx: PrintTxResult = await this.transmitRawEscPos(
      bytes,
      `KOT ${ticket.orderNumber}`,
      !routedKot && transport === 'LAN' ? opts?.kitchen?.kotPrinterIp || this.state.kotPrinterIp : undefined,
      {
        interactivePairing: opts?.interactivePairing,
        printer: routedKot,
        kitchen: opts?.kitchen || null,
      }
    );

    const needsOsDialog = false; // silent print only — failed KOT queues for retry below
    if (needsOsDialog) {
      const html = wrapThermalDocument({
        width,
        title: `KOT ${ticket.orderNumber}`,
        bodyHtml: `
          <div class="center">
            <div class="badge">KITCHEN ORDER TICKET</div>
            <div class="bold mono" style="font-size:18px;margin-top:4px;">${escapeHtml(ticket.orderNumber)}</div>
            <div class="bold">${escapeHtml(ticket.channel)}${ticket.tableName ? ` · ${escapeHtml(ticket.tableName)}` : ''}</div>
            <div class="sub">${escapeHtml(ticket.waiterOrCashier)} · ${escapeHtml(new Date().toLocaleTimeString())}</div>
          </div>
          <div class="solid-rule"></div>
          ${ticket.items
            .map(
              (it) => `
            <div style="margin-bottom:7px;padding-bottom:5px;border-bottom:1px dashed #cbd5e1;">
              <div class="row bold" style="font-size:20px;line-height:1.25;">
                <span style="min-width:64px;font-size:26px;">${it.qty}x</span><span style="flex:1;">${escapeHtml(it.name)}</span>
                <span class="badge">${escapeHtml(it.station)}</span>
              </div>
              ${it.urduName ? `<div class="urdu">${escapeHtml(it.urduName)}</div>` : ''}
              ${(it.courseNo || 1) > 1 || it.seatNo ? `<div class="sub bold">Course ${it.courseNo || 1}${it.seatNo ? ` · Seat ${it.seatNo}` : ''}</div>` : ''}
              ${it.modifiers.length > 0 ? `<div class="bold" style="font-size:11px;">** ${escapeHtml(it.modifiers.map((m) => m.label).join(' · '))}</div>` : ''}
              ${it.note ? `<div class="bold" style="font-size:11px;">NOTE: ${escapeHtml(it.note)}</div>` : ''}
            </div>`
            )
            .join('')}
          ${ticket.orderNote ? `<div class="bold" style="padding:4px;border:1px solid #0f172a;">CHECK NOTE: ${escapeHtml(ticket.orderNote)}</div>` : ''}
        `,
      });
      const osOk = await printHtmlViaIframe(html);
      if (!tx) {
        tx = {
          transport: 'OS_PRINT',
          ok: osOk,
          statusMessage: osOk ? 'KOT sent to OS Print Spooler' : 'OS Print dialog could not be opened',
        };
      } else if (!tx.ok && osOk) {
        // Paper still reached a printer via OS dialog: record as printed, keep the failure reason visible.
        tx = { ...tx, ok: true };
      }
    }

    const finalTx = tx;
    // Production recording: a KOT that did not print is queued for retry, never lost.
    if (!finalTx.ok) {
      const now = new Date().toISOString();
      const existing = this.state.failedKotQueue.find((q) => q.orderNumber === ticket.orderNumber);
      const record: FailedKotRecord = existing
        ? { ...existing, attempts: existing.attempts + 1, lastAttemptAt: now, lastError: finalTx.statusMessage, outcomeUnknown: Boolean(finalTx.outcomeUnknown) }
        : {
            id: `kot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            orderNumber: ticket.orderNumber,
            channel: ticket.channel,
            tableName: ticket.tableName,
            waiterOrCashier: ticket.waiterOrCashier,
            items: ticket.items,
            orderNote: ticket.orderNote,
            branchName,
            lastError: finalTx.statusMessage,
            outcomeUnknown: Boolean(finalTx.outcomeUnknown),
            attempts: 1,
            firstFailedAt: now,
            lastAttemptAt: now,
          };
      this.patch({
        failedKotQueue: existing
          ? this.state.failedKotQueue.map((q) => (q.id === existing.id ? record : q))
          : [...this.state.failedKotQueue, record],
      });
    } else if (opts?.isRetry) {
      this.patch({
        failedKotQueue: this.state.failedKotQueue.filter((q) => q.orderNumber !== ticket.orderNumber),
      });
    }

    return this.recordJob(
      'KOT',
      `Kitchen KOT ${ticket.orderNumber}`,
      width,
      finalTx.transport,
      textPreview,
      bytes,
      finalTx.statusMessage,
      false,
      {
        printStatus: finalTx.ok ? 'PRINTED' : 'QUEUED_RETRY',
        orderNumber: ticket.orderNumber,
        attempts: (this.state.failedKotQueue.find((q) => q.orderNumber === ticket.orderNumber)?.attempts || 0) + (finalTx.ok ? 1 : 0),
        printerName: finalTx.printerName, usedFallback: finalTx.usedFallback, outcomeUnknown: finalTx.outcomeUnknown,
      }
    );
  }

  /**
   * Split an order's KOT per kitchen (items by station) and print each
   * kitchen's ticket on its own printer. KDS-only kitchens are skipped;
   * AUTO kitchens follow the terminal KDS/auto-print settings.
   */
  public async printOrderKots(
    ticket: {
      orderNumber: string;
      channel: string;
      tableName?: string;
      tableLocation?: string;
      waiterOrCashier: string;
      items: OrderItem[];
      orderNote?: string;
    },
    branchName: string,
    kitchens: KitchenProfile[] | undefined,
    kdsModuleActive: boolean,
    printStationQueueActive = false,
    forcePaper = false
  ): Promise<EscPosJob[]> {
    // Cashier Print Station owns KOT printing: this device (waiter mobile /
    // till) must not print locally or open a PDF dialog; server queued it.
    if (printStationQueueActive) return [];
    const profiles = resolveKitchens(kitchens).filter((k) => k.enabled);
    const jobs: EscPosJob[] = [];
    const assigned = new Set<string>();
    for (const kitchen of profiles) {
      const items = ticket.items.filter((it) => !assigned.has(it.lineId) && kitchen.stations.includes(it.station));
      if (items.length === 0) continue;
      items.forEach((it) => assigned.add(it.lineId));
      // Per-kitchen select: KDS only / Paper KOT only / Both.
      // Global KDS OFF overrides KDS-only: paper must print, order never lost.
      // Offline: server/KDS unreachable, paper is the only kitchen channel.
      const shouldPrint =
        forcePaper ||
        kitchen.output === 'KOT' ||
        kitchen.output === 'BOTH' ||
        (kitchen.output === 'KDS' && !this.state.kdsDisplayEnabled) ||
        (kitchen.output === 'AUTO' && this.shouldAutoPrintKot(kdsModuleActive));
      if (!shouldPrint) continue;
      jobs.push(
        await this.printKitchenKot(
          { ...ticket, items },
          branchName,
          { kitchen }
        )
      );
    }
    // Items belonging to no configured kitchen still need paper when there is no KDS.
    const unassigned = ticket.items.filter((it) => !assigned.has(it.lineId));
    if (unassigned.length > 0 && (forcePaper || this.shouldAutoPrintKot(kdsModuleActive))) {
      jobs.push(await this.printKitchenKot({ ...ticket, items: unassigned }, branchName));
    }
    return jobs;
  }

  /** Retry every queued failed KOT (e.g. after reconnecting the Bluetooth/LAN kitchen printer). */
  public async retryFailedKots(): Promise<{ printed: number; remaining: number }> {
    const queue = [...this.state.failedKotQueue];
    let printed = 0;
    for (const rec of queue) {
      // Aadha print ho chuka ho sakta hai: auto retry duplicate karega.
      // Operator paper check karke khud dobara print kare.
      if (rec.outcomeUnknown) continue;
      const job = await this.printKitchenKot(
        {
          orderNumber: rec.orderNumber,
          channel: rec.channel,
          tableName: rec.tableName,
          tableLocation: rec.tableLocation,
          waiterOrCashier: rec.waiterOrCashier,
          items: rec.items,
          orderNote: rec.orderNote,
        },
        rec.branchName,
        { isRetry: true }
      );
      if (job.printStatus === 'PRINTED') printed += 1;
    }
    return { printed, remaining: this.state.failedKotQueue.length };
  }

  public async printBagSticker(ticket: KdsTicket, branchName: string): Promise<EscPosJob> {
    const width: '58mm' = '58mm';
    const textPreview = [
      '=== DISPATCH BAG STICKER ===',
      `${ticket.orderNumber} (${ticket.channel})`,
      `Outlet: ${branchName}`,
      ...ticket.items.map((it) => `${it.qty}x ${it.name}`),
      'Drinks, Dips & Cutlery Verified ✓',
    ].join('\n');
    const bytes = concatBytes([
      new Uint8Array([ESC, 0x40]),
      encoder.encode(`${textPreview}\n\n\n`),
      new Uint8Array([GS, 0x56, 0x42, 0x00]),
    ]);
    const tx = await this.transmitRawEscPos(bytes, `Sticker ${ticket.orderNumber}`, undefined, { printer: this.routedReceiptPrinter() });
    if (false) { // silent print only
      const html = wrapThermalDocument({
        width,
        title: `Bag Sticker ${ticket.orderNumber}`,
        bodyHtml: `
          <div class="center">
            <div class="badge">DISPATCH BAG STICKER</div>
            <div class="bold mono" style="font-size:22px;margin-top:4px;">${escapeHtml(ticket.orderNumber)}</div>
            <div class="bold">${escapeHtml(ticket.channel)} · SEAL VERIFIED</div>
            <div class="sub">${escapeHtml(branchName)}</div>
          </div>
          <div class="rule"></div>
          ${ticket.items.map((it) => `<div class="bold">${it.qty}x ${escapeHtml(it.name)}</div>`).join('')}
          <div class="rule"></div>
          <div class="center sub">+ Drinks, Dips & Cutlery Checked</div>
        `,
      });
      await printHtmlViaIframe(html);
    }
    return this.recordJob('STICKER', `Bag Sticker ${ticket.orderNumber}`, width, tx.transport, textPreview, bytes, tx.statusMessage, false, { printStatus: tx.ok ? 'PRINTED' : 'QUEUED_RETRY', printerName: tx.printerName, usedFallback: tx.usedFallback, outcomeUnknown: tx.outcomeUnknown });
  }

  public async printZReport(params: {
    branchName: string;
    layout: 'A4' | 'THERMAL';
    shiftNumber: number;
    cashierName: string;
    isSealed: boolean;
    fiscalAuthorityLabel: string;
    orderCount: number;
    grossSalesPaisa: number;
    discountsPaisa: number;
    taxPaisa: number;
    serviceChargePaisa?: number;
    netSalesPaisa: number;
    cashSalesPaisa: number;
    digitalSalesPaisa: number;
    udhaarSalesPaisa: number;
    openingFloatPaisa: number;
    payInPaisa: number;
    payOutPaisa: number;
    cashDropPaisa?: number;
    retainedFloatPaisa?: number;
    denominations?: Record<string, number>;
    expectedCashPaisa: number;
    countedCashPaisa: number | null;
    variancePaisa: number | null;
    taxSlabs: Array<{ label: string; rateLabel: string; billCount: number; taxableBasePaisa: number; taxPaisa: number }>;
  }): Promise<EscPosJob> {
    const width: '80mm' | 'A4' = params.layout === 'THERMAL' ? '80mm' : 'A4';
    // Ek hi Z template: web aur server mobile payload dono yahi builder.
    const { bytes, textPreview } = buildEscPosZReport(params);

    // Z-Report owner-set Z/receipt printer par pehle print hota hai;
    // wo na mile aur fallback ON ho to doosra available printer
    // (Bluetooth bhi) — status mein printer ka naam saaf ata hai.
    // Kabhi fake OS-spooler success nahi.
    const tx = await this.transmitRawEscPos(bytes, `Z-Report #${params.shiftNumber}`, undefined, {
      interactivePairing: true,
      printer: this.routedZReportPrinter() || this.routedReceiptPrinter(),
    });

    if (false) { // silent print only — no OS/PDF dialog for Z-report
      const html = wrapThermalDocument({
        width,
        title: `Daily Z-Report Shift #${params.shiftNumber}`,
        bodyHtml: `
          <div class="${params.layout === 'THERMAL' ? 'center' : 'row'}">
            <div>
              <div class="bold" style="font-size:${params.layout === 'A4' ? '18px' : '14px'};">DAILY FISCAL Z-REPORT</div>
              <div class="sub">${escapeHtml(params.branchName)} · ${escapeHtml(params.fiscalAuthorityLabel)}</div>
            </div>
            <div class="mono bold" style="font-size:13px;">Shift #${params.shiftNumber} · ${params.isSealed ? 'SEALED' : 'LIVE'}</div>
          </div>
          <div class="solid-rule"></div>
          <div class="row sub"><span>Cashier: ${escapeHtml(params.cashierName)}</span><span>Paid Bills: ${params.orderCount}</span></div>
          <div class="sub">Printed: ${escapeHtml(new Date().toLocaleString())}</div>
          <div class="rule"></div>
          <div class="row"><span>Gross Sales (Incl. Tax)</span><span class="mono bold">${escapeHtml(formatPKR(params.grossSalesPaisa))}</span></div>
          <div class="row"><span>Discounts</span><span class="mono">-${escapeHtml(formatPKR(params.discountsPaisa))}</span></div>
          <div class="row"><span>Net Sales (Excl. Tax)</span><span class="mono bold">${escapeHtml(formatPKR(params.netSalesPaisa))}</span></div>
          <div class="row"><span>Output Tax Liability</span><span class="mono bold">${escapeHtml(formatPKR(params.taxPaisa))}</span></div>
          <div class="rule"></div>
          <div class="bold" style="margin-bottom:4px;">Tax Rate Breakdown</div>
          <table>
            <thead><tr><th>Slab</th><th>Rate</th><th>Bills</th><th class="right">Tax</th></tr></thead>
            <tbody>
              ${params.taxSlabs
                .map(
                  (s) =>
                    `<tr><td>${escapeHtml(s.label)}</td><td class="mono">${escapeHtml(s.rateLabel)}</td><td class="mono">${s.billCount}</td><td class="mono right">${escapeHtml(formatPKR(s.taxPaisa))}</td></tr>`
                )
                .join('')}
            </tbody>
          </table>
          <div class="rule"></div>
          <div class="bold" style="margin-bottom:4px;">Cash Drawer & Tender Reconciliation</div>
          <div class="row"><span>Opening Float</span><span class="mono">${escapeHtml(formatPKR(params.openingFloatPaisa))}</span></div>
          <div class="row"><span>Cash Sales</span><span class="mono">${escapeHtml(formatPKR(params.cashSalesPaisa))}</span></div>
          <div class="row"><span>Digital (Card / Raast / Wallets)</span><span class="mono">${escapeHtml(formatPKR(params.digitalSalesPaisa))}</span></div>
          <div class="row"><span>Credit (Udhaar / Corporate)</span><span class="mono">${escapeHtml(formatPKR(params.udhaarSalesPaisa))}</span></div>
          <div class="row"><span>Cash Pay-In</span><span class="mono">+${escapeHtml(formatPKR(params.payInPaisa))}</span></div>
          <div class="row"><span>Cash Pay-Out / Mandi</span><span class="mono">-${escapeHtml(formatPKR(params.payOutPaisa))}</span></div>
          <div class="solid-rule"></div>
          <div class="row bold" style="font-size:13px;"><span>Expected Drawer Cash</span><span class="mono">${escapeHtml(formatPKR(params.expectedCashPaisa))}</span></div>
          ${params.countedCashPaisa !== null ? `<div class="row"><span>Counted Cash Sealed</span><span class="mono bold">${escapeHtml(formatPKR(params.countedCashPaisa || 0))}</span></div>` : ''}
          ${params.variancePaisa !== null ? `<div class="row bold"><span>Variance</span><span class="mono">${escapeHtml(formatPKR(params.variancePaisa || 0))}</span></div>` : ''}
        `,
      });
      await printHtmlViaIframe(html);
    }

    return this.recordJob('Z_REPORT', `Z-Report Shift #${params.shiftNumber}`, width, tx.transport, textPreview, bytes, tx.statusMessage, false, { printStatus: tx.ok ? 'PRINTED' : 'QUEUED_RETRY', printerName: tx.printerName, usedFallback: tx.usedFallback, outcomeUnknown: tx.outcomeUnknown });
  }

  public async printTestSlip(branchName: string, openOsDialog = false): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const { bytes, textPreview } = buildEscPosTestSlip(branchName, width);
    const tx = await this.transmitRawEscPos(bytes, 'ESC/POS Hardware Self-Test', undefined, { interactivePairing: true, printer: this.routedReceiptPrinter() });
    if (false) { // silent print only — test slip goes direct to paired printer
      const html = wrapThermalDocument({
        width,
        title: 'Rektrs Printer Self-Test',
        bodyHtml: `
          <div class="center">
            <div class="bold" style="font-size:14px;">REKTRS HARDWARE HUB</div>
            <div class="badge">ESC/POS ${width.toUpperCase()} SELF-TEST</div>
          </div>
          <div class="rule"></div>
          <div class="row"><span>Outlet</span><span class="bold">${escapeHtml(branchName)}</span></div>
          <div class="row"><span>Paper Width</span><span class="mono">${width}</span></div>
          <div class="row"><span>Transport</span><span class="mono">${tx.transport}</span></div>
          <div class="row"><span>Time</span><span class="mono">${escapeHtml(new Date().toLocaleTimeString())}</span></div>
          <div class="rule"></div>
          <div class="center bold">PRINTER & OS SPOOLER READY ✓</div>
        `,
      });
      await printHtmlViaIframe(html);
    }
    return this.recordJob('TEST_PAGE', `ESC/POS Self-Test (${width})`, width, tx.transport, textPreview, bytes, tx.statusMessage, true, { printStatus: tx.ok ? 'PRINTED' : 'QUEUED_RETRY', printerName: tx.printerName, usedFallback: tx.usedFallback, outcomeUnknown: tx.outcomeUnknown });
  }

  /**
   * Stock transfer challan on the paired thermal printer — direct ESC/POS
   * only, the OS/PDF dialog never opens (silent print rule). A failed send
   * is recorded as a FAILED job for retry, never silently lost.
   */
  public async printStockTransferChallan(
    params: StockTransferChallanParams,
    opts?: {
      width?: '80mm' | '72mm' | '58mm';
      businessName?: string;
      logoUrl?: string;
      /** Selected POS/receipt printer from the Hardware routing dropdowns. */
      printer?: PrinterProfile | null;
      jobKind?: 'TRANSFER_CHALLAN' | 'MOVEMENT_RECEIPT';
    }
  ): Promise<EscPosJob> {
    const width = opts?.width || opts?.printer?.paperWidth || this.state.printerPaperWidth;
    const branding: ReceiptBranding = {
      ...loadReceiptBranding(),
      ...(opts?.businessName ? { businessName: opts.businessName } : {}),
      ...(opts?.logoUrl ? { logoUrl: opts.logoUrl } : {}),
    };
    const logoBytes = resolvePrintFields(branding).logo
      ? await buildLogoRasterBytes(branding.logoUrl, width)
      : null;
    const { bytes, textPreview } = buildEscPosStockTransferChallan(params, width, branding, logoBytes);
    const tx = await this.transmitRawEscPos(bytes, `Stock Transfer ${params.transferNo}`, undefined, {
      interactivePairing: true,
      printer: opts?.printer || this.routedReceiptPrinter(),
    });
    return this.recordJob(
      opts?.jobKind || 'TRANSFER_CHALLAN',
      `${params.title || 'Stock Transfer Challan'} ${params.transferNo} (${width})`,
      width,
      tx.transport,
      textPreview,
      bytes,
      tx.statusMessage,
      true,
      { printStatus: tx.ok ? 'PRINTED' : 'QUEUED_RETRY', orderNumber: params.transferNo, printerName: tx.printerName, usedFallback: tx.usedFallback, outcomeUnknown: tx.outcomeUnknown }
    );
  }

  /**
   * Recipe card on the selected POS/receipt printer — direct ESC/POS only,
   * never a print dialog. No reachable printer = QUEUED_RETRY job the
   * operator can reprint from the same button after pairing.
   */
  public async printRecipeCard(
    params: RecipeCardParams,
    opts?: {
      width?: '80mm' | '72mm' | '58mm';
      businessName?: string;
      logoUrl?: string;
      printer?: PrinterProfile | null;
    }
  ): Promise<EscPosJob> {
    const width = opts?.width || opts?.printer?.paperWidth || this.state.printerPaperWidth;
    const branding: ReceiptBranding = {
      ...loadReceiptBranding(),
      ...(opts?.businessName ? { businessName: opts.businessName } : {}),
      ...(opts?.logoUrl ? { logoUrl: opts.logoUrl } : {}),
    };
    const logoBytes = resolvePrintFields(branding).logo
      ? await buildLogoRasterBytes(branding.logoUrl, width)
      : null;
    const { bytes, textPreview } = buildEscPosRecipeCard(params, width, branding, logoBytes);
    const tx = await this.transmitRawEscPos(bytes, `Recipe Card ${params.dishName}`, undefined, {
      interactivePairing: true,
      printer: opts?.printer || this.routedReceiptPrinter(),
    });
    return this.recordJob(
      'RECIPE_CARD',
      `Recipe Card ${params.dishName} (${width})`,
      width,
      tx.transport,
      textPreview,
      bytes,
      tx.statusMessage,
      true,
      { printStatus: tx.ok ? 'PRINTED' : 'QUEUED_RETRY', orderNumber: params.dishName, printerName: tx.printerName, usedFallback: tx.usedFallback, outcomeUnknown: tx.outcomeUnknown }
    );
  }

  public async kickCashDrawer(params: { reason?: string; orderNumber?: string } = {}): Promise<{
    transport: PrinterTransport;
    job: EscPosJob;
  }> {
    const tx = await this.transmitRawEscPos(DRAWER_KICK_BYTES, params.orderNumber ? `Drawer ${params.orderNumber}` : 'Manual Drawer Kick', undefined, { printer: this.routedReceiptPrinter(), noFallback: true });
    playDrawerKickSound();
    const now = new Date().toISOString();
    this.patch({
      drawerKickCount: this.state.drawerKickCount + 1,
      lastDrawerKickAt: now,
    });
    const textPreview = [
      '=== RJ11 CASH DRAWER PULSE ===',
      `Command : ESC p 0 25 250 (Pin 2)`,
      `Bytes   : 1B 70 00 19 FA`,
      `Channel : ${tx.transport}`,
      `Reason  : ${params.reason || (params.orderNumber ? `Cash Sale ${params.orderNumber}` : 'Manual Drawer Kick')}`,
      `Time    : ${new Date(now).toLocaleTimeString()}`,
    ].join('\n');
    const job = this.recordJob(
      'DRAWER_KICK',
      params.orderNumber ? `Drawer Kick · ${params.orderNumber}` : 'Manual Drawer Kick',
      this.state.printerPaperWidth,
      tx.transport,
      textPreview,
      DRAWER_KICK_BYTES,
      tx.statusMessage,
      false
    );

    try {
      await fetch('/api/v1/hardware/drawer-kick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: params.reason || 'Hardware Hub Drawer Kick',
          mode: tx.transport,
          orderNumber: params.orderNumber,
        }),
      });
    } catch {
      // Offline mode keeps local kick operational
    }

    return { transport: tx.transport, job };
  }

  public setManualScaleGrams(grams: number) {
    // A typed-in weight is a manual entry, never a connected scale reading.
    this.patch({
      scaleTransport: 'MANUAL',
      scaleDeviceName: 'Manual weight entry (no scale connected)',
      scaleRawGrams: Math.max(0, Math.round(grams)),
      scaleConnected: false,
    });
  }

  public tareScale() {
    this.patch({ scaleTareOffsetGrams: this.state.scaleRawGrams });
  }

  public clearTare() {
    this.patch({ scaleTareOffsetGrams: 0 });
  }

  public async connectSerialScale(): Promise<{ ok: boolean; message: string }> {
    const nav = navigator as unknown as { serial?: { requestPort(): Promise<SerialPortLike> } };
    if (!nav.serial) {
      return {
        ok: false,
        message: 'Web Serial is unavailable in this browser. You can still type a manual weight entry.',
      };
    }
    try {
      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 9600 });
      this.serialScale = port;
      this.patch({
        scaleTransport: 'SERIAL',
        scaleDeviceName: 'USB-Serial Kitchen Scale (9600 baud)',
        scaleConnected: true,
        scaleTareOffsetGrams: 0,
      });
      void this.readScaleLoop(port);
      return { ok: true, message: 'Connected physical Web Serial kitchen scale.' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scale pairing cancelled.';
      return { ok: false, message: msg };
    }
  }

  private async readScaleLoop(port: SerialPortLike) {
    if (!port.readable || this.scaleReaderActive) return;
    this.scaleReaderActive = true;
    const decoder = new TextDecoder();
    let buffer = '';
    const reader = port.readable.getReader();
    try {
      while (this.serialScale === port) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/[\r\n]+/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            const match = line.match(/([-+]?\d+(?:\.\d+)?)\s*(g|kg|oz)?/i);
            if (match) {
              let num = parseFloat(match[1]);
              const unit = (match[2] || 'g').toLowerCase();
              if (unit === 'kg') num *= 1000;
              else if (unit === 'oz') num *= 28.3495;
              if (!Number.isNaN(num)) {
                this.patch({ scaleRawGrams: Math.max(0, Math.round(num)) });
              }
            }
          }
        }
      }
    } catch {
      this.patch({
        scaleTransport: 'MANUAL',
        scaleDeviceName: 'Manual Calibrated Scale / RS-232 Ready',
      });
    } finally {
      this.scaleReaderActive = false;
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }
  }

  public switchScaleToManual() {
    if (this.serialScale) {
      void this.serialScale.close().catch(() => {});
      this.serialScale = null;
    }
    this.patch({
      scaleTransport: 'MANUAL',
      scaleDeviceName: 'Manual Calibrated Weight Entry',
      scaleConnected: true,
    });
  }
}

export const hardwareHub = new HardwareHubController();

export function useHardwareHub(): HardwareHubState {
  const [snap, setSnap] = useState<HardwareHubState>(() => hardwareHub.getState());
  useEffect(() => hardwareHub.subscribe(() => setSnap(hardwareHub.getState())), []);
  return snap;
}
