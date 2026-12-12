import { useEffect, useState } from 'react';
import type { Order } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { playDrawerKickSound } from '../utils/sound.ts';

export type PrinterTransport = 'SIMULATOR' | 'USB' | 'SERIAL';
export type ScaleTransport = 'SIMULATOR' | 'SERIAL';

export interface EscPosJob {
  id: string;
  kind: 'RECEIPT' | 'KOT' | 'Z_REPORT' | 'DRAWER_KICK' | 'TEST_PAGE';
  title: string;
  width: '80mm' | '58mm';
  transport: PrinterTransport;
  textPreview: string;
  hexDump: string;
  byteLength: number;
  createdAt: string;
}

export interface HardwareHubState {
  printerTransport: PrinterTransport;
  printerDeviceName: string;
  printerPaperWidth: '80mm' | '58mm';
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

// Lightweight browser API typings for WebUSB & Web Serial (safe across non-Chromium TS lib targets)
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

const STORAGE_KEY = 'rektrs_hardware_hub_v1';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export const DRAWER_KICK_BYTES = new Uint8Array([ESC, 0x70, 0x00, 0x19, 0xfa]);

const encoder = new TextEncoder();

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
  lines.push(rule);

  for (const item of order.items) {
    lines.push(padRow(`${item.qty}x ${item.name}`, formatPKR(item.unitPricePaisa * item.qty), cols));
    if (item.modifiers.length > 0) {
      lines.push(`   + ${item.modifiers.map((m) => m.label).join(', ')}`.slice(0, cols));
    }
  }

  lines.push(rule);
  lines.push(padRow('Subtotal', formatPKR(order.subtotalPaisa), cols));
  if (order.discountPaisa > 0) {
    lines.push(padRow('Discount', `-${formatPKR(order.discountPaisa)}`, cols));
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
    new Uint8Array([ESC, 0x40]), // Initialize printer
    new Uint8Array([ESC, 0x61, 0x01, ESC, 0x45, 0x01]), // Center + Bold
    encoder.encode(`${brand}\n`),
    new Uint8Array([ESC, 0x45, 0x00, ESC, 0x61, 0x00]), // Bold off + Left
    encoder.encode(`${lines.slice(1).join('\n')}\n\n\n`),
    new Uint8Array([GS, 0x56, 0x42, 0x00]), // Partial paper cut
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

function loadPersistedSettings(): Partial<HardwareHubState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<HardwareHubState>;
  } catch {
    return {};
  }
}

class HardwareHubController {
  private state: HardwareHubState;
  private listeners = new Set<() => void>();
  private usbPrinter: UsbDeviceLike | null = null;
  private usbOutEndpoint = 1;
  private serialPrinter: SerialPortLike | null = null;
  private serialScale: SerialPortLike | null = null;
  private scaleReaderActive = false;

  constructor() {
    const saved = loadPersistedSettings();
    this.state = {
      printerTransport: 'SIMULATOR',
      printerDeviceName: 'Virtual 80mm ESC/POS Thermal Tape',
      printerPaperWidth: saved.printerPaperWidth === '58mm' ? '58mm' : '80mm',
      drawerAutoKickOnCash: saved.drawerAutoKickOnCash !== false,
      drawerKickCount: typeof saved.drawerKickCount === 'number' ? saved.drawerKickCount : 0,
      lastDrawerKickAt: saved.lastDrawerKickAt || null,
      scaleTransport: 'SIMULATOR',
      scaleDeviceName: 'Virtual RS-232 Portion Scale',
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
            printerPaperWidth: this.state.printerPaperWidth,
            drawerAutoKickOnCash: this.state.drawerAutoKickOnCash,
            drawerKickCount: this.state.drawerKickCount,
            lastDrawerKickAt: this.state.lastDrawerKickAt,
          })
        );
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

  public setLastPreviewJob(job: EscPosJob | null) {
    this.patch({ lastPreviewJob: job });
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
        message: 'WebUSB is unavailable in this browser. Virtual 80mm Simulator stays active.',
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
      return { ok: false, message: `${msg} (Simulator fallback remains ready)` };
    }
  }

  public async connectSerialPrinter(): Promise<{ ok: boolean; message: string }> {
    const nav = navigator as unknown as { serial?: { requestPort(): Promise<SerialPortLike> } };
    if (!nav.serial) {
      return {
        ok: false,
        message: 'Web Serial is unavailable in this browser. Virtual 80mm Simulator stays active.',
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
      return { ok: false, message: `${msg} (Simulator fallback remains ready)` };
    }
  }

  public switchPrinterToSimulator() {
    this.usbPrinter = null;
    this.serialPrinter = null;
    this.patch({
      printerTransport: 'SIMULATOR',
      printerDeviceName: `Virtual ${this.state.printerPaperWidth} ESC/POS Thermal Tape`,
    });
  }

  private async transmitBytes(bytes: Uint8Array): Promise<PrinterTransport> {
    if (this.state.printerTransport === 'USB' && this.usbPrinter) {
      try {
        await this.usbPrinter.transferOut(this.usbOutEndpoint, bytes);
        return 'USB';
      } catch {
        // Fallback gracefully to simulator if USB cable was unplugged
        this.switchPrinterToSimulator();
      }
    }
    if (this.state.printerTransport === 'SERIAL' && this.serialPrinter?.writable) {
      try {
        const writer = this.serialPrinter.writable.getWriter();
        await writer.write(bytes);
        writer.releaseLock();
        return 'SERIAL';
      } catch {
        this.switchPrinterToSimulator();
      }
    }
    return 'SIMULATOR';
  }

  private recordJob(
    kind: EscPosJob['kind'],
    title: string,
    width: '80mm' | '58mm',
    transport: PrinterTransport,
    textPreview: string,
    bytes: Uint8Array,
    openPreview = false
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
      createdAt: new Date().toISOString(),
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
    opts?: { width?: '80mm' | '58mm'; kickDrawer?: boolean; openSimulatorPreview?: boolean }
  ): Promise<EscPosJob> {
    const width = opts?.width || this.state.printerPaperWidth;
    const { bytes, textPreview } = buildEscPosReceipt(order, branchName, width, Boolean(opts?.kickDrawer));
    const transport = await this.transmitBytes(bytes);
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
      transport,
      textPreview,
      bytes,
      opts?.openSimulatorPreview ?? transport === 'SIMULATOR'
    );
  }

  public async printTestSlip(branchName: string): Promise<EscPosJob> {
    const width = this.state.printerPaperWidth;
    const { bytes, textPreview } = buildEscPosTestSlip(branchName, width);
    const transport = await this.transmitBytes(bytes);
    return this.recordJob('TEST_PAGE', `ESC/POS Self-Test (${width})`, width, transport, textPreview, bytes, true);
  }

  public async kickCashDrawer(params: { reason?: string; orderNumber?: string } = {}): Promise<{
    transport: PrinterTransport;
    job: EscPosJob;
  }> {
    const transport = await this.transmitBytes(DRAWER_KICK_BYTES);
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
      `Channel : ${transport}`,
      `Reason  : ${params.reason || (params.orderNumber ? `Cash Sale ${params.orderNumber}` : 'Manual Drawer Kick')}`,
      `Time    : ${new Date(now).toLocaleTimeString()}`,
    ].join('\n');
    const job = this.recordJob(
      'DRAWER_KICK',
      params.orderNumber ? `Drawer Kick · ${params.orderNumber}` : 'Manual Drawer Kick',
      this.state.printerPaperWidth,
      transport,
      textPreview,
      DRAWER_KICK_BYTES,
      false
    );

    // Record server-side audit & broadcast SSE event (non-blocking)
    try {
      await fetch('/api/v1/hardware/drawer-kick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: params.reason || 'Hardware Hub Drawer Kick',
          mode: transport,
          orderNumber: params.orderNumber,
        }),
      });
    } catch {
      // Offline mode keeps local kick operational
    }

    return { transport, job };
  }

  // Portion Scale (Web Serial + Virtual Simulator)
  public setSimulatedScaleGrams(grams: number) {
    this.patch({
      scaleTransport: 'SIMULATOR',
      scaleDeviceName: 'Virtual RS-232 Portion Scale',
      scaleRawGrams: Math.max(0, Math.round(grams)),
      scaleConnected: true,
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
        message: 'Web Serial is unavailable in this browser. Virtual Portion Scale remains active.',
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
      return { ok: false, message: `${msg} (Virtual Scale simulator active)` };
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
            // Parse standard CAS / Toledo / Ohaus frames e.g. "ST,GS,+00245.0g"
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
        scaleTransport: 'SIMULATOR',
        scaleDeviceName: 'Virtual RS-232 Portion Scale',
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

  public switchScaleToSimulator() {
    if (this.serialScale) {
      void this.serialScale.close().catch(() => {});
      this.serialScale = null;
    }
    this.patch({
      scaleTransport: 'SIMULATOR',
      scaleDeviceName: 'Virtual RS-232 Portion Scale',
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
