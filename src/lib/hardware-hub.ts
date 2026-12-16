import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { KdsTicket, KitchenProfile, Order, OrderItem, TenderLine } from '../types/rektrs.ts';

export const ALL_KITCHEN_STATIONS = ['Grill', 'Tandoor', 'Fryer', 'Drinks', 'Karahi'];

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
  return list.length > 0 ? list : defaultKitchens();
}
import { formatPKR, generateZatcaTlvBase64 } from '../utils/money.ts';
import { playDrawerKickSound } from '../utils/sound.ts';

export type PrinterTransport = 'OS_PRINT' | 'NETWORK_IP' | 'USB' | 'SERIAL' | 'BLUETOOTH';
export type KotPrinterTransport = 'BLUETOOTH' | 'LAN' | 'OS_PRINT';
export type ScaleTransport = 'SERIAL' | 'MANUAL';

export interface EscPosJob {
  id: string;
  kind: 'RECEIPT' | 'PRE_BILL' | 'KOT' | 'STICKER' | 'Z_REPORT' | 'DRAWER_KICK' | 'TEST_PAGE';
  title: string;
  width: '80mm' | '58mm' | 'A4';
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
  printerPaperWidth: '80mm' | '58mm';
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

const STORAGE_KEY = 'rektrs_hardware_hub_v2';
const FAILED_KOT_KEY = 'rektrs_failed_kot_queue_v1';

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
 * Prints an isolated HTML document via a hidden iframe and OS Print Spooler (`contentWindow.print()`).
 * Avoids `window.open` completely and formats thermal 80mm/58mm/A4 @page dimensions accurately.
 */
export async function printHtmlViaIframe(html: string): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  return new Promise<boolean>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.setAttribute('aria-hidden', 'true');

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      setTimeout(() => {
        try {
          iframe.remove();
        } catch {
          // ignore
        }
      }, 400);
    };

    document.body.appendChild(iframe);
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      cleanup();
      resolve(false);
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    const triggerPrint = async () => {
      try {
        const imgs = Array.from(doc.images || []);
        await Promise.all(
          imgs.map(
            (img) =>
              new Promise<void>((resImg) => {
                if (img.complete) {
                  resImg();
                  return;
                }
                img.onload = () => resImg();
                img.onerror = () => resImg();
                setTimeout(resImg, 600);
              })
          )
        );
        win.addEventListener('afterprint', cleanup, { once: true });
        win.focus();
        win.print();
        setTimeout(cleanup, 15000);
        resolve(true);
      } catch {
        cleanup();
        resolve(false);
      }
    };

    if (doc.readyState === 'complete') {
      void triggerPrint();
    } else {
      iframe.onload = () => void triggerPrint();
      setTimeout(() => void triggerPrint(), 350);
    }
  });
}

function wrapThermalDocument(opts: { width: '80mm' | '58mm' | 'A4'; title: string; bodyHtml: string }): string {
  const pageSize =
    opts.width === '58mm' ? '58mm auto' : opts.width === '80mm' ? '80mm auto' : 'A4 portrait';
  const containerWidth =
    opts.width === '58mm' ? '54mm' : opts.width === '80mm' ? '74mm' : '190mm';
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

export function buildEscPosReceipt(
  order: Order,
  branchName: string,
  width: '80mm' | '58mm' = '80mm',
  includeDrawerKick = false
): { bytes: Uint8Array; textPreview: string } {
  const cols = width === '58mm' ? 32 : 42;
  const rule = '-'.repeat(cols);
  const lines: string[] = [];

  const brand =
    order.virtualBrand && order.virtualBrand !== 'REKTRS_MAIN'
      ? order.virtualBrand.replace(/_/g, ' ')
      : 'REKTRS KITCHEN';

  lines.push(centerLine(brand, cols));
  lines.push(centerLine(branchName, cols));
  lines.push(centerLine(order.fiscalProvider || 'PRA e-IMS Fiscal POS', cols));
  lines.push(rule);
  lines.push(padRow(`Order: ${order.orderNumber}`, order.channel, cols));
  lines.push(
    padRow(
      new Date(order.paidAt || order.createdAt).toLocaleString(),
      order.tableName || 'Counter',
      cols
    )
  );
  if (order.customerName) {
    lines.push(padRow('Guest', order.customerName, cols));
  }
  lines.push(rule);

  for (const item of order.items) {
    lines.push(padRow(`${item.qty}x ${item.name}`, formatPKR(item.unitPricePaisa * item.qty), cols));
    if (item.modifiers.length > 0) {
      lines.push(`   + ${item.modifiers.map((m) => m.label).join(', ')}`.slice(0, cols));
    }
    if (item.note) {
      lines.push(`   * Note: ${item.note}`.slice(0, cols));
    }
  }

  lines.push(rule);
  lines.push(padRow('Subtotal', formatPKR(order.subtotalPaisa), cols));
  if (order.discountPaisa > 0) {
    lines.push(padRow('Discount', `-${formatPKR(order.discountPaisa)}`, cols));
  }
  if ((order.serviceChargePaisa || 0) > 0) {
    lines.push(padRow('Service Charge', formatPKR(order.serviceChargePaisa || 0), cols));
  }
  lines.push(padRow(order.taxRateLabel || 'Tax', formatPKR(order.taxPaisa), cols));
  if (order.deliveryFeePaisa > 0) {
    lines.push(padRow('Delivery Fee', formatPKR(order.deliveryFeePaisa), cols));
  }
  if (order.tipPaisa > 0) {
    lines.push(padRow('Tip', formatPKR(order.tipPaisa), cols));
  }
  lines.push(rule);
  lines.push(padRow('TOTAL DUE', formatPKR(order.totalPaisa), cols));
  for (const t of order.tenders) {
    lines.push(padRow(`Paid (${t.method})`, formatPKR(t.amountPaisa), cols));
  }
  if (order.changeDuePaisa > 0) {
    lines.push(padRow('Change Returned', formatPKR(order.changeDuePaisa), cols));
  }
  lines.push(rule);
  if (order.fiscalInvoiceNo) {
    lines.push(centerLine(`Fiscal Inv: ${order.fiscalInvoiceNo}`, cols));
  }
  lines.push(centerLine('Thank you for dining with us!', cols));

  const textPreview = lines.join('\n');

  const chunks: Uint8Array[] = [
    new Uint8Array([ESC, 0x40]),
    new Uint8Array([ESC, 0x61, 0x01, ESC, 0x45, 0x01]),
    encoder.encode(`${brand}\n`),
    new Uint8Array([ESC, 0x45, 0x00, ESC, 0x61, 0x00]),
    encoder.encode(`${lines.slice(1).join('\n')}\n\n\n`),
    new Uint8Array([GS, 0x56, 0x42, 0x00]),
  ];

  if (includeDrawerKick) {
    chunks.push(DRAWER_KICK_BYTES);
  }

  return { bytes: concatBytes(chunks), textPreview };
}

export function buildEscPosTestSlip(branchName: string, width: '80mm' | '58mm'): { bytes: Uint8Array; textPreview: string } {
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
  width: '80mm' | '58mm' = '80mm'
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
    lines.push(padRow(`${it.qty}x ${it.name}`, `[${it.station}]`, cols));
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

function loadPersistedSettings(): Partial<HardwareHubState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('rektrs_hardware_hub_v1');
    if (!raw) return {};
    return JSON.parse(raw) as Partial<HardwareHubState>;
  } catch {
    return {};
  }
}

function loadFailedKotQueue(): FailedKotRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(FAILED_KOT_KEY);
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
  private scaleReaderActive = false;

  constructor() {
    const saved = loadPersistedSettings();
    const initialTransport: PrinterTransport =
      saved.printerTransport === 'NETWORK_IP' ? 'NETWORK_IP' : 'OS_PRINT';
    this.state = {
      printerTransport: initialTransport,
      printerDeviceName:
        initialTransport === 'NETWORK_IP' && saved.networkPrinterIp
          ? `LAN Thermal (${saved.networkPrinterIp}:${saved.networkPrinterPort || 9100})`
          : 'OS System Printer Spooler (80mm / 58mm / PDF)',
      printerPaperWidth: saved.printerPaperWidth === '58mm' ? '58mm' : '80mm',
      networkPrinterIp: saved.networkPrinterIp || '192.168.1.87',
      networkPrinterPort: typeof saved.networkPrinterPort === 'number' ? saved.networkPrinterPort : 9100,
      kotPrinterIp: saved.kotPrinterIp || '',
      autoPrintReceipt: saved.autoPrintReceipt === true,
      autoPrintKot: saved.autoPrintKot === true || saved.kdsDisplayEnabled === false,
      kdsDisplayEnabled: saved.kdsDisplayEnabled !== false,
      kotPrinterTransport:
        saved.kotPrinterTransport === 'LAN' || saved.kotPrinterTransport === 'OS_PRINT'
          ? saved.kotPrinterTransport
          : 'BLUETOOTH',
      bluetoothPrinterName: saved.bluetoothPrinterName || '',
      bluetoothPrinterConnected: false,
      failedKotQueue: loadFailedKotQueue(),
      drawerAutoKickOnCash: saved.drawerAutoKickOnCash !== false,
      drawerKickCount: typeof saved.drawerKickCount === 'number' ? saved.drawerKickCount : 0,
      lastDrawerKickAt: saved.lastDrawerKickAt || null,
      scaleTransport: 'MANUAL',
      scaleDeviceName: 'Manual Calibrated Scale / RS-232 Ready',
      scaleRawGrams: 248,
      scaleTareOffsetGrams: 0,
      scaleConnected: true,
      jobs: [],
      lastPreviewJob: null,
    };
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
          STORAGE_KEY,
          JSON.stringify({
            printerTransport:
              this.state.printerTransport === 'USB' || this.state.printerTransport === 'SERIAL'
                ? 'OS_PRINT'
                : this.state.printerTransport,
            printerPaperWidth: this.state.printerPaperWidth,
            networkPrinterIp: this.state.networkPrinterIp,
            networkPrinterPort: this.state.networkPrinterPort,
            kotPrinterIp: this.state.kotPrinterIp,
            autoPrintReceipt: this.state.autoPrintReceipt,
            autoPrintKot: this.state.autoPrintKot,
            kdsDisplayEnabled: this.state.kdsDisplayEnabled,
            kotPrinterTransport: this.state.kotPrinterTransport,
            bluetoothPrinterName: this.state.bluetoothPrinterName,
            drawerAutoKickOnCash: this.state.drawerAutoKickOnCash,
            drawerKickCount: this.state.drawerKickCount,
            lastDrawerKickAt: this.state.lastDrawerKickAt,
          })
        );
      } catch {
        // ignore storage quota
      }
      try {
        localStorage.setItem(FAILED_KOT_KEY, JSON.stringify(this.state.failedKotQueue));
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

  public setPaperWidth(width: '80mm' | '58mm') {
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
    this.blePrinter = device;
    this.bleWriteChar = writeChar;
    device.addEventListener?.('gattserverdisconnected', () => {
      this.bleWriteChar = null;
      this.patch({ bluetoothPrinterConnected: false });
    });
    this.patch({
      bluetoothPrinterName: device.name || 'Bluetooth Kitchen Printer',
      bluetoothPrinterConnected: true,
      kotPrinterTransport: 'BLUETOOTH',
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

  /** Reconnect a previously paired BLE printer without a picker, when the browser allows it. */
  public async reconnectBluetoothPrinter(): Promise<boolean> {
    if (this.bleWriteChar && this.blePrinter?.gatt?.connected) return true;
    const nav = navigator as unknown as {
      bluetooth?: { getDevices?: () => Promise<BleDeviceLike[]> };
    };
    if (!nav.bluetooth?.getDevices) return false;
    try {
      const devices = await nav.bluetooth.getDevices();
      const match =
        devices.find((d) => d.name && d.name === this.state.bluetoothPrinterName) || devices[0];
      if (!match) return false;
      await this.attachBlePrinter(match);
      return true;
    } catch {
      return false;
    }
  }

  private async writeBleEscPos(bytes: Uint8Array, printerName?: string): Promise<void> {
    if (printerName && this.state.bluetoothPrinterName !== printerName) {
      this.bleWriteChar = null;
      this.patch({ bluetoothPrinterName: printerName, bluetoothPrinterConnected: false });
    }
    if (!this.bleWriteChar) {
      const ok = await this.reconnectBluetoothPrinter();
      if (!ok || !this.bleWriteChar) throw new Error('Bluetooth kitchen printer is not connected.');
    }
    const CHUNK = 180;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const chunk = bytes.slice(i, i + CHUNK);
      if (this.bleWriteChar.writeValueWithoutResponse) {
        await this.bleWriteChar.writeValueWithoutResponse(chunk);
      } else {
        await this.bleWriteChar.writeValue(chunk);
      }
      // Small pacing delay: BLE thermal printers drop bytes on back-to-back writes.
      await new Promise((r) => setTimeout(r, 12));
    }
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

  public async connectUsbPrinter(): Promise<{ ok: boolean; message: string }> {
    const nav = navigator as unknown as { usb?: { requestDevice(opts: { filters: unknown[] }): Promise<UsbDeviceLike> } };
    if (!nav.usb) {
      return {
        ok: false,
        message: 'WebUSB requires Chromium over HTTPS/localhost. OS Print Spooler & LAN IP remain active.',
      };
    }
    try {
      const device = await nav.usb.requestDevice({ filters: [] });
      if (!device.opened) await device.open();
      await device.selectConfiguration(1);
      const iface = device.configuration?.interfaces?.[0];
      const ifaceNum = iface?.interfaceNumber ?? 0;
      await device.claimInterface(ifaceNum);
      const outEp = iface?.alternates?.[0]?.endpoints?.find((ep) => ep.direction === 'out');
      this.usbOutEndpoint = outEp?.endpointNumber ?? 1;
      this.usbPrinter = device;
      this.serialPrinter = null;
      this.patch({
        printerTransport: 'USB',
        printerDeviceName: device.productName || 'USB ESC/POS Thermal Printer',
      });
      return { ok: true, message: `Connected USB printer: ${this.state.printerDeviceName}` };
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
    overrideHost?: string
  ): Promise<{ transport: PrinterTransport; ok: boolean; statusMessage: string }> {
    if (this.state.printerTransport === 'USB' && this.usbPrinter) {
      try {
        await this.usbPrinter.transferOut(this.usbOutEndpoint, bytes);
        return { transport: 'USB', ok: true, statusMessage: 'Sent raw ESC/POS over WebUSB' };
      } catch {
        this.switchPrinterToOsSpooler();
      }
    }
    if (this.state.printerTransport === 'SERIAL' && this.serialPrinter?.writable) {
      try {
        const writer = this.serialPrinter.writable.getWriter();
        await writer.write(bytes);
        writer.releaseLock();
        return { transport: 'SERIAL', ok: true, statusMessage: 'Sent raw ESC/POS over Web Serial' };
      } catch {
        this.switchPrinterToOsSpooler();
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
            port: this.state.networkPrinterPort || 9100,
            bytesBase64: uint8ToBase64(bytes),
            label,
          }),
        });
        const data = (await res.json()) as { ok?: boolean; message?: string };
        if (res.ok && data.ok) {
          return {
            transport: 'NETWORK_IP',
            ok: true,
            statusMessage: `Printed to LAN ${lanHost}:${this.state.networkPrinterPort}`,
          };
        }
        return {
          transport: 'OS_PRINT',
          ok: false,
          statusMessage: data.message || `LAN ${lanHost} unreachable — opened OS Print dialog`,
        };
      } catch {
        return {
          transport: 'OS_PRINT',
          ok: false,
          statusMessage: `LAN ${lanHost} unreachable — opened OS Print dialog`,
        };
      }
    }
    return { transport: 'OS_PRINT', ok: true, statusMessage: 'Dispatched to OS Print Spooler' };
  }

  private recordJob(
    kind: EscPosJob['kind'],
    title: string,
    width: '80mm' | '58mm' | 'A4',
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
      width?: '80mm' | '58mm';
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
    }
  ): Promise<EscPosJob> {
    const width = opts?.width || this.state.printerPaperWidth;
    const { bytes, textPreview } = buildEscPosReceipt(order, branchName, width, Boolean(opts?.kickDrawer));

    let tx = await this.transmitRawEscPos(bytes, `Receipt ${order.orderNumber}`);
    const shouldOpenOs =
      opts?.forceOsDialog ||
      (tx.transport === 'OS_PRINT' && (opts?.openOsPrint !== false));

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
            order.fiscalProvider || 'PRA e-IMS Fiscal POS',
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
      true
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
  }): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const cols = width === '58mm' ? 32 : 42;
    const rule = '-'.repeat(cols);
    const lines = [
      centerLine('GUEST CHECK (PRE-BILL)', cols),
      centerLine(params.branchName, cols),
      rule,
      padRow(`Table: ${params.tableName}`, params.guestsCount ? `Guests: ${params.guestsCount}` : 'Dine-In', cols),
      padRow('Time', new Date().toLocaleTimeString(), cols),
      rule,
      ...params.items.map((it) => padRow(`${it.qty}x ${it.name}`, formatPKR(it.unitPricePaisa * it.qty), cols)),
      rule,
      padRow('Subtotal', formatPKR(params.subtotalPaisa), cols),
      ...(params.discountPaisa > 0 ? [padRow('Discount', `-${formatPKR(params.discountPaisa)}`, cols)] : []),
      ...(params.serviceChargePaisa > 0 ? [padRow('Service Charge', formatPKR(params.serviceChargePaisa), cols)] : []),
      padRow('Cash Total (16%)', formatPKR(params.cashTotalPaisa), cols),
      ...(params.dualTaxActive ? [padRow('Card/Raast (8%)', formatPKR(params.digitalTotalPaisa), cols)] : []),
      rule,
      centerLine('NOT A TAX RECEIPT - PRE-BILL', cols),
    ];
    const textPreview = lines.join('\n');
    const bytes = concatBytes([
      new Uint8Array([ESC, 0x40]),
      encoder.encode(`${textPreview}\n\n\n`),
      new Uint8Array([GS, 0x56, 0x42, 0x00]),
    ]);

    const tx = await this.transmitRawEscPos(bytes, `Pre-Bill ${params.tableName}`);
    if (tx.transport === 'OS_PRINT') {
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
          ${params.customerName ? `<div class="sub">Guest: ${escapeHtml(params.customerName)}</div>` : ''}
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
                   <span>CARD / RAAST (8% TAX)</span>
                   <span class="mono">${escapeHtml(formatPKR(params.digitalTotalPaisa))}</span>
                 </div>`
              : ''
          }
          <div class="rule"></div>
          <div class="center sub">Please review check · Ask server for Card/Raast 8% tax rate</div>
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
    opts?: { forceOsDialog?: boolean; isRetry?: boolean; kitchen?: KitchenProfile }
  ): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const { bytes, textPreview } = buildEscPosKot(ticket, branchName, width);
    const transport = opts?.kitchen?.kotTransport || this.state.kotPrinterTransport;
    let tx: { transport: PrinterTransport; ok: boolean; statusMessage: string } | null = null;

    if (!opts?.forceOsDialog && transport === 'BLUETOOTH') {
      try {
        await this.writeBleEscPos(bytes, opts?.kitchen?.bluetoothPrinterName || undefined);
        tx = {
          transport: 'BLUETOOTH',
          ok: true,
          statusMessage: `KOT printed on Bluetooth kitchen printer (${this.state.bluetoothPrinterName || 'BLE printer'})`,
        };
      } catch (err) {
        tx = {
          transport: 'BLUETOOTH',
          ok: false,
          statusMessage: `Bluetooth KOT failed (${err instanceof Error ? err.message : 'not connected'}) — opened OS Print dialog`,
        };
      }
    } else if (!opts?.forceOsDialog && transport === 'LAN') {
      tx = await this.transmitRawEscPos(bytes, `KOT ${ticket.orderNumber}`, opts?.kitchen?.kotPrinterIp || this.state.kotPrinterIp);
    }

    const needsOsDialog = Boolean(opts?.forceOsDialog || !tx || !tx.ok || transport === 'OS_PRINT');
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
    kdsModuleActive: boolean
  ): Promise<EscPosJob[]> {
    const profiles = resolveKitchens(kitchens).filter((k) => k.enabled);
    const jobs: EscPosJob[] = [];
    const assigned = new Set<string>();
    for (const kitchen of profiles) {
      const items = ticket.items.filter((it) => kitchen.stations.includes(it.station));
      if (items.length === 0) continue;
      items.forEach((it) => assigned.add(it.lineId));
      const shouldPrint =
        kitchen.output === 'KOT' ||
        kitchen.output === 'BOTH' ||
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
    if (unassigned.length > 0 && this.shouldAutoPrintKot(kdsModuleActive)) {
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
    if (tx.transport === 'OS_PRINT') {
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
      padRow('Expected Drawer', formatPKR(params.expectedCashPaisa), cols),
      ...(params.countedCashPaisa !== null ? [padRow('Counted Cash', formatPKR(params.countedCashPaisa), cols)] : []),
      ...(params.variancePaisa !== null ? [padRow('Variance', formatPKR(params.variancePaisa), cols)] : []),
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

    if (params.layout === 'A4' || tx.transport === 'OS_PRINT') {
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
          ${params.countedCashPaisa !== null ? `<div class="row"><span>Counted Cash Sealed</span><span class="mono bold">${escapeHtml(formatPKR(params.countedCashPaisa))}</span></div>` : ''}
          ${params.variancePaisa !== null ? `<div class="row bold"><span>Variance</span><span class="mono">${escapeHtml(formatPKR(params.variancePaisa))}</span></div>` : ''}
        `,
      });
      await printHtmlViaIframe(html);
    }

    return this.recordJob('Z_REPORT', `Z-Report Shift #${params.shiftNumber}`, width, tx.transport, textPreview, bytes, tx.statusMessage, false);
  }

  public async printTestSlip(branchName: string, openOsDialog = true): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const { bytes, textPreview } = buildEscPosTestSlip(branchName, width);
    const tx = await this.transmitRawEscPos(bytes, 'ESC/POS Hardware Self-Test');
    if (openOsDialog && tx.transport === 'OS_PRINT') {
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
    this.patch({
      scaleTransport: 'MANUAL',
      scaleDeviceName: 'Manual Calibrated Weight Entry',
      scaleRawGrams: Math.max(0, Math.round(grams)),
      scaleConnected: true,
    });
  }

  // Backward-compatible alias
  public setSimulatedScaleGrams(grams: number) {
    this.setManualScaleGrams(grams);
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
        message: 'Web Serial is unavailable in this browser. Manual calibrated entry remains active.',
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
