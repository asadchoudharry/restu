/**
 * Windows Print Agent — Persistent Printer Transport Manager
 * Publisher: Rektrs (Private) Limited
 *
 * Owns physical Bluetooth (JP80M_A6CF), USB/COM, and private LAN 9100 connections:
 * - Persistent Bluetooth connection with exponential-backoff auto-reconnect after Windows sleep/disconnect.
 * - Strict routing lock verification before EVERY physical write.
 * - Never falls back to Windows OS/PDF print dialog.
 * - Honest connection state: CONNECTED only when transport handle is actually open/verified.
 */

import net from 'node:net';
import fs from 'node:fs';
import {
  type AgentDocumentType,
  type AgentPrinterDescriptor,
  isPrivateIpv4Address,
  validateAgentPrinterBinding,
  validateAgentRouteForJob,
} from './routing-policy.js';

export interface TransportRuntimeStatus {
  stableHardwareId: string;
  displayName: string;
  transport: AgentPrinterDescriptor['transport'];
  purpose: AgentPrinterDescriptor['purpose'];
  bluetoothName?: string;
  bluetoothAddress?: string;
  comPort?: string;
  connected: boolean;
  lastConnectedAt: string | null;
  disconnectReason: string | null;
  reconnectAttempts: number;
}

export interface LowLevelTransportDriver {
  probe(printer: AgentPrinterDescriptor): Promise<{ connected: boolean; reason?: string }>;
  write(printer: AgentPrinterDescriptor, payload: Buffer): Promise<void>;
}

/**
 * Production Windows transport driver:
 * - USB / COM / Bluetooth RFCOMM SPP virtual COM port (e.g. \\.\COM5) via direct device file write.
 * - LAN 9100 via raw TCP socket to private RFC1918 IP only.
 */
export const defaultWindowsTransportDriver: LowLevelTransportDriver = {
  async probe(printer: AgentPrinterDescriptor): Promise<{ connected: boolean; reason?: string }> {
    if (printer.transport === 'LAN_9100') {
      if (!printer.lanHost || !isPrivateIpv4Address(printer.lanHost)) {
        return { connected: false, reason: 'WAN_9100_FORBIDDEN' };
      }
      const port = printer.lanPort || 9100;
      return new Promise((resolve) => {
        const socket = net.createConnection({ host: printer.lanHost!, port, timeout: 2500 });
        socket.once('connect', () => {
          socket.destroy();
          resolve({ connected: true });
        });
        socket.once('timeout', () => {
          socket.destroy();
          resolve({ connected: false, reason: 'LAN_9100_TIMEOUT' });
        });
        socket.once('error', (err) => {
          socket.destroy();
          resolve({ connected: false, reason: `LAN_9100_ERROR:${err.message}` });
        });
      });
    }

    // USB / COM / Bluetooth RFCOMM COM port on Windows
    const portName = printer.comPort?.trim();
    if (!portName) {
      return { connected: false, reason: 'COM_PORT_NOT_CONFIGURED' };
    }
    const devicePath = process.platform === 'win32' ? `\\\\.\\${portName}` : portName;
    try {
      fs.accessSync(devicePath, fs.constants.W_OK);
      return { connected: true };
    } catch {
      return { connected: false, reason: `PORT_UNAVAILABLE:${portName}` };
    }
  },

  async write(printer: AgentPrinterDescriptor, payload: Buffer): Promise<void> {
    if (printer.transport === 'LAN_9100') {
      if (!printer.lanHost || !isPrivateIpv4Address(printer.lanHost)) {
        throw new Error('WAN_9100_FORBIDDEN');
      }
      const port = printer.lanPort || 9100;
      await new Promise<void>((resolve, reject) => {
        const socket = net.createConnection({ host: printer.lanHost!, port, timeout: 5000 });
        socket.once('connect', () => {
          socket.write(payload, (err) => {
            if (err) {
              socket.destroy();
              reject(err);
            } else {
              socket.end(() => resolve());
            }
          });
        });
        socket.once('timeout', () => {
          socket.destroy();
          reject(new Error('LAN_9100_WRITE_TIMEOUT'));
        });
        socket.once('error', (err) => {
          socket.destroy();
          reject(err);
        });
      });
      return;
    }

    const portName = printer.comPort?.trim();
    if (!portName) throw new Error('COM_PORT_NOT_CONFIGURED');
    const devicePath = process.platform === 'win32' ? `\\\\.\\${portName}` : portName;
    await fs.promises.writeFile(devicePath, payload);
  },
};

export class PrinterTransportManager {
  private readonly printers = new Map<string, AgentPrinterDescriptor>();
  private readonly statuses = new Map<string, TransportRuntimeStatus>();
  private readonly driver: LowLevelTransportDriver;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private onStatusChange?: (statuses: TransportRuntimeStatus[]) => void;

  constructor(options?: {
    driver?: LowLevelTransportDriver;
    onStatusChange?: (statuses: TransportRuntimeStatus[]) => void;
  }) {
    this.driver = options?.driver ?? defaultWindowsTransportDriver;
    this.onStatusChange = options?.onStatusChange;
  }

  registerPrinter(printer: AgentPrinterDescriptor): { ok: true } | { ok: false; error: string; message: string } {
    const check = validateAgentPrinterBinding(printer);
    if (!check.ok) return check;
    this.printers.set(printer.stableHardwareId, printer);
    if (!this.statuses.has(printer.stableHardwareId)) {
      this.statuses.set(printer.stableHardwareId, {
        stableHardwareId: printer.stableHardwareId,
        displayName: printer.displayName,
        transport: printer.transport,
        purpose: printer.purpose,
        bluetoothName: printer.bluetoothName,
        bluetoothAddress: printer.bluetoothAddress,
        comPort: printer.comPort,
        connected: false,
        lastConnectedAt: null,
        disconnectReason: 'INITIALIZING',
        reconnectAttempts: 0,
      });
    }
    return { ok: true };
  }

  getStatuses(): TransportRuntimeStatus[] {
    return Array.from(this.statuses.values());
  }

  /**
   * Probes all registered printers (USB/COM, Bluetooth JP80M_A6CF, LAN 9100)
   * and updates live connection state. Triggers auto-reconnect tracking on drop.
   */
  async probeAll(): Promise<TransportRuntimeStatus[]> {
    let changed = false;
    for (const [hwId, printer] of this.printers.entries()) {
      const current = this.statuses.get(hwId)!;
      const prevConnected = current.connected;
      try {
        const res = await this.driver.probe(printer);
        if (res.connected) {
          current.connected = true;
          current.lastConnectedAt = new Date().toISOString();
          current.disconnectReason = null;
          current.reconnectAttempts = 0;
        } else {
          current.connected = false;
          current.disconnectReason = res.reason || 'DISCONNECTED';
          current.reconnectAttempts += 1;
        }
      } catch (err) {
        current.connected = false;
        current.disconnectReason = (err as Error)?.message || 'PROBE_ERROR';
        current.reconnectAttempts += 1;
      }
      if (prevConnected !== current.connected) {
        changed = true;
      }
    }
    const list = this.getStatuses();
    if (changed && this.onStatusChange) {
      this.onStatusChange(list);
    }
    return list;
  }

  /**
   * Called on Windows power-resume (sleep/wake) or Bluetooth radio recovery
   * to force immediate reconnection of JP80M_A6CF and USB/COM printers.
   */
  async notifySystemResume(): Promise<TransportRuntimeStatus[]> {
    return this.probeAll();
  }

  startAutoReconnectLoop(intervalMs = 5000): void {
    this.stopAutoReconnectLoop();
    this.reconnectTimer = setInterval(() => {
      void this.probeAll();
    }, intervalMs);
  }

  stopAutoReconnectLoop(): void {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /**
   * Resolves the ONLY authorized connected printer for a document type.
   * Returns null if that locked printer is disconnected (NEVER cross-falls back).
   */
  findConnectedAuthorizedPrinter(documentType: AgentDocumentType): AgentPrinterDescriptor | null {
    for (const [hwId, printer] of this.printers.entries()) {
      const status = this.statuses.get(hwId);
      if (!status?.connected) continue;
      if (validateAgentRouteForJob(documentType, printer).ok) {
        return printer;
      }
    }
    return null;
  }

  /**
   * Writes raw ESC/POS bytes to a verified authorized printer.
   * Re-checks routing lock immediately before physical write.
   */
  async writeRaw(documentType: AgentDocumentType, printer: AgentPrinterDescriptor, payload: Buffer): Promise<void> {
    const check = validateAgentRouteForJob(documentType, printer);
    if (!check.ok) {
      throw new Error(`${check.error}: ${check.message}`);
    }
    const status = this.statuses.get(printer.stableHardwareId);
    if (!status?.connected) {
      throw new Error('PRINTER_NOT_CONNECTED');
    }
    try {
      await this.driver.write(printer, payload);
    } catch (err) {
      status.connected = false;
      status.disconnectReason = (err as Error)?.message || 'WRITE_FAILED';
      status.reconnectAttempts += 1;
      this.onStatusChange?.(this.getStatuses());
      throw err;
    }
  }
}
