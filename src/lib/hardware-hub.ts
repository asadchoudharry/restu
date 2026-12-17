import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { KdsTicket, KitchenProfile, Order, OrderItem, PrintRoutingConfig, PrinterProfile, TenderLine } from '../types/rektrs.ts';

export const ALL_KITCHEN_STATIONS = ['Grill', 'BBQ', 'Tandoor', 'Fryer', 'Karahi', 'Chinese', 'Rice & Biryani', 'Fast Food', 'Continental', 'Soup', 'Salad & Raita', 'Drinks', 'Dessert', 'Tea & Juice'];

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
      transport: k.kotTransport === 'LAN' ? 'LAN' : k.kotTransport === 'OS_PRINT' ? 'OS_PRINT' : 'BLUETOOTH',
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

export function resolvePrintRouting(
  routing: PrintRoutingConfig | null | undefined,
  printers: PrinterProfile[]
): Required<PrintRoutingConfig> {
  const pick = (id: string | undefined, kind: PrinterProfile['kind']) =>
    printersForKind(printers, kind).find((p) => p.id === id)?.id ||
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

/** Apply a kitchen's assigned printer onto its legacy transport fields. */
export function kitchenWithPrinter(kitchen: KitchenProfile, printers: PrinterProfile[]): KitchenProfile {
  const printer = printers.find((p) => p.id === kitchen.printerId && p.enabled);
  if (!printer) return kitchen;
  return {
    ...kitchen,
    kotTransport: printer.transport === 'LAN' ? 'LAN' : printer.transport === 'BLUETOOTH' ? 'BLUETOOTH' : 'OS_PRINT',
    kotPrinterIp: printer.ip || kitchen.kotPrinterIp,
    bluetoothPrinterName: printer.bluetoothPrinterName || kitchen.bluetoothPrinterName,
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
    if (p.kind === 'KOT' && !p.bluetoothPrinterName && legacy.bluetoothPrinterName && p.transport === 'BLUETOOTH') {
      return { ...p, bluetoothPrinterName: legacy.bluetoothPrinterName };
    }
    return p;
  });
  // Every kitchen gets an explicit printer so dropdowns never look empty:
  // its own registry printer if present, else the first enabled KOT printer.
  const firstKot = nextPrinters.find((p) => p.enabled && (p.kind === 'KOT' || p.kind === 'ANY'));
  const nextKitchens = kitchens.map((k) => {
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
}

export interface FailedKotRecord {
  id: string;
  orderNumber: string;
  channel: string;
  tableName?: string;
  waiterOrCashier: string;
  items: OrderItem[];
  orderNote?: string;
  branchName: string;
  lastError: string;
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
  // Every Bluetooth printer ever paired on this terminal, with live status.
  bluetoothPrinters: Array<{ name: string; connected: boolean }>;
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
  transferOut(endpointNumber: number, data: Uint8Array): Promise<unknown>;
  configuration?: {
    interfaces?: Array<{
      interfaceNumber: number;
      alternates: Array<{
        endpoints: Array<{ direction: string; endpointNumber: number }>;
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
    const maxW = width === '58mm' ? 240 : 320;
    const scale = Math.min(1, maxW / Math.max(1, img.naturalWidth));
    const w = Math.max(8, Math.floor((img.naturalWidth * scale) / 8) * 8);
    const h = Math.max(1, Math.min(160, Math.round(img.naturalHeight * (w / Math.max(1, img.naturalWidth)))));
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
  serviceChargePaisa: number;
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
    ...(pf.discount && params.discountPaisa > 0 ? [padRow('Discount', `-${formatPKR(params.discountPaisa)}`, cols)] : []),
    ...(pf.serviceCharge && params.serviceChargePaisa > 0 ? [padRow('Service Charge', formatPKR(params.serviceChargePaisa), cols)] : []),
     ...(params.cashTaxPaisa>0?[padRow('Tax',formatPKR(params.cashTaxPaisa),cols)]:[]),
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
    lines.push(padRow('Discount', `-${formatPKR(order.discountPaisa)}`, cols));
  }
  if (pf.serviceCharge && (order.serviceChargePaisa || 0) > 0) {
    lines.push(padRow('Service Charge', formatPKR(order.serviceChargePaisa || 0), cols));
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
    new Uint8Array([ESC, 0x40]),
    ...(logoBytes && pf.logo ? [logoBytes] : []),
    new Uint8Array([ESC, 0x61, 0x01, ESC, 0x45, 0x01]),
    encoder.encode(`${pf.businessName ? brand : (lines[0] || '')}\n`),
    new Uint8Array([ESC, 0x45, 0x00, ESC, 0x61, 0x00]),
    encoder.encode(`${lines.slice(1).join('\n')}\n\n\n`),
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

export function buildEscPosKot(
  ticket: {
    orderNumber: string;
    channel: string;
    tableName?: string;
    waiterOrCashier: string;
    items: OrderItem[];
    orderNote?: string;
  },
  branchName: string,
  width: '80mm' | '72mm' | '58mm' = '80mm'
): { bytes: Uint8Array; textPreview: string } {
  const cols = width === '58mm' ? 32 : 42;
  const rule = '='.repeat(cols);
  const lines: string[] = [
    centerLine('KITCHEN ORDER TICKET (KOT)', cols),
    centerLine(branchName, cols),
    rule,
    padRow(`ORDER ${ticket.orderNumber}`, ticket.channel, cols),
    padRow(ticket.tableName || 'Counter', ticket.waiterOrCashier, cols),
    padRow('Time', new Date().toLocaleTimeString(), cols),
    rule,
  ];
  for (const it of ticket.items) {
    lines.push(padRow(`${it.qty}x ${it.name}${it.qty % 1 === 0.5 ? ' (Half)' : ''}`, `[${it.station}]`, cols));
    if ((it.courseNo || 1) > 1) {
      lines.push(`   COURSE ${it.courseNo}${it.seatNo ? ` · SEAT ${it.seatNo}` : ''}`);
    } else if (it.seatNo) {
      lines.push(`   SEAT ${it.seatNo}`);
    }
    if (it.modifiers.length > 0) {
      lines.push(`   ** ${it.modifiers.map((m) => m.label).join(', ')}`.slice(0, cols));
    }
    if (it.note) {
      lines.push(`   NOTE: ${it.note}`.slice(0, cols));
    }
  }
  if (ticket.orderNote) {
    lines.push(rule);
    lines.push(`CHECK NOTE: ${ticket.orderNote}`);
  }
  lines.push(rule);
  const textPreview = lines.join('\n');
  const bytes = concatBytes([
    new Uint8Array([ESC, 0x40]),
    new Uint8Array([ESC, 0x61, 0x01, ESC, 0x45, 0x01]),
    encoder.encode(`KITCHEN TICKET ${ticket.orderNumber}\n`),
    new Uint8Array([ESC, 0x45, 0x00, ESC, 0x61, 0x00]),
    encoder.encode(`${lines.slice(1).join('\n')}\n\n\n`),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ]);
  return { bytes, textPreview };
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
  private usbOutEndpoint = 1;
  private serialPrinter: SerialPortLike | null = null;
  private serialScale: SerialPortLike | null = null;
  private blePrinter: BleDeviceLike | null = null;
  private bleWriteChar: BleCharacteristicLike | null = null;
  private bleDevices = new Map<string, { device: BleDeviceLike; writeChar: BleCharacteristicLike | null }>();
  private bleListenerDevices = new WeakSet<object>();
  private bleReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private bleReconnectAttempts = 0;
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
      document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
      setInterval(() => { if (this.state.bluetoothPrinters.some((b) => !b.connected)) kick(); }, 45000);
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
      try {
        localStorage.setItem(
          scopedKey(STORAGE_KEY),
          JSON.stringify({
            printerTransport:
              this.state.printerTransport === 'SERIAL' ? 'OS_PRINT' : this.state.printerTransport,
            usbPrinterName: this.state.usbPrinterName,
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
      try { localStorage.setItem(scopedKey(BLE_PRINTERS_KEY), JSON.stringify(this.state.bluetoothPrinters.map((b) => b.name))); } catch { /* ignore */ }
      try {
        localStorage.setItem(scopedKey(FAILED_KOT_KEY), JSON.stringify(this.state.failedKotQueue));
      } catch {
        // ignore storage quota
      }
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

  private async attachBlePrinter(device: BleDeviceLike): Promise<void> {
    if (!device.gatt) throw new Error('Bluetooth printer has no GATT service.');
    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();
    let writeChar: BleCharacteristicLike | null = null;
    for (const svc of services) {
      try {
        const chars = await svc.getCharacteristics();
        writeChar =
          chars.find((c) => c.properties?.writeWithoutResponse) ||
          chars.find((c) => c.properties?.write) ||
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
      bluetoothPrinters: [...this.state.bluetoothPrinters.filter((b) => b.name !== bleName), { name: bleName, connected: true }],
      kotPrinterTransport: 'BLUETOOTH',
      // Pairing kitchen Bluetooth must NOT steal POS receipt routing
      // from a selected USB/LAN receipt printer.
      ...(this.state.printerTransport === 'USB' || this.state.printerTransport === 'NETWORK_IP'
        ? {}
        : {
            printerTransport: 'BLUETOOTH' as PrinterTransport,
            printerDeviceName: `Bluetooth Printer (${device.name || 'BLE printer'})`,
          }),
    });
  }

  /** Pair the kitchen Bluetooth (BLE) thermal printer. Must run from a user tap. */
  public async connectBluetoothPrinter(): Promise<{ ok: boolean; message: string }> {
    const nav = navigator as unknown as {
      bluetooth?: {
        requestDevice(opts: Record<string, unknown>): Promise<BleDeviceLike>;
      };
    };
    if (!nav.bluetooth) {
      return {
        ok: false,
        message:
          'Web Bluetooth is unavailable in this browser. Use Chrome/Edge, or pair the printer in OS Bluetooth settings and choose OS Print for KOT.',
      };
    }
    try {
      const device = await nav.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: BLE_PRINTER_SERVICES,
      });
      await this.attachBlePrinter(device);
      return { ok: true, message: `Bluetooth kitchen printer connected: ${this.state.bluetoothPrinterName}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth pairing cancelled.';
      return { ok: false, message: msg };
    }
  }

  private scheduleBleReconnect() {
    if (this.bleReconnectTimer || this.state.bluetoothPrinters.length === 0) return;
    const delays = [1500, 4000, 10000, 30000, 60000];
    const delay = delays[Math.min(this.bleReconnectAttempts, delays.length - 1)];
    this.bleReconnectAttempts += 1;
    this.bleReconnectTimer = setTimeout(() => {
      this.bleReconnectTimer = null;
      void this.reconnectAllBluetoothPrinters().then(() => {
        if (this.state.bluetoothPrinters.some((b) => !b.connected)) this.scheduleBleReconnect();
      });
    }, delay);
  }

  /** Remember registry Bluetooth printers so they auto-reconnect too. */
  public registerBluetoothPrinters(names: string[]) {
    const clean = [...new Set(names.filter(Boolean))];
    const merged = [...this.state.bluetoothPrinters];
    for (const name of clean) if (!merged.some((b) => b.name === name)) merged.push({ name, connected: false });
    if (merged.length !== this.state.bluetoothPrinters.length) this.patch({ bluetoothPrinters: merged });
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
    let any = false;
    for (const name of names) {
      if (await this.reconnectBluetoothPrinter(name)) any = true;
    }
    return any;
  }

  /** Reconnect one previously paired BLE printer without a picker, when the browser allows it. */
  public async reconnectBluetoothPrinter(name?: string): Promise<boolean> {
    const target = name || this.state.bluetoothPrinterName;
    if (!target) return false;
    const known = this.bleDevices.get(target);
    if (known?.writeChar && known.device.gatt?.connected) return true;
    if (known) {
      try { await this.attachBlePrinter(known.device); return true; } catch { known.writeChar = null; }
    }
    const nav = navigator as unknown as {
      bluetooth?: { getDevices?: () => Promise<BleDeviceLike[]> };
    };
    if (!nav.bluetooth?.getDevices) return false;
    try {
      const devices = await nav.bluetooth.getDevices();
      // Exact saved name only: never grab a different printer.
      const match = devices.find((d) => d.name && d.name === target);
      if (!match) return false;
      await this.attachBlePrinter(match);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Manual Print tap: silent reconnect first; only if the browser has no
   * remembered permission for this site (Windows pairing alone is not
   * enough for Web Bluetooth) open the one-time pairing picker, then print.
   * Never opens the OS print/PDF dialog.
   */
  public async ensureBluetoothPrinterInteractive(): Promise<boolean> {
    if (await this.reconnectBluetoothPrinter()) return true;
    const res = await this.connectBluetoothPrinter();
    return res.ok;
  }

  private async writeBleEscPos(bytes: Uint8Array, printerName?: string): Promise<void> {
    // Serialize BLE writes: receipt + KOT firing together must not
    // interleave chunks on one characteristic (drops the connection).
    const run = () => this.writeBleEscPosNow(bytes, printerName);
    const result = this.bleWriteQueue.then(run, run);
    this.bleWriteQueue = result.catch(() => undefined);
    return result;
  }

  private async writeBleEscPosNow(bytes: Uint8Array, printerName?: string): Promise<void> {
    const targetName = printerName || this.state.bluetoothPrinterName;
    if (targetName && !this.state.bluetoothPrinters.some((b) => b.name === targetName)) {
      this.patch({ bluetoothPrinters: [...this.state.bluetoothPrinters, { name: targetName, connected: false }] });
    }
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        let entry = targetName ? this.bleDevices.get(targetName) : undefined;
        if (!entry?.writeChar || !entry.device.gatt?.connected) {
          const ok = await this.reconnectBluetoothPrinter(targetName || undefined);
          entry = targetName ? this.bleDevices.get(targetName) : undefined;
          if (!ok || !entry?.writeChar) throw new Error('Bluetooth printer is not connected.');
        }
        const writeChar = entry.writeChar;
        const CHUNK = 180;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          const chunk = bytes.slice(i, i + CHUNK);
          if (writeChar.writeValueWithoutResponse) {
            await writeChar.writeValueWithoutResponse(chunk);
          } else {
            await writeChar.writeValue(chunk);
          }
          // Small pacing delay: BLE thermal printers drop bytes on back-to-back writes.
          await new Promise((r) => setTimeout(r, 12));
        }
        this.patch({
          bluetoothPrinterConnected: this.state.bluetoothPrinterName === targetName ? true : this.state.bluetoothPrinterConnected,
          bluetoothPrinters: this.state.bluetoothPrinters.map((b) => (b.name === targetName ? { ...b, connected: true } : b)),
        });
        return;
      } catch (err) {
        lastErr = err;
        const failed = targetName ? this.bleDevices.get(targetName) : undefined;
        if (failed) failed.writeChar = null;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 700));
      }
    }
    this.patch({
      bluetoothPrinterConnected: this.state.bluetoothPrinterName === targetName ? false : this.state.bluetoothPrinterConnected,
      bluetoothPrinters: this.state.bluetoothPrinters.map((b) => (b.name === targetName ? { ...b, connected: false } : b)),
    });
    this.scheduleBleReconnect();
    throw lastErr instanceof Error ? lastErr : new Error('Bluetooth printer is not connected.');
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
    await device.selectConfiguration(1);
    const iface = device.configuration?.interfaces?.find((i) =>
      i.alternates?.some((a) => a.endpoints?.some((ep) => ep.direction === 'out'))
    ) || device.configuration?.interfaces?.[0];
    const ifaceNum = iface?.interfaceNumber ?? 0;
    await device.claimInterface(ifaceNum);
    const outEp = iface?.alternates?.flatMap((a) => a.endpoints || []).find((ep) => ep.direction === 'out');
    this.usbOutEndpoint = outEp?.endpointNumber ?? 1;
    this.usbPrinter = device;
    this.serialPrinter = null;
    const name = device.productName || 'USB ESC/POS Thermal Printer';
    this.patch({
      printerTransport: 'USB',
      printerDeviceName: `USB Printer (${name})`,
      usbPrinterName: name,
      usbPrinterConnected: true,
    });
  }

  /** POS Receipt routing selected a USB printer: USB wins, no BT fallback. */
  public selectUsbReceiptPrinter(name?: string): void {
    this.patch({
      printerTransport: 'USB',
      printerDeviceName: `USB Printer (${name || this.state.usbPrinterName || 'connect in Hardware settings'})`,
      ...(name ? { usbPrinterName: name } : {}),
    });
    void this.reconnectUsbPrinter();
  }

  public async reconnectUsbPrinter(): Promise<boolean> {
    const nav = navigator as unknown as { usb?: { getDevices(): Promise<UsbDeviceLike[]> } };
    if (!nav.usb?.getDevices) return false;
    try {
      const devices = await nav.usb.getDevices();
      const device = this.state.usbPrinterName ? devices.find((d) => d.productName && d.productName === this.state.usbPrinterName) : devices[0];
      if (!device) { this.patch({ usbPrinterConnected: false }); return false; }
      await this.openUsbDevice(device);
      return true;
    } catch {
      this.patch({ usbPrinterConnected: false });
      return false;
    }
  }

  public async connectUsbPrinter(): Promise<{ ok: boolean; message: string }> {
    const nav = navigator as unknown as { usb?: { requestDevice(opts: { filters: unknown[] }): Promise<UsbDeviceLike> } };
    if (!nav.usb) {
      return { ok: false, message: 'WebUSB requires Chrome/Edge over HTTPS. Connect the USB printer and use Chrome/Edge on this terminal.' };
    }
    try {
      const device = await nav.usb.requestDevice({ filters: [] });
      await this.openUsbDevice(device);
      return { ok: true, message: `USB receipt printer connected: ${this.state.usbPrinterName}. POS bills will print on USB, not Bluetooth.` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'USB pairing cancelled.';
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
        printerTransport: 'SERIAL',
        printerDeviceName: 'RS-232 / USB-Serial ESC/POS Printer (9600 baud)',
      });
      return { ok: true, message: 'Connected Serial ESC/POS thermal printer.' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Serial port selection cancelled.';
      return { ok: false, message: msg };
    }
  }

  private async transmitRawEscPos(
    bytes: Uint8Array,
    label: string,
    overrideHost?: string,
    opts?: { interactivePairing?: boolean; printer?: PrinterProfile | null }
  ): Promise<{ transport: PrinterTransport; ok: boolean; statusMessage: string }> {
    // Routing-dropdown printer (Hardware settings): the selected POS/receipt
    // printer decides the transport. OS_PRINT never opens a dialog — the job
    // is honestly queued for retry until a direct printer is selected/paired.
    const routed = opts?.printer || null;
    if (routed && !overrideHost) {
      if (routed.transport === 'OS_PRINT') {
        return {
          transport: 'OS_PRINT',
          ok: false,
          statusMessage: `"${routed.name}" is set to Direct / OS print, which cannot print silently — job queued for retry. Select a Bluetooth or LAN printer for the POS Receipt Printer in Hardware settings; no dialog opened`,
        };
      }
      if (routed.transport === 'LAN') {
        if (!routed.ip?.trim()) {
          return {
            transport: 'NETWORK_IP',
            ok: false,
            statusMessage: `"${routed.name}" has no LAN IP saved — job queued for retry. Add the printer IP in Hardware settings; no dialog opened`,
          };
        }
        overrideHost = routed.ip.trim();
      }
      if (routed.transport === 'USB') {
        // Selected USB receipt printer is authoritative: never fall back
        // to a paired Bluetooth printer for POS bills.
        if (!this.usbPrinter) await this.reconnectUsbPrinter();
        if (!this.usbPrinter) {
          return { transport: 'USB', ok: false, statusMessage: `${routed.name} (USB) is not connected on this terminal — job queued for retry. Connect USB printer in Hardware settings; Bluetooth fallback is off for POS bills` };
        }
        try {
          await this.usbPrinter.transferOut(this.usbOutEndpoint, bytes);
          this.patch({ printerTransport: 'USB', usbPrinterConnected: true });
          return { transport: 'USB', ok: true, statusMessage: `Printed directly on ${routed.name} via USB (${this.state.usbPrinterName || 'USB printer'})` };
        } catch {
          this.patch({ usbPrinterConnected: false });
          return { transport: 'USB', ok: false, statusMessage: `${routed.name} (USB) failed — job queued for retry; Bluetooth fallback is off for POS bills` };
        }
      }
      if (routed.transport === 'SERIAL') {
        return { transport: 'SERIAL', ok: false, statusMessage: `${routed.name} (Serial) is selected — job queued until serial printer is connected; Bluetooth fallback is off` };
      }
      if (routed.transport === 'BLUETOOTH') {
        try {
          await this.writeBleEscPos(bytes, routed.bluetoothPrinterName || undefined);
          return {
            transport: 'BLUETOOTH',
            ok: true,
            statusMessage: `Printed directly on ${routed.name} (${this.state.bluetoothPrinterName || 'BLE printer'})`,
          };
        } catch (err) {
          if (opts?.interactivePairing && (await this.ensureBluetoothPrinterInteractive())) {
            try {
              await this.writeBleEscPos(bytes);
              return {
                transport: 'BLUETOOTH',
                ok: true,
                statusMessage: `Printed directly on ${routed.name} (${this.state.bluetoothPrinterName || 'BLE printer'})`,
              };
            } catch {
              // fall through to queued failure below
            }
          }
          return {
            transport: 'BLUETOOTH',
            ok: false,
            statusMessage: `${routed.name} not reachable (${err instanceof Error ? err.message : 'not connected'}) — job queued for retry, no dialog opened`,
          };
        }
      }
    }
    // Direct-to-paired-Bluetooth first: a paired BT printer must receive
    // receipts/test slips/KOTs itself, not the OS Save-as-PDF dialog.
    // Explicit LAN override (kitchen IP) still wins for that kitchen.
    const bluetoothPaired =
      this.state.printerTransport !== 'USB' &&
      (this.state.printerTransport === 'BLUETOOTH' ||
      (this.state.printerTransport === 'OS_PRINT' &&
        this.state.kotPrinterTransport === 'BLUETOOTH' &&
        Boolean(this.state.bluetoothPrinterName)));
    if (!overrideHost && (bluetoothPaired || opts?.interactivePairing)) {
      try {
        await this.writeBleEscPos(bytes);
        return {
          transport: 'BLUETOOTH',
          ok: true,
          statusMessage: `Printed directly on Bluetooth printer (${this.state.bluetoothPrinterName || 'BLE printer'})`,
        };
      } catch (err) {
        // Manual Print tap and silent reconnect failed: one-time pairing
        // picker (this site has no remembered device), then print direct.
        if (opts?.interactivePairing && (await this.ensureBluetoothPrinterInteractive())) {
          try {
            await this.writeBleEscPos(bytes);
            return {
              transport: 'BLUETOOTH',
              ok: true,
              statusMessage: `Printed directly on Bluetooth printer (${this.state.bluetoothPrinterName || 'BLE printer'})`,
            };
          } catch {
            // fall through to recorded failure below
          }
        }
        return {
          transport: 'BLUETOOTH',
          ok: false,
          statusMessage: `Bluetooth printer not reachable (${err instanceof Error ? err.message : 'not connected'}) — print recorded for retry, no dialog opened`,
        };
      }
    }
    if (this.state.printerTransport === 'USB' && this.usbPrinter) {
      try {
        await this.usbPrinter.transferOut(this.usbOutEndpoint, bytes);
        return { transport: 'USB', ok: true, statusMessage: 'Sent raw ESC/POS over WebUSB' };
      } catch {
        return { transport: 'USB', ok: false, statusMessage: 'USB printer failed — print recorded for retry, no dialog opened' };
      }
    }
    if (this.state.printerTransport === 'SERIAL' && this.serialPrinter?.writable) {
      try {
        const writer = this.serialPrinter.writable.getWriter();
        await writer.write(bytes);
        writer.releaseLock();
        return { transport: 'SERIAL', ok: true, statusMessage: 'Sent raw ESC/POS over Web Serial' };
      } catch {
        return { transport: 'SERIAL', ok: false, statusMessage: 'Serial printer failed — print recorded for retry, no dialog opened' };
      }
    }
    const lanHost = overrideHost?.trim() || (this.state.printerTransport === 'NETWORK_IP' ? this.state.networkPrinterIp.trim() : '');
    if (lanHost) {
      try {
        const res = await fetch('/api/v1/hardware/network-print', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            host: lanHost,
            port: routed?.transport === 'LAN' && routed.port ? routed.port : this.state.networkPrinterPort || 9100,
            bytesBase64: uint8ToBase64(bytes),
            label,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; message?: string };
        if (res.ok && data.ok) {
          return {
            transport: 'NETWORK_IP',
            ok: true,
            statusMessage: `Printed to ${routed ? `${routed.name} ` : ''}LAN ${lanHost}:${routed?.transport === 'LAN' && routed.port ? routed.port : this.state.networkPrinterPort}`,
          };
        }
        return {
          transport: 'NETWORK_IP',
          ok: false,
          statusMessage: data.message || `LAN printer ${lanHost} unreachable — print recorded for retry, no dialog opened`,
        };
      } catch {
        return {
          transport: 'NETWORK_IP',
          ok: false,
          statusMessage: `LAN printer ${lanHost} unreachable — print recorded for retry, no dialog opened`,
        };
      }
    }
    return { transport: 'OS_PRINT', ok: false, statusMessage: 'No direct printer paired on this terminal — pair the Bluetooth printer in Hardware settings; print recorded, no dialog opened' };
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
    recording?: { printStatus?: EscPosJob['printStatus']; orderNumber?: string; attempts?: number }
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
          ${order.discountPaisa > 0 ? `<div class="row"><span>Discount</span><span class="mono">-${escapeHtml(formatPKR(order.discountPaisa))}</span></div>` : ''}
          ${(order.serviceChargePaisa || 0) > 0 ? `<div class="row"><span>Service Charge</span><span class="mono">${escapeHtml(formatPKR(order.serviceChargePaisa || 0))}</span></div>` : ''}
          ${order.deliveryFeePaisa > 0 ? `<div class="row"><span>Delivery Fee</span><span class="mono">${escapeHtml(formatPKR(order.deliveryFeePaisa))}</span></div>` : ''}
          ${order.tipPaisa > 0 ? `<div class="row"><span>Tip</span><span class="mono">${escapeHtml(formatPKR(order.tipPaisa))}</span></div>` : ''}
          ${isTaxFree ? '' : `<div class="row"><span>Tax (${escapeHtml(order.taxRateLabel)})</span><span class="mono">${escapeHtml(formatPKR(order.taxPaisa))}</span></div>`}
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
      { printStatus: tx.ok ? 'PRINTED' : 'FAILED', orderNumber: order.orderNumber }
    );
  }

  public async printGuestPreBill(params: {
    branchName: string;
    tableName: string;
    guestsCount?: number;
    items: OrderItem[];
    subtotalPaisa: number;
    discountPaisa: number;
    serviceChargePaisa: number;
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
    const tx = await this.transmitRawEscPos(bytes, `Pre-Bill ${params.tableName}`);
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
          ${params.discountPaisa > 0 ? `<div class="row"><span>Discount</span><span class="mono">-${escapeHtml(formatPKR(params.discountPaisa))}</span></div>` : ''}
          ${params.serviceChargePaisa > 0 ? `<div class="row"><span>Service Charge</span><span class="mono">${escapeHtml(formatPKR(params.serviceChargePaisa))}</span></div>` : ''}
          <div class="row"><span>Cash Tax</span><span class="mono">${escapeHtml(formatPKR(params.cashTaxPaisa))}</span></div>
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
      true
    );
  }

  public async printKitchenKot(
    ticket: {
      orderNumber: string;
      channel: string;
      tableName?: string;
      waiterOrCashier: string;
      items: OrderItem[];
      orderNote?: string;
    },
    branchName: string,
    opts?: { forceOsDialog?: boolean; isRetry?: boolean; kitchen?: KitchenProfile; noOsFallback?: boolean; interactivePairing?: boolean }
  ): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const { bytes, textPreview } = buildEscPosKot(ticket, branchName, width);
    const transport = opts?.kitchen?.kotTransport || this.state.kotPrinterTransport;
    let tx: { transport: PrinterTransport; ok: boolean; statusMessage: string } | null = null;

    if (transport === 'BLUETOOTH' || transport === 'OS_PRINT') {
      try {
        await this.writeBleEscPos(bytes, opts?.kitchen?.bluetoothPrinterName || undefined);
        tx = {
          transport: 'BLUETOOTH',
          ok: true,
          statusMessage: `KOT printed on Bluetooth kitchen printer (${this.state.bluetoothPrinterName || 'BLE printer'})`,
        };
      } catch (err) {
        let printed = false;
        if (opts?.interactivePairing && (await this.ensureBluetoothPrinterInteractive())) {
          try {
            await this.writeBleEscPos(bytes, opts?.kitchen?.bluetoothPrinterName || undefined);
            printed = true;
          } catch {
            printed = false;
          }
        }
        tx = printed
          ? {
              transport: 'BLUETOOTH',
              ok: true,
              statusMessage: `KOT printed on Bluetooth kitchen printer (${this.state.bluetoothPrinterName || 'BLE printer'})`,
            }
          : {
              transport: 'BLUETOOTH',
              ok: false,
              statusMessage: `Bluetooth KOT failed (${err instanceof Error ? err.message : 'not connected'}) — KOT queued for retry, no dialog opened`,
            };
      }
    } else if (transport === 'LAN') {
      tx = await this.transmitRawEscPos(bytes, `KOT ${ticket.orderNumber}`, opts?.kitchen?.kotPrinterIp || this.state.kotPrinterIp);
    }

    const needsOsDialog = false; // silent print only — failed KOT queues for retry below
    if (!tx) tx = { transport: 'OS_PRINT', ok: false, statusMessage: 'No direct printer route for this kitchen' };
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
              <div class="row bold" style="font-size:13px;">
                <span>${it.qty}x ${escapeHtml(it.name)}</span>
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

    const finalTx = tx as { transport: PrinterTransport; ok: boolean; statusMessage: string };
    // Production recording: a KOT that did not print is queued for retry, never lost.
    if (!finalTx.ok) {
      const now = new Date().toISOString();
      const existing = this.state.failedKotQueue.find((q) => q.orderNumber === ticket.orderNumber);
      const record: FailedKotRecord = existing
        ? { ...existing, attempts: existing.attempts + 1, lastAttemptAt: now, lastError: finalTx.statusMessage }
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
      const items = ticket.items.filter((it) => kitchen.stations.includes(it.station));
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
          profiles.length > 1 ? `${branchName} · ${kitchen.name}` : branchName,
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
      const job = await this.printKitchenKot(
        {
          orderNumber: rec.orderNumber,
          channel: rec.channel,
          tableName: rec.tableName,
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
    const tx = await this.transmitRawEscPos(bytes, `Sticker ${ticket.orderNumber}`);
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
    return this.recordJob('STICKER', `Bag Sticker ${ticket.orderNumber}`, width, tx.transport, textPreview, bytes, tx.statusMessage, false);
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
      padRow('Gross Sales', formatPKR(params.grossSalesPaisa), cols),
      padRow('Discounts', `-${formatPKR(params.discountsPaisa)}`, cols),
      padRow('Fiscal Tax', formatPKR(params.taxPaisa), cols),
      padRow('Net Sales', formatPKR(params.netSalesPaisa), cols),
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
      ...(params.denominations ? Object.entries(params.denominations).sort((a,b)=>Number(b[0])-Number(a[0])).map(([v,c])=>padRow(`Rs ${Number(v).toLocaleString()} x ${c}`, formatPKR(Number(v)*c*100), cols)) : []),
      ...(params.countedCashPaisa !== null ? [padRow('Counted Cash', formatPKR(params.countedCashPaisa || 0), cols)] : []),
      ...(params.variancePaisa !== null ? [padRow('Variance', formatPKR(params.variancePaisa || 0), cols)] : []),
      rule,
    ].join('\n');

    const bytes = concatBytes([
      new Uint8Array([ESC, 0x40]),
      encoder.encode(`${textPreview}\n\n\n`),
      new Uint8Array([GS, 0x56, 0x42, 0x00]),
    ]);

    let tx: { transport: PrinterTransport; ok: boolean; statusMessage: string } = {
      transport: 'OS_PRINT',
      ok: true,
      statusMessage: 'Dispatched to OS Print Spooler',
    };
    if (params.layout === 'THERMAL' && this.state.printerTransport !== 'OS_PRINT') {
      tx = await this.transmitRawEscPos(bytes, `Z-Report #${params.shiftNumber}`);
    }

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

    return this.recordJob('Z_REPORT', `Z-Report Shift #${params.shiftNumber}`, width, tx.transport, textPreview, bytes, tx.statusMessage, false);
  }

  public async printTestSlip(branchName: string, openOsDialog = false): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const { bytes, textPreview } = buildEscPosTestSlip(branchName, width);
    const tx = await this.transmitRawEscPos(bytes, 'ESC/POS Hardware Self-Test');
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
    return this.recordJob('TEST_PAGE', `ESC/POS Self-Test (${width})`, width, tx.transport, textPreview, bytes, tx.statusMessage, true);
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
      printer: opts?.printer,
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
      { printStatus: tx.ok ? 'PRINTED' : 'QUEUED_RETRY', orderNumber: params.transferNo }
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
      printer: opts?.printer,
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
      { printStatus: tx.ok ? 'PRINTED' : 'QUEUED_RETRY', orderNumber: params.dishName }
    );
  }

  public async kickCashDrawer(params: { reason?: string; orderNumber?: string } = {}): Promise<{
    transport: PrinterTransport;
    job: EscPosJob;
  }> {
    const tx = await this.transmitRawEscPos(DRAWER_KICK_BYTES, params.orderNumber ? `Drawer ${params.orderNumber}` : 'Manual Drawer Kick');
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
