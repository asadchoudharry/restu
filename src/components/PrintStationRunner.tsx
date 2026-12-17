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
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const active = Boolean(ctx.enterpriseProfile?.printStationEnabled) && hw.printStationTerminal;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const stationId = `cashier-${ctxRef.current.user?.id || 'terminal'}`;

    const tick = async () => {
      if (cancelled || busyRef.current) return;
      busyRef.current = true;
      try {
        const res = await fetch('/api/v1/hardware/print-station/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stationId }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { job: KotPrintJob | null };
        if (!data.job || cancelled) return;
        const job = data.job;
        setStatus('printing');
        setLastMsg(`Printing ${job.orderNumber} → ${job.kitchenName}`);
        const kitchens = resolveKitchens(ctxRef.current.enterpriseProfile?.kitchens);
        const kitchen = kitchens.find((k) => k.id === job.kitchenId);
        const printed = await hardwareHub.printKitchenKot(
          {
            orderNumber: job.orderNumber,
            channel: job.channel,
            tableName: job.tableName,
            waiterOrCashier: job.waiterOrCashier,
            items: job.items,
            orderNote: job.orderNote,
          },
          kitchens.filter((k) => k.enabled).length > 1
            ? `${job.branchName} · ${job.kitchenName}`
            : job.branchName,
          { kitchen, noOsFallback: true }
        );
        const ok = printed.printStatus === 'PRINTED';
        await fetch(`/api/v1/hardware/print-station/jobs/${job.id}/ack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ok, error: ok ? undefined : printed.statusMessage, stationId }),
        }).catch(() => undefined);
        setStatus(ok ? 'idle' : 'error');
        setLastMsg(
          ok
            ? `Printed ${job.orderNumber} on ${job.kitchenName} printer`
            : `${job.orderNumber} (${job.kitchenName}) failed — queued for retry`
        );
        // Drain the queue immediately instead of waiting for the next poll.
        busyRef.current = false;
        if (!cancelled) void tick();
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
