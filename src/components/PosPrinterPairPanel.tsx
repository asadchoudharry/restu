import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bluetooth, CheckCircle2, Printer, RefreshCw, Usb, Wifi, X, XCircle } from 'lucide-react';
import type { PrinterProfile, SystemContextPayload } from '../types/rektrs.ts';
import { hardwareHub, resolvePrinters, useHardwareHub } from '../lib/hardware-hub.ts';

/**
 * Cashier printer pairing from the POS side menu (owner 2026-12-19):
 * the cashier must never need Admin to re-pair a printer. One tap on
 * "Pair / Connect" first tries a silent auto-reconnect; only when the
 * browser has no remembered permission does the device picker open.
 * A different printer selected here is saved for that slot through the
 * narrow till-role endpoint, so refresh/restart keeps it and
 * auto-reconnect takes over from then on.
 */
export const PosPrinterPairPanel: React.FC<{
  ctx: SystemContextPayload;
  open: boolean;
  onClose: () => void;
  onRefresh: (next: SystemContextPayload) => void;
}> = ({ ctx, open, onClose, onRefresh }) => {
  const hw = useHardwareHub();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 'checking' | 'connected' | 'enrolled-offline' | 'none'
  // Enrolled desktop station ho to browser Pair HAMESHA band hai,
  // heartbeat stale ho tab bhi (owner 2026-12-19 dobara Not Responding):
  // pehle sirf liveStatus CONNECTED par band hota tha, agent hang/stale
  // hote hi button on ho jata tha aur Edge mein SPP printer ka picker
  // browser ko Not Responding kar deta tha.
  const [agentState, setAgentState] = useState<'checking' | 'connected' | 'enrolled-offline' | 'none'>('checking');
  const agentConnected = agentState === 'connected';
  // P02 print ka ek malik: browser Pair hamesha band hai, enrolled ho
  // ya na ho. Print sirf desktop app karega; browser pairing Edge ko
  // Not Responding karta tha aur teen print raste banata tha.
  const browserPairBlocked = true;
  const autoTriedRef = useRef(false);

  const printers = useMemo(
    () =>
      resolvePrinters(ctx.enterpriseProfile?.printers, ctx.enterpriseProfile?.kitchens).filter(
        (p) => p.enabled && p.transport !== 'OS_PRINT'
      ),
    [ctx.enterpriseProfile?.printers, ctx.enterpriseProfile?.kitchens]
  );

  const isConnected = (p: PrinterProfile): boolean => {
    if (p.transport === 'BLUETOOTH') {
      return Boolean(p.bluetoothPrinterName && hw.bluetoothPrinters.find((b) => b.name === p.bluetoothPrinterName)?.connected);
    }
    if (p.transport === 'USB' || p.transport === 'SERIAL') return hw.usbPrinterConnected;
    return false; // LAN: live state is only known when a job is sent
  };

  // Opening the panel kicks a silent auto-reconnect for every saved
  // printer — most days the cashier will not need the picker at all.
  useEffect(() => {
    if (!open) {
      autoTriedRef.current = false;
      return;
    }
    if (autoTriedRef.current) return;
    autoTriedRef.current = true;
    // Pehle desktop app check, phir reconnect: pehle panel khulte hi
    // reconnectAll chal jata tha aur agent check baad mein aata tha —
    // desktop route par bhi browser BLE race shuru ho jati thi.
    let cancelled = false;
    const checkAgent = async () => {
      try {
        const res = await fetch('/api/v1/agents/stations', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) { if (!cancelled) setAgentState('none'); return 'none' as const; }
        const data = await res.json();
        const stations = (Array.isArray(data.stations) ? data.stations : []).filter(
          (st: { status?: string; revokedAt?: string | null }) => st.status === 'ENROLLED' && !st.revokedAt
        );
        const next = stations.some((st: { liveStatus?: string }) => st.liveStatus === 'CONNECTED')
          ? ('connected' as const)
          : stations.length > 0
            ? ('enrolled-offline' as const)
            : ('none' as const);
        if (!cancelled) setAgentState(next);
        return next;
      } catch {
        if (!cancelled) setAgentState('none');
        return 'none' as const;
      }
    };
    void (async () => {
      const state = await checkAgent();
      // P02: browser reconnect bhi nahi — print ka malik desktop app hai.
      void state;
    })();
    // Panel khula ho to har 10s dobara check: desktop app wapas chale
    // to Pair khud band, band ho to banner sach bataye.
    const timer = setInterval(() => { void checkAgent(); }, 10000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [open]);

  if (!open) return null;

  const refreshContext = async () => {
    try {
      const c = await fetch('/api/v1/session/context', { cache: 'no-store', credentials: 'include' });
      if (c.ok) onRefresh(await c.json());
    } catch {
      /* panel state already shows the connected printer */
    }
  };

  const savePairedName = async (printer: PrinterProfile, bluetoothPrinterName: string): Promise<boolean> => {
    try {
      const res = await fetch('/api/v1/hardware/printer-pair-save', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ printerId: printer.id, bluetoothPrinterName }),
      });
      if (res.ok) await refreshContext();
      return res.ok;
    } catch {
      return false;
    }
  };

  const pairBluetooth = async (printer: PrinterProfile, change = false) => {
    if (browserPairBlocked) return;
    setBusyId(printer.id);
    setNotice(null);
    try {
      const savedName = printer.bluetoothPrinterName || undefined;
      if (!change && savedName && isConnected(printer)) {
        setNotice(`${printer.name} already connected: ${savedName}`);
        return;
      }
      // Picker FORAN kholo (owner 2026-12-19: pair par browser not
      // responding). Pehle silent reconnect 15-30s await hota tha:
      // user-gesture khatam, background reconnects usi GATT device par
      // race karte thay aur renderer wedge ho jata tha. Saved naam ho
      // to filtered picker (sirf wahi printer, halka scan); "Different
      // printer" par tamam devices.
      const res = await hardwareHub.connectBluetoothPrinter(savedName, { change });
      if (!res.ok || !res.name) {
        setNotice(
          change || !savedName
            ? res.message
            : `${res.message} Agar printer list mein na aye to neeche "Different printer" dabayein, ya desktop app se pair karein.`
        );
        return;
      }
      if (savedName && res.name !== savedName) {
        const keep = window.confirm(
          `You selected ${res.name}, which is different from the saved printer ${savedName}. Save ${res.name} for ${printer.name}?`
        );
        if (!keep) {
          setNotice(`${res.name} is connected on this terminal but was not saved for ${printer.name}.`);
          return;
        }
      }
      const saved = res.name === savedName ? true : await savePairedName(printer, res.name);
      setNotice(
        saved
          ? `${printer.name} connected and saved: ${res.name}. It will reconnect automatically from now on.`
          : `${printer.name} connected: ${res.name}. Saving failed — it will still print on this terminal.`
      );
    } finally {
      setBusyId(null);
    }
  };

  const connectUsb = async (printer: PrinterProfile, serial: boolean) => {
    setBusyId(printer.id);
    setNotice(null);
    try {
      if (!serial && (await hardwareHub.reconnectUsbPrinter())) {
        setNotice(`${printer.name} connected automatically.`);
        return;
      }
      const res = serial ? await hardwareHub.connectSerialPrinter() : await hardwareHub.connectUsbPrinter();
      setNotice(res.message);
    } finally {
      setBusyId(null);
    }
  };

  const connectAll = async () => {
    if (browserPairBlocked) return;
    setBusyId('ALL');
    setNotice(null);
    try {
      await hardwareHub.reconnectAllBluetoothPrinters();
      await hardwareHub.reconnectUsbPrinter();
      const stillDown = printers.filter((p) => p.transport === 'BLUETOOTH' && !isConnected(p));
      setNotice(
        stillDown.length === 0
          ? 'All saved printers are connected.'
          : `${stillDown.map((p) => p.name).join(', ')} still needs pairing — tap Pair / Connect on that printer and select it once. After that it reconnects automatically.`
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] bg-slate-950/50 flex items-stretch justify-start" role="dialog" aria-label="Printer pairing">
      <div className="w-full max-w-md bg-white h-full overflow-y-auto shadow-2xl flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 sticky top-0 bg-white">
          <div className="flex items-center gap-2">
            <Printer className="w-5 h-5 text-emerald-700" />
            <div>
              <p className="text-sm font-bold text-slate-900 leading-tight">Printers</p>
              <p className="text-[11px] text-slate-500 leading-tight">Printing is owned by the desktop app</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 cursor-pointer" aria-label="Close printer panel">
            <X className="w-5 h-5 text-slate-600" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <button
            type="button"
            disabled={busyId !== null || browserPairBlocked}
            onClick={() => void connectAll()}
            className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${busyId === 'ALL' ? 'animate-spin' : ''}`} />
            Connect All Printers
          </button>
          <p className="text-[11px] text-slate-500">
            Browser pairing is disabled. Open the ZillBill Print Agent on the cashier PC and select each printer by
            name in Printer Settings.
          </p>

          {agentConnected && (
            <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
              Desktop app connected hai — printer desktop app se chal raha hai, browser mein pair karne ki zaroorat
              nahi. Printer badalna ya dobara pair karna ho to desktop app khol kar Printer Settings mein Bluetooth
              printer naam se select kar dein. Browser wala Pair band kar diya hai taake browser hang na ho; desktop app band ho to ye button khud wapas on ho jayega.
            </div>
          )}

          {agentState === 'enrolled-offline' && (
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
              Desktop app is computer par enrolled hai lekin abhi chal nahi raha — cashier PC par ZillBill Print
              Agent kholein, printer wahi se chalega. Browser wala Pair band rakha hai kyunke Edge mein ye printer
              pair karte hue browser Not Responding ho jata hai.
            </div>
          )}
          {agentState === 'none' && (
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
              Desktop app enrolled nahi hai — print sirf desktop app se hoga. Cashier PC par ZillBill Print Agent
              install karke enroll karein, phir Printer Settings mein printer naam select karein. Browser Pair band hai.
            </div>
          )}
          {agentState === 'checking' && (
            <p className="text-[11px] font-semibold text-slate-500">Desktop app check ho raha hai…</p>
          )}

          {busyId !== null && (
            <p className="text-[11px] font-semibold text-amber-800">
              Connecting… printer list se select karein, zyada se zyada 15 second lagein ge. Panel band karke POS use
              kar sakte hain.
            </p>
          )}

          {notice && (
            <div className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold">{notice}</div>
          )}

          {printers.length === 0 && (
            <p className="text-sm text-slate-600">No printers are set up yet. An admin can add printers in Hardware settings.</p>
          )}

          {printers.map((p) => {
            const connected = isConnected(p);
            const btNote =
              p.transport === 'BLUETOOTH' && p.bluetoothPrinterName
                ? hw.bluetoothPrinters.find((b) => b.name === p.bluetoothPrinterName)?.reconnectNote
                : undefined;
            const deviceLabel =
              p.transport === 'BLUETOOTH'
                ? p.bluetoothPrinterName || 'No Bluetooth printer saved yet'
                : p.transport === 'LAN'
                  ? `LAN ${p.ip || '—'}:${p.port || 9100}`
                  : hw.usbPrinterName || p.usbDeviceName || 'USB printer';
            return (
              <div key={p.id} className="border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">{p.name}</p>
                    <p className="text-[11px] text-slate-500 flex items-center gap-1">
                      {p.transport === 'BLUETOOTH' ? <Bluetooth className="w-3 h-3" /> : p.transport === 'LAN' ? <Wifi className="w-3 h-3" /> : <Usb className="w-3 h-3" />}
                      {p.transport} · {deviceLabel}
                    </p>
                  </div>
                  {p.transport === 'LAN' ? (
                    <span className="text-[11px] font-bold text-slate-500">Network</span>
                  ) : connected ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-600">
                      <XCircle className="w-3.5 h-3.5" /> Not connected
                    </span>
                  )}
                </div>
                {!connected && btNote && <p className="text-[11px] font-semibold text-amber-800">{btNote}</p>}
                {p.transport === 'BLUETOOTH' && (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      disabled={busyId === p.id || busyId === 'ALL' || browserPairBlocked}
                      onClick={() => void pairBluetooth(p)}
                      className="w-full h-10 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
                    >
                      {busyId === p.id ? 'Connecting…' : connected ? 'Reconnect / Change Printer' : 'Pair / Connect'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === p.id || busyId === 'ALL' || browserPairBlocked}
                      onClick={() => void pairBluetooth(p, true)}
                      className="w-full h-8 rounded-lg border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-bold cursor-pointer"
                    >
                      Different printer (show all Bluetooth devices)
                    </button>
                  </div>
                )}
                {(p.transport === 'USB' || p.transport === 'SERIAL') && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busyId === p.id || busyId === 'ALL' || browserPairBlocked}
                      onClick={() => void connectUsb(p, false)}
                      className="h-10 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      {busyId === p.id ? 'Connecting…' : 'Connect USB'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === p.id || busyId === 'ALL' || browserPairBlocked}
                      onClick={() => void connectUsb(p, true)}
                      className="h-10 rounded-lg border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-800 text-xs font-bold cursor-pointer"
                    >
                      Connect USB Serial (COM)
                    </button>
                  </div>
                )}
                {p.transport === 'LAN' && (
                  <p className="text-[11px] text-slate-500">LAN printers need no pairing. Keep the printer on the same network.</p>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <button type="button" className="flex-1 cursor-pointer" onClick={onClose} aria-label="Close printer panel" />
    </div>
  );
};
