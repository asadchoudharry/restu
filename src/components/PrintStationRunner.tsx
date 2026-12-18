import React, { useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import type { KotPrintJob, SystemContextPayload } from '../types/rektrs.ts';
import { hardwareHub, resolveKitchens, useHardwareHub } from '../lib/hardware-hub.ts';

/**
 * Cashier Print Station runner: mounted on the cashier terminal only
 * (Hardware settings toggle). Polls the server KOT queue, claims one job
 * at a time, auto-prints it on that kitchen's paired printer and ACKs.
 * Waiter mobiles never touch printers. Failed prints requeue server-side.
 */
export const PrintStationRunner: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const hw = useHardwareHub();
  const [status, setStatus] = useState<'idle' | 'printing' | 'error'>('idle');
  const [lastMsg, setLastMsg] = useState('');
  const busyRef = useRef(false);
  const nextTickAtRef = useRef(0);
  const lastReconnectKickRef = useRef(0);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const hwRef = useRef(hw);
  hwRef.current = hw;

  const active = Boolean(ctx.enterpriseProfile?.printStationEnabled) && hw.printStationTerminal;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const stationId = `cashier-${ctxRef.current.user?.id || 'terminal'}`;

    const tick = async () => {
      if (cancelled || busyRef.current || Date.now() < nextTickAtRef.current) return;
      busyRef.current = true;
      try {
        // Only claim a job whose Bluetooth printer is actually connected on
        // THIS terminal — claiming while disconnected burned all 5 attempts
        // in a minute and the KOT died FAILED (order #1019, 2026-12-17).
        // Keep both printers alive from the station loop itself: a dropped
        // Bluetooth KOT printer or USB receipt printer reconnects here
        // instead of waiting for a page refresh (owner: mobile order print
        // nahi, printer disconnect).
        if (Date.now() - lastReconnectKickRef.current > 15_000) {
          lastReconnectKickRef.current = Date.now();
          if (hwRef.current.bluetoothPrinters.some((b) => !b.connected)) void hardwareHub.reconnectAllBluetoothPrinters();
          if (!hwRef.current.usbPrinterConnected) void hardwareHub.reconnectUsbPrinter();
        }
        const readyPrinterNames = hwRef.current.bluetoothPrinters
          .filter((b) => b.connected)
          .map((b) => b.name);
        // Printer fallback ON (default) ho to koi bhi connected printer
        // (USB/Bluetooth) ya saved LAN printer job le sakta hai: primary
        // band ho to bill Bluetooth par, KOT USB par print hoga.
        const fallbackOn = ctxRef.current.enterpriseProfile?.printRouting?.printerFallbackEnabled !== false;
        const lanReady = (ctxRef.current.enterpriseProfile?.printers || []).some(
          (x) => x.enabled && x.transport === 'LAN' && x.ip?.trim()
        );
        const fallbackReady =
          fallbackOn && (hwRef.current.usbPrinterConnected || readyPrinterNames.length > 0 || lanReady);
        const res = await fetch('/api/v1/hardware/print-station/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stationId, readyPrinterNames, supportsReceipt: true, usbReady: hwRef.current.usbPrinterConnected, fallbackReady }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          job: KotPrintJob | null;
          waitingPrinter?: string;
          waitingOrderNumber?: string;
          waitingUsb?: boolean;
        };
        if (!data.job || cancelled) {
          if (data.waitingUsb) {
            setStatus('error');
            setLastMsg(`${data.waitingOrderNumber || 'Receipt'} waiting — connect a printer (USB/Bluetooth) on this terminal`);
          } else if (data.waitingPrinter) {
            setStatus('error');
            setLastMsg(
              `${data.waitingOrderNumber || 'KOT'} waiting — connect printer ${data.waitingPrinter} on this terminal`
            );
          }
          return;
        }
        const job = data.job;
        setStatus('printing');
        const isReceipt = job.kind === 'RECEIPT' && Boolean(job.receiptOrder);
        setLastMsg(
          isReceipt
            ? `Printing receipt ${job.orderNumber}`
            : `Printing ${job.orderNumber} → ${job.kitchenName}`
        );
        const kitchens = resolveKitchens(ctxRef.current.enterpriseProfile?.kitchens);
        const kitchen = kitchens.find((k) => k.id === job.kitchenId);
        const printed = isReceipt
          ? await hardwareHub.printOrderReceipt(job.receiptOrder!, job.branchName, {
              businessName:
                ctxRef.current.businessProfile?.businessName ||
                ctxRef.current.enterpriseProfile?.legalName ||
                job.branchName,
              receiptFooter: ctxRef.current.businessProfile?.receiptFooter || '',
              logoUrl:
                ctxRef.current.businessProfile?.logoDataUrl ||
                ctxRef.current.enterpriseProfile?.logoUrl ||
                '',
            })
          : await hardwareHub.printKitchenKot(
              {
                orderNumber: job.orderNumber,
                channel: job.channel,
                tableName: job.tableName,
                tableLocation: job.tableLocation,
                waiterOrCashier: job.waiterOrCashier,
                items: job.items,
                orderNote: job.orderNote,
              },
              job.branchName,
              { kitchen, noOsFallback: true }
            );
        const ok = printed.printStatus === 'PRINTED';
        await fetch(`/api/v1/hardware/print-station/jobs/${job.id}/ack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ok,
            error: ok ? undefined : printed.statusMessage,
            stationId,
            printedOnPrinter: printed.printerName,
            statusMessage: printed.statusMessage,
            outcomeUnknown: Boolean(printed.outcomeUnknown),
          }),
        }).catch(() => undefined);
        setStatus(ok ? 'idle' : 'error');
        setLastMsg(
          ok
            ? `${job.orderNumber}: ${printed.statusMessage}`
            : `${job.orderNumber} (${job.kitchenName}) failed — ${printed.statusMessage}`
        );
        // Drain immediately on success; back off 15s on failure so a
        // disconnected printer cannot burn every retry attempt at once.
        if (!ok) nextTickAtRef.current = Date.now() + 15_000;
        busyRef.current = false;
        if (!cancelled && ok) void tick();
        return;
      } catch {
        // Server unreachable: jobs stay queued server-side, next poll retries.
      } finally {
        busyRef.current = false;
      }
    };

    void tick();
    const timer = setInterval(() => void tick(), 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active]);

  // No floating badge while idle/printing (owner: side par ready wala
  // black button nahi aana chahiye) — only surface a print failure.
  if (!active || status !== 'error') return null;
  return (
    <div
      className="fixed bottom-3 right-3 z-50 flex max-w-[calc(100vw-1.5rem)] items-center gap-2 px-3 py-2 rounded-full text-[11px] font-bold shadow-lg bg-amber-500 text-slate-950"
      title="Cashier Print Station: KOT jobs auto-print here"
    >
      <Printer className="w-3.5 h-3.5 shrink-0" />
      <span className="truncate">Print Station{lastMsg ? ` · ${lastMsg}` : ''}</span>
    </div>
  );
};
