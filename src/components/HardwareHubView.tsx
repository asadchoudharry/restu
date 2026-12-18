import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Printer,
  RotateCcw,
  Scale,
  ScanBarcode,
  Wallet,
  X,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { ALL_KITCHEN_STATIONS, assignStationToKitchen, hardwareHub, kitchenWithPrinter, migrateLegacyPrinterSettings, newKitchen, newPrinter, printersForKind, resolveKitchens, resolvePrintRouting, resolvePrinters, stationRoutingRows, useHardwareHub, type EscPosJob } from '../lib/hardware-hub.ts';
import type { KitchenProfile, PrintRoutingConfig, PrinterProfile } from '../types/rektrs.ts';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { PrintFieldSelectionPanel } from './PrintFieldSelectionPanel.tsx';
import { PrintDesignerStudio } from './PrintDesignerStudio.tsx';
import { PrintAgentStatusPanel } from './PrintAgentStatusPanel.tsx';
import { formatPKR } from '../utils/money.ts';
import { buildA4FooterHtml, buildA4LetterheadHtml, printA4TableDocument, sanitizeA4PrintSettings, setA4PrintSettings } from '../utils/printDocument.ts';

interface HardwareHubViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  /** PRINT_STATION renders the Print Centre page (templates, width, fields). */
  mode?: 'HARDWARE' | 'PRINT_STATION';
}

export const HardwareHubView: React.FC<HardwareHubViewProps> = ({ ctx, onRefresh, mode = 'HARDWARE' }) => {
  const isPrintCentre = mode === 'PRINT_STATION';
  const hw = useHardwareHub();
  const [toast, setToast] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanHistory, setScanHistory] = useState<Array<{ code: string; resolved: string; at: string }>>([]);
  const [selectedJob, setSelectedJob] = useState<EscPosJob | null>(null);
  const [scaleDishId, setScaleDishId] = useState<string>(ctx.catalog[0]?.id || '');

  const [kitchens, setKitchens] = useState<KitchenProfile[]>(() =>
    migrateLegacyPrinterSettings(
      resolvePrinters(ctx.enterpriseProfile?.printers, ctx.enterpriseProfile?.kitchens),
      resolveKitchens(ctx.enterpriseProfile?.kitchens),
      { receiptIp: hardwareHub.getState().networkPrinterIp, receiptPort: hardwareHub.getState().networkPrinterPort, kotIp: hardwareHub.getState().kotPrinterIp, bluetoothPrinterName: hardwareHub.getState().bluetoothPrinterName }
    ).kitchens
  );
  const [menuSections, setMenuSections] = useState(() => ctx.menuSections || []);
  const [savingKitchens, setSavingKitchens] = useState(false);
  const updateKitchen = (id: string, patch: Partial<KitchenProfile>) =>
    setKitchens((prev) => prev.map((k) => (k.id === id ? { ...k, ...patch } : k)));
  const [printers, setPrinters] = useState<PrinterProfile[]>(() =>
    migrateLegacyPrinterSettings(
      resolvePrinters(ctx.enterpriseProfile?.printers, ctx.enterpriseProfile?.kitchens),
      resolveKitchens(ctx.enterpriseProfile?.kitchens),
      { receiptIp: hardwareHub.getState().networkPrinterIp, receiptPort: hardwareHub.getState().networkPrinterPort, kotIp: hardwareHub.getState().kotPrinterIp, bluetoothPrinterName: hardwareHub.getState().bluetoothPrinterName }
    ).printers
  );
  const [printRouting, setPrintRouting] = useState<PrintRoutingConfig>(() =>
    resolvePrintRouting(
      ctx.enterpriseProfile?.printRouting,
      resolvePrinters(ctx.enterpriseProfile?.printers, ctx.enterpriseProfile?.kitchens)
    )
  );
  const [customStation, setCustomStation] = useState<Record<string, string>>({});
  const updatePrinter = (id: string, patch: Partial<PrinterProfile>) =>
    setPrinters((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  // Same physical Bluetooth device saved in two places (e.g. receipt +
  // KOT, or Kitchen 1 + Kitchen 2) — warn, admin decides.
  const duplicateBtNames = (() => {
    const seen = new Map<string, string[]>();
    for (const x of printers) {
      if (!x.enabled || x.transport !== 'BLUETOOTH' || !x.bluetoothPrinterName) continue;
      const key = x.bluetoothPrinterName.trim().toLowerCase();
      seen.set(key, [...(seen.get(key) || []), x.name]);
    }
    return [...seen.entries()].filter(([, names]) => names.length > 1);
  })();
  const pairPrinter = async (printer: PrinterProfile, change: boolean) => {
    const res = await hardwareHub.connectBluetoothPrinter(
      change ? undefined : printer.bluetoothPrinterName || undefined,
      { change }
    );
    if (res.ok && res.name) {
      const nextPrinters = printers.map((x) => (x.id === printer.id ? { ...x, bluetoothPrinterName: res.name } : x));
      setPrinters(nextPrinters);
      // Save immediately so the new printer survives refresh/restart —
      // pairing alone used to leave the old saved name in charge.
      const saved = await saveKitchens(kitchens, nextPrinters);
      notify(saved ? `${res.message} — saved for ${printer.name}.` : `${res.message} — lekin save nahi hua, Save button dabayein.`);
    } else {
      notify(res.message);
    }
  };
  const saveKitchens = async (next: KitchenProfile[], nextPrinters?: PrinterProfile[]) => {
    const printerList = nextPrinters || printers;
    const synced = next.map((k) => kitchenWithPrinter(k, printerList));
    // Routing ids follow the admin-saved registry: owner-set receipt
    // printer primary hai (USB/Bluetooth/LAN jo set ho), default KOT =
    // first enabled kitchen's printer.
    const receiptChoice =
      printerList.find((x) => x.id === printRouting.receiptPrinterId && x.enabled && (x.kind === 'RECEIPT' || x.kind === 'ANY')) ||
      printerList.find((x) => x.enabled && x.kind === 'RECEIPT' && (x.transport === 'USB' || x.transport === 'SERIAL')) ||
      printerList.find((x) => x.enabled && x.kind === 'RECEIPT');
    const defaultKotChoice =
      printerList.find((x) => x.id === synced.find((k) => k.enabled)?.printerId && x.enabled) ||
      printerList.find((x) => x.id === printRouting.defaultKotPrinterId && x.enabled);
    const routing: PrintRoutingConfig = {
      ...printRouting,
      receiptPrinterId: receiptChoice?.id || printRouting.receiptPrinterId,
      preBillPrinterId: receiptChoice?.id || printRouting.preBillPrinterId,
      zReportPrinterId: receiptChoice?.id || printRouting.zReportPrinterId,
      defaultKotPrinterId: defaultKotChoice?.id || printRouting.defaultKotPrinterId,
      printerFallbackEnabled: printRouting.printerFallbackEnabled !== false,
    };
    setKitchens(synced);
    if (nextPrinters) setPrinters(nextPrinters);
    setPrintRouting(routing);
    setSavingKitchens(true);
    try {
      const receiptPrinter = printerList.find((x) => x.id === routing.receiptPrinterId);
      const kotPrinter = printerList.find((x) => x.id === routing.defaultKotPrinterId);
      if (receiptPrinter?.transport === 'USB' || receiptPrinter?.transport === 'SERIAL') {
        // POS Receipt primary = USB. Band ho to fallback setting
        // (default ON) doosre available printer par bhejegi.
        hardwareHub.selectUsbReceiptPrinter(receiptPrinter.name);
      } else {
        hardwareHub.setNetworkPrinterConfig(
          receiptPrinter?.transport === 'LAN' ? receiptPrinter.ip || '' : '',
          receiptPrinter?.port || 9100,
          kotPrinter?.transport === 'LAN' ? kotPrinter.ip || '' : '',
          receiptPrinter?.transport === 'LAN'
        );
      }
      hardwareHub.setPrintRoutingConfig(printerList, routing, synced);
      const res = await fetch('/api/v1/enterprise/business-profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kitchens: synced, printers: printerList, printRouting: routing }),
      });
      if (res.ok && menuSections.length > 0) {
        await fetch('/api/v1/catalog/menu-sections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sections: menuSections }),
        }).catch(() => null);
      }
      if (res.ok) {
        const c = await fetch('/api/v1/session/context').catch(() => null);
        if (c?.ok) onRefresh(await c.json());
      }
      notify(
        res.ok
          ? 'Printers saved. Yehi printers refresh/restart ke baad bhi chalenge.'
          : 'Could not save printers. Admin sign-in is required.'
      );
      return res.ok;
    } catch {
      notify('Could not save printers. The server could not be reached.');
      return false;
    } finally {
      setSavingKitchens(false);
    }
  };


  const printerFallbackOn = printRouting.printerFallbackEnabled !== false;
  const setPrinterFallback = async (next: boolean) => {
    const routing: PrintRoutingConfig = { ...printRouting, printerFallbackEnabled: next };
    setPrintRouting(routing);
    hardwareHub.setPrintRoutingConfig(printers, routing, kitchens);
    // Server profile mein foran save: refresh/restart par wahi setting.
    const res = await fetch('/api/v1/enterprise/business-profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        printRouting: { ...(ctx.enterpriseProfile?.printRouting || {}), ...routing, printerFallbackEnabled: next },
      }),
    }).catch(() => null);
    if (res?.ok) {
      const c = await fetch('/api/v1/session/context').catch(() => null);
      if (c?.ok) onRefresh(await c.json());
      notify(
        next
          ? 'Printer fallback ON: primary printer band ho to bill/KOT doosre available printer (Bluetooth/USB/LAN) par print hoga.'
          : 'Printer fallback OFF: bill/Z sirf USB printer par, KOT sirf kitchen Bluetooth par — purana sakht rule.'
      );
    } else {
      const revert: PrintRoutingConfig = { ...printRouting, printerFallbackEnabled: !next };
      setPrintRouting(revert);
      hardwareHub.setPrintRoutingConfig(printers, revert, kitchens);
      notify('Could not save printer fallback setting. Admin sign-in is required.');
    }
  };

  useEffect(() => {
    hardwareHub.registerBluetoothPrinters(
      printers.filter((p) => p.transport === 'BLUETOOTH' && p.bluetoothPrinterName).map((p) => p.bluetoothPrinterName as string)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printers.map((p) => p.bluetoothPrinterName || '').join('|')]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const selectedScaleDish = useMemo(
    () => ctx.catalog.find((c) => c.id === scaleDishId) || ctx.catalog[0],
    [ctx.catalog, scaleDishId]
  );

  const targetGrams = selectedScaleDish?.platingSpec?.targetGrams || 250;
  const toleranceGrams = selectedScaleDish?.platingSpec?.toleranceGrams || 15;
  const netGrams = Math.max(0, hw.scaleRawGrams - hw.scaleTareOffsetGrams);
  const deltaGrams = netGrams - targetGrams;
  const scaleHasReading = hw.scaleConnected || hw.scaleRawGrams > 0;
  const scaleStatus: 'NOT_CONNECTED' | 'IN_SPEC' | 'UNDER' | 'OVER' = !scaleHasReading
    ? 'NOT_CONNECTED'
    : Math.abs(deltaGrams) <= toleranceGrams
      ? 'IN_SPEC'
      : deltaGrams < 0
        ? 'UNDER'
        : 'OVER';

  const latestPaidOrder = useMemo(
    () => ctx.orders.find((o) => o.status === 'PAID') || ctx.orders[0] || null,
    [ctx.orders]
  );

  const activePreviewJob = selectedJob || hw.lastPreviewJob || hw.jobs[0] || null;

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden bg-[#F8FAFC] p-4 sm:p-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-xs font-semibold rounded-lg shadow-lg flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <div className="max-w-7xl w-full min-w-0 mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              {isPrintCentre ? 'Print Centre' : 'Hardware & Peripherals'}
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              {isPrintCentre
                ? `Receipt and KOT templates, bill fields and print history for ${ctx.branchName}`
                : `Printers, kitchen displays and connected devices for ${ctx.branchName}`}
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono-tabular text-slate-600">
            <span>Network printing</span>
            <span className="opacity-35">·</span>
            <span>USB: {hardwareHub.isWebUsbSupported() ? 'Available' : 'Unavailable'}</span>
            <span className="opacity-35">·</span>
            <span>Serial: {hardwareHub.isWebSerialSupported() ? 'Available' : 'Unavailable'}</span>
          </div>
        </div>

        {isPrintCentre && (
          <>
            <nav className="flex flex-wrap gap-1.5" aria-label="Print Centre">
              {[
                { id: 'print-templates', label: 'Templates' },
                { id: 'print-fields', label: 'Bill Fields' },
                { id: 'print-jobs', label: 'Recent Print Jobs' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </nav>
            <div id="print-templates" className="scroll-mt-4">
              <PrintTemplatesPanel ctx={ctx} onRefresh={onRefresh} notify={notify} />
            </div>
          </>
        )}

        {/* Device setup lives in Hardware & Peripherals only; Print Centre
            holds templates, bill fields and print history. */}
        {!isPrintCentre && (
          <PrintAgentStatusPanel userRole={ctx.user?.role} />
        )}

        {!isPrintCentre && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Device 1: ESC/POS Thermal Printer */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4 min-w-0">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                    <Printer className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Receipt &amp; Kitchen Printer</h3>
                    <p className="text-xs text-slate-500">{hw.printerDeviceName}</p>
                  </div>
                </div>
                <span className="text-xs font-bold text-emerald-700 whitespace-nowrap">
                  {hw.printerTransport}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <span className="text-xs font-medium text-slate-600">Thermal Roll Width</span>
                <div className="flex p-0.5 bg-slate-100 rounded-md text-xs font-semibold">
                  {(['72mm', '80mm', '58mm'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => hardwareHub.setPaperWidth(w)}
                      className={`px-2.5 py-1 rounded cursor-pointer ${
                        hw.printerPaperWidth === w ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {w === '72mm' ? '72 mm (80 mm roll)' : w} ({w === '58mm' ? '32 col' : '42 col'})
                    </button>
                  ))}
                </div>
              </div>

                <div className="flex flex-wrap gap-4 pt-1 border-t border-slate-200/80 text-xs">
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hw.autoPrintReceipt}
                      onChange={(e) => hardwareHub.setAutoPrintReceipt(e.target.checked)}
                      className="accent-emerald-600"
                    />
                    <span>Auto-print Customer Receipt on Checkout</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hw.autoPrintKot}
                      onChange={(e) => hardwareHub.setAutoPrintKot(e.target.checked)}
                      className="accent-emerald-600"
                    />
                    <span>Auto-print Kitchen KOT on Fire</span>
                  </label>
                </div>

                {/* Kitchen mode: KDS screen or paper KOT */}
                <div className="pt-2 border-t border-slate-200/80 space-y-2">
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hw.kdsDisplayEnabled}
                      onChange={async (e) => {
                        const next = e.target.checked;
                        hardwareHub.setKdsDisplayEnabled(next);
      const res = await fetch('/api/v1/enterprise/business-profile', {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ kdsDisplayEnabled: next }),
                        }).catch(() => null);
                        if (res?.ok) {
                          const c = await fetch('/api/v1/session/context').catch(() => null);
                          if (c?.ok) onRefresh(await c.json());
                          notify(
                            next
                              ? 'Kitchen display on. The KDS screen is available in the menu.'
                              : 'Kitchen display off. Paper KOT prints automatically for every order.'
                          );
                        } else {
                          hardwareHub.setKdsDisplayEnabled(!next);
                          notify('Could not save the kitchen display setting. Admin sign-in is required.');
                        }
                      }}
                      className="accent-emerald-600"
                    />
                    <span>Kitchen display screen (KDS)</span>
                      <span className="block text-[11px] text-slate-500">Off: paper KOT prints automatically and the KDS screen is hidden.</span>
                  </label>
                  <div className="space-y-1.5 p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg">
                    <label className="flex items-center gap-1.5 text-xs font-bold text-emerald-950 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(ctx.enterpriseProfile?.printStationEnabled)}
                        onChange={async (e) => {
      const res = await fetch('/api/v1/enterprise/business-profile', {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ printStationEnabled: e.target.checked }),
                          }).catch(() => null);
                          notify(
                            res?.ok
                              ? e.target.checked
                                ? 'Cashier Print Station on. Waiter orders will print from the cashier terminal.'
                                : 'Cashier Print Station off.'
                              : 'Could not save the Print Station setting. Admin sign-in is required.'
                          );
                          if (res?.ok) {
                            const c = await fetch('/api/v1/session/context').catch(() => null);
                            if (c?.ok) onRefresh(await c.json());
                          }
                        }}
                        className="accent-emerald-600"
                      />
                      <span>Cashier Print Station</span>
                    </label>
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hw.printStationTerminal}
                        onChange={(e) => {
                          hardwareHub.setPrintStationTerminal(e.target.checked);
                          notify(
                            e.target.checked
                              ? 'This terminal is the Print Station. Queued KOTs will print here.'
                              : 'This terminal is no longer the Print Station.'
                          );
                        }}
                        className="accent-emerald-600"
                      />
                      <span>This terminal is the Print Station</span>
                    </label>
                  </div>
                  {/* Printer fallback owner setting: default ON, koi hard lock nahi */}
                  <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg space-y-1">
                    <label className="flex items-center gap-1.5 text-xs font-bold text-emerald-950 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={printerFallbackOn}
                        onChange={(e) => void setPrinterFallback(e.target.checked)}
                        className="accent-emerald-600"
                      />
                      <span>Printer fallback {printerFallbackOn ? 'ON' : 'OFF'}</span>
                    </label>
                    <p className="text-[11px] font-semibold text-emerald-900">
                      {printerFallbackOn
                        ? 'Jo printer aap ne set kiya hai wahi pehle chalega. Wo band ya na mile to bill, Z report aur KOT doosre available printer (Bluetooth / USB / LAN) par print ho jayega — bill Bluetooth par bhi, KOT USB par bhi. Kis printer par print hua, message mein saaf likha ayega.'
                        : 'Sakht rule: bill, pre-bill, Z report aur documents sirf USB receipt printer par; KOT sirf kitchen ke Bluetooth printer par. Primary band ho to job queue mein rahega, doosre printer par nahi jayega.'}
                    </p>
                  </div>
                  {/* Printer registry: add every physical printer once, then assign by dropdown */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-bold uppercase text-slate-500">Printers</p>
                      <button type="button" onClick={() => setPrinters((p) => [...p, newPrinter(p)])} className="h-7 px-2.5 bg-slate-900 text-white text-[11px] font-bold rounded cursor-pointer">Add Printer</button>
                    </div>
                    {printers.map((printer) => (
                      <div key={printer.id} className="p-2.5 bg-white border border-slate-200 rounded-lg flex flex-wrap items-center gap-2">
                        <input type="checkbox" checked={printer.enabled} onChange={(e) => updatePrinter(printer.id, { enabled: e.target.checked })} className="accent-emerald-600" aria-label="Printer enabled" />
                        <input value={printer.name} onChange={(e) => updatePrinter(printer.id, { name: e.target.value })} className="w-36 h-7 px-2 border border-slate-300 rounded text-xs font-bold" aria-label="Printer name" />
                        <select value={printer.kind} onChange={(e) => updatePrinter(printer.id, { kind: e.target.value as PrinterProfile['kind'] })} className="h-7 px-1.5 border border-slate-300 rounded text-xs font-semibold" aria-label="Printer use">
                          <option value="RECEIPT">Receipt</option><option value="KOT">Kitchen KOT</option><option value="LABEL">Label</option><option value="ANY">Any print</option>
                        </select>
                        <select value={printer.transport} onChange={(e) => updatePrinter(printer.id, { transport: e.target.value as PrinterProfile['transport'] })} className="h-7 px-1.5 border border-slate-300 rounded text-xs font-semibold" aria-label="Printer connection">
                          <option value="LAN">LAN IP</option><option value="BLUETOOTH">Bluetooth</option><option value="USB">USB</option><option value="SERIAL">Serial</option><option value="OS_PRINT">Direct / OS</option>
                        </select>
                        {printer.transport === 'LAN' && (<>
                          <input value={printer.ip || ''} onChange={(e) => updatePrinter(printer.id, { ip: e.target.value })} placeholder="Printer IP" className="w-28 h-7 px-2 border border-slate-300 rounded text-xs" aria-label="Printer IP" />
                          <input type="number" value={printer.port || 9100} onChange={(e) => updatePrinter(printer.id, { port: Number(e.target.value) || 9100 })} className="w-16 h-7 px-2 border border-slate-300 rounded text-xs" aria-label="Printer port" />
                        </>)}
                        {printer.transport === 'USB' && (
                          <span className="inline-flex items-center gap-1.5">
                            <button type="button" onClick={async () => { const res = await hardwareHub.connectUsbPrinter(); if (res.ok) { const nextPrinters = printers.map((x) => (x.id === printer.id ? { ...x, usbDeviceName: hardwareHub.getState().usbPrinterName } : x)); setPrinters(nextPrinters); await saveKitchens(kitchens, nextPrinters); } notify(res.message); }} className="h-7 px-2.5 bg-emerald-700 text-white text-[11px] font-semibold rounded cursor-pointer">Connect / Change USB Printer</button>
                            <button type="button" onClick={async () => { const res = await hardwareHub.connectSerialPrinter(); if (res.ok) { const nextPrinters = printers.map((x) => (x.id === printer.id ? { ...x, usbDeviceName: hardwareHub.getState().usbPrinterName } : x)); setPrinters(nextPrinters); await saveKitchens(kitchens, nextPrinters); } notify(res.message); }} className="h-7 px-2.5 bg-slate-900 text-white text-[11px] font-semibold rounded cursor-pointer">Windows driver wala hai to: Connect USB Serial (COM)</button>
                            {printer.usbDeviceName && <span className="text-[11px] font-semibold text-slate-500">Saved USB device: {printer.usbDeviceName}</span>}
                            <span className={`text-[11px] font-bold ${hw.usbPrinterConnected ? 'text-emerald-700' : 'text-rose-700'}`}>{hw.usbPrinterConnected ? `Connected — ${hw.usbPrinterName}` : printer.usbDeviceName ? `Saved hai (${printer.usbDeviceName}) lekin abhi connected nahi — cable/printer ON check karke Connect dabayein` : 'Not connected — Connect / Change USB Printer dabayein'}</span>
                          </span>
                        )}
                        {printer.transport === 'BLUETOOTH' && (() => {
                          const btConnected = printer.bluetoothPrinterName ? hardwareHub.bluetoothPrinterStatus(printer.bluetoothPrinterName) : false;
                          const btProfile = hw.bluetoothPrinters.find((b) => b.name === printer.bluetoothPrinterName);
                          return (<>
                          <span className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11px] font-bold ${btConnected ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                            <span className={`w-2 h-2 rounded-full ${btConnected ? 'bg-emerald-600' : 'bg-red-600'}`} />
                            {printer.bluetoothPrinterName ? (btConnected ? `Connected — ${printer.bluetoothPrinterName}` : `Not connected — ${printer.bluetoothPrinterName} (auto-reconnecting)`) : hardwareHub.isWebBluetoothSupported() ? 'Not paired yet' : 'Web Bluetooth unavailable in this browser'}
                          </span>
                          <input value={printer.bluetoothPrinterName || ''} onChange={(e) => updatePrinter(printer.id, { bluetoothPrinterName: e.target.value })} placeholder="Bluetooth printer name" className="w-36 h-7 px-2 border border-slate-300 rounded text-xs" aria-label="Bluetooth printer name" />
                          {!btConnected && (
                            <button type="button" onClick={() => void pairPrinter(printer, false)} className="h-7 px-2.5 bg-slate-900 text-white text-[11px] font-semibold rounded cursor-pointer">{printer.bluetoothPrinterName ? `Pair: ${printer.bluetoothPrinterName}` : 'Pair Bluetooth Printer'}</button>
                          )}
                          <button type="button" onClick={() => void pairPrinter(printer, true)} className="h-7 px-2.5 bg-indigo-700 text-white text-[11px] font-semibold rounded cursor-pointer">Change Printer</button>
                          {btProfile?.lastConnectedAt && <span className="text-[11px] font-semibold text-slate-500">Last connected {new Date(btProfile.lastConnectedAt).toLocaleTimeString()}</span>}
                          {!btConnected && btProfile?.reconnectNote && <span className="text-[11px] font-bold text-amber-800">{btProfile.reconnectNote}</span>}
                          </>);
                        })()}
                        <select value={printer.paperWidth || '80mm'} onChange={(e) => updatePrinter(printer.id, { paperWidth: e.target.value as PrinterProfile['paperWidth'] })} className="h-7 px-1.5 border border-slate-300 rounded text-xs font-semibold" aria-label="Paper width">
                          <option value="80mm">80mm</option><option value="72mm">72mm</option><option value="58mm">58mm</option>
                        </select>
                        <button type="button" onClick={() => setPrinters((p) => p.filter((x) => x.id !== printer.id))} className="h-7 px-2 text-[11px] font-bold text-red-700 cursor-pointer">Remove</button>
                      </div>
                    ))}
                    {duplicateBtNames.map(([name, names]) => (
                      <p key={name} className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg text-[11px] font-bold text-amber-900">Warning: ek hi Bluetooth printer ({name}) do jagah select hai — {names.join(', ')}. Har kitchen ka alag printer rakhein warna dono KOT ek hi printer par jayenge.</p>
                    ))}
                    <p className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-600">Printing is automatic: jo printer aap ne set kiya hai wahi pehle chalega — aam tor par bill, pre-bill, Z report aur documents USB receipt printer par, KOT kitchen Bluetooth printer par. Printer fallback ON (default) ho to primary band/na mile par print doosre available printer (Bluetooth/USB/LAN) par ho jayega aur message mein printer ka naam saaf ayega; OFF ho to sakht rule chalega aur job queue mein rahega. Har kitchen ka apna printer rakhein (Kitchen 1 alag, Kitchen 2 alag). Printer badalna ho to usi row par Change Printer dabayein, tamam Bluetooth devices dikhenge, select karte hi naya naam save ho jayega aur phir reconnects automatically hoga. Naam haath se likh kar Save bhi kar sakte hain. Keep this cashier tab open, keep the printer powered and in range, and use only one Print Station tab.</p>
                  </div>
                  {/* Dynamic kitchens: add as many as the restaurant has */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-bold uppercase text-slate-500">Kitchen Routing</p>
                      <button type="button" onClick={() => setKitchens((k) => [...k, newKitchen(k)])} className="h-7 px-2.5 bg-slate-900 text-white text-[11px] font-bold rounded cursor-pointer">Add Kitchen</button>
                    </div>
                    {kitchens.map((kitchen) => (
                      <div key={kitchen.id} className="p-2.5 bg-white border border-slate-200 rounded-lg space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={kitchen.enabled}
                              onChange={(e) => updateKitchen(kitchen.id, { enabled: e.target.checked })}
                              className="accent-emerald-600"
                            />
                            <input
                              value={kitchen.name}
                              onChange={(e) => updateKitchen(kitchen.id, { name: e.target.value })}
                              className="w-28 h-7 px-2 border border-slate-300 rounded text-xs font-bold"
                              aria-label="Kitchen name"
                            />
                          </label>
                          <select
                            value={kitchen.output}
                            onChange={(e) =>
                              updateKitchen(kitchen.id, { output: e.target.value as KitchenProfile['output'] })
                            }
                            className="h-7 px-1.5 border border-slate-300 rounded text-xs font-semibold"
                            aria-label="Kitchen output"
                          >
                            <option value="KOT">Paper KOT only</option>
                            <option value="KDS" disabled={!hw.kdsDisplayEnabled}>Kitchen display only{hw.kdsDisplayEnabled ? '' : ' (display is off)'}</option>
                            <option value="BOTH" disabled={!hw.kdsDisplayEnabled}>Kitchen display + paper KOT{hw.kdsDisplayEnabled ? '' : ' (display is off)'}</option>
                            <option value="AUTO">Automatic (follow kitchen display setting)</option>
                          </select>
                          <select
                            value={kitchen.printerId || ''}
                            onChange={(e) => updateKitchen(kitchen.id, { printerId: e.target.value || undefined })}
                            className="h-7 px-1.5 border border-slate-300 rounded text-xs font-semibold"
                            aria-label="Kitchen printer"
                          >
                            {printers.filter((p) => p.enabled).map((p) => (
                              <option key={p.id} value={p.id}>{p.name}{p.bluetoothPrinterName ? ` (${p.bluetoothPrinterName})` : ''}</option>
                            ))}
                          </select>
                          <button type="button" disabled={kitchens.length <= 1} onClick={() => setKitchens((k) => k.filter((x) => x.id !== kitchen.id))} className="h-7 px-2 text-[11px] font-bold text-red-700 disabled:opacity-40 cursor-pointer">Remove Kitchen</button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {[...ALL_KITCHEN_STATIONS, ...kitchen.stations.filter((s) => !ALL_KITCHEN_STATIONS.includes(s))].map((st) => (
                            <label
                              key={st}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={kitchen.stations.includes(st)}
                                onChange={(e) =>
                                  updateKitchen(kitchen.id, {
                                    stations: e.target.checked
                                      ? [...kitchen.stations, st]
                                      : kitchen.stations.filter((x) => x !== st),
                                  })
                                }
                                className="accent-emerald-600"
                              />
                              {st}
                            </label>
                          ))}
                          <span className="inline-flex items-center gap-1">
                            <input value={customStation[kitchen.id] || ''} onChange={(e) => setCustomStation((s) => ({ ...s, [kitchen.id]: e.target.value }))} placeholder="New station" className="w-24 h-6 px-1.5 border border-slate-300 rounded text-[11px]" aria-label="New station name" />
                            <button type="button" onClick={() => { const name = (customStation[kitchen.id] || '').trim(); if (!name) return; updateKitchen(kitchen.id, { stations: [...new Set([...kitchen.stations, name])] }); setCustomStation((s) => ({ ...s, [kitchen.id]: '' })); }} className="h-6 px-2 bg-slate-900 text-white text-[11px] font-bold rounded cursor-pointer">Add Station</button>
                          </span>
                        </div>
                      </div>
                    ))}
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2">
                      <p className="text-[11px] font-bold uppercase text-emerald-900">Station Routing — which station prints where</p>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead><tr className="text-left text-[10px] uppercase text-slate-500"><th className="py-1 pr-2">Station</th><th className="py-1 pr-2">Kitchen</th><th className="py-1">Printer</th></tr></thead>
                          <tbody>
                            {stationRoutingRows(kitchens, printers, printRouting).map((row) => (
                              <tr key={row.station} className="border-t border-emerald-100">
                                <td className="py-1.5 pr-2 font-bold text-slate-800">{row.station}</td>
                                <td className="py-1.5 pr-2">
                                  <select value={row.kitchenId} onChange={(e) => setKitchens((k) => assignStationToKitchen(k, row.station, e.target.value))} className="h-7 px-1.5 bg-white border border-slate-300 rounded text-xs font-semibold" aria-label={`${row.station} kitchen`}>
                                    <option value="">Not assigned</option>
                                    {kitchens.filter((k) => k.enabled).map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                                  </select>
                                </td>
                                <td className="py-1.5 font-semibold text-slate-700">{row.printerName}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {menuSections.length > 0 && (
                        <div className="pt-1 border-t border-emerald-100 space-y-1.5">
                          <p className="text-[11px] font-bold uppercase text-emerald-900">Menu Section Station</p>
                          <div className="flex flex-wrap gap-2">
                            {menuSections.filter((sec) => sec.active).map((sec) => (
                              <label key={sec.id} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">{sec.name}
                                <select value={sec.station || ''} onChange={(e) => setMenuSections((prev) => prev.map((x) => x.id === sec.id ? { ...x, station: (e.target.value || undefined) as typeof x.station } : x))} className="h-7 px-1.5 bg-white border border-slate-300 rounded text-xs font-semibold" aria-label={`${sec.name} station`}>
                                  <option value="">Item-wise</option>
                                  {ALL_KITCHEN_STATIONS.map((st) => <option key={st} value={st}>{st}</option>)}
                                </select>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={savingKitchens}
                      onClick={() => void saveKitchens(kitchens)}
                      className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      {savingKitchens ? 'Saving…' : 'Save Kitchen Routing & Printers'}
                    </button>
                  </div>
                  {hw.failedKotQueue.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 p-2 bg-amber-50 border border-amber-200 rounded-lg">
                      <span className="text-[11px] font-bold text-amber-900">
                        {hw.failedKotQueue.length} KOT(s) waiting to print (recorded, not lost)
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await hardwareHub.retryFailedKots();
                          notify(`KOT retry: ${res.printed} printed, ${res.remaining} still waiting.`);
                        }}
                        className="h-7 px-2.5 bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold rounded cursor-pointer"
                      >
                        Retry KOT Printing
                      </button>
                    </div>
                  )}
                </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  const job = await hardwareHub.printTestSlip(ctx.branchName, false);
                  setSelectedJob(job);
                  notify(job.statusMessage);
                }}
                className="flex-1 h-10 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Print Test Slip
              </button>
              <button
                type="button"
                onClick={async () => {
                  // Print current shift Z-Report on the routed Z Report
                  // printer (Hardware routing above; POS Receipt/USB default).
                  hardwareHub.setPrintRoutingConfig(printers, printRouting, kitchens);
                  const shift = ctx.shift;
                  const paid = ctx.orders.filter((o) => o.status === 'PAID' && (!shift || o.shiftId === shift.id));
                  const sum = (f: (o: (typeof paid)[number]) => number) => paid.reduce((a, o) => a + f(o), 0);
                  const gross = sum((o) => o.subtotalPaisa + o.taxPaisa + (o.serviceChargePaisa || 0));
                  const discounts = sum((o) => o.discountPaisa);
                  const tax = sum((o) => o.taxPaisa);
                  let cash = 0, digital = 0, udhaar = 0;
                  for (const o of paid) for (const t of o.tenders) {
                    if (t.method === 'CASH') cash += Math.max(0, t.amountPaisa - o.changeDuePaisa);
                    else if (t.method === 'UDHAAR' || t.method === 'CORPORATE_KHATA') udhaar += t.amountPaisa;
                    else digital += t.amountPaisa;
                  }
                  let payIn = 0, payOut = 0;
                  for (const ev of shift?.cashEvents || []) { if (ev.type === 'PAY_IN') payIn += ev.amountPaisa; else payOut += ev.amountPaisa; }
                  const opening = shift?.openingFloatPaisa || 0;
                  const job = await hardwareHub.printZReport({
                    branchName: ctx.branchName, layout: 'THERMAL',
                    shiftNumber: shift?.shiftNumber ?? ((ctx.zReports?.[0]?.shiftNumber || 0) + 1),
                    cashierName: shift?.cashierName || ctx.user?.name || 'Cashier',
                    isSealed: false, fiscalAuthorityLabel: tax > 0 ? 'Fiscal Tax' : 'No Tax Configured',
                    orderCount: paid.length, grossSalesPaisa: gross, discountsPaisa: discounts,
                    taxPaisa: tax, serviceChargePaisa: sum((o) => o.serviceChargePaisa || 0),
                    netSalesPaisa: gross - discounts - tax,
                    cashSalesPaisa: cash, digitalSalesPaisa: digital, udhaarSalesPaisa: udhaar,
                    openingFloatPaisa: opening, payInPaisa: payIn, payOutPaisa: payOut,
                    expectedCashPaisa: opening + cash + payIn - payOut,
                    countedCashPaisa: null, variancePaisa: null, taxSlabs: [],
                  });
                  setSelectedJob(job);
                  notify(`Z-Report: ${job.statusMessage}`);
                }}
                className="flex-1 h-10 bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Print Z Report (80mm)
              </button>
              {latestPaidOrder && (
                <button
                  type="button"
                  onClick={async () => {
                    const job = await hardwareHub.printOrderReceipt(latestPaidOrder, ctx.branchName, {
                      openOsPrint: false,
                      interactivePairing: true,
                    });
                    setSelectedJob(job);
                    notify(`Printed ${latestPaidOrder.orderNumber}: ${job.statusMessage}`);
                  }}
                  className="flex-1 h-10 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Print Last Order ({latestPaidOrder.orderNumber})
                </button>
              )}
            </div>
          </div>

          {/* Device 2: Cash Drawer */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4 min-w-0">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Wallet className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Cash Drawer</h3>
                    <p className="text-xs text-slate-500 font-mono-tabular">
                      Pulse: \x1B\x70\x00\x19\xFA (Pin 2 Solenoid)
                    </p>
                  </div>
                </div>
                <span className="text-xs font-mono-tabular font-bold text-slate-700">
                  {hw.drawerKickCount} kicks
                </span>
              </div>

              <label className="flex items-center justify-between pt-2 border-t border-slate-100 cursor-pointer">
                <span className="text-xs font-medium text-slate-700">
                  Auto-kick cash drawer on Cash checkout settlement
                </span>
                <input
                  type="checkbox"
                  checked={hw.drawerAutoKickOnCash}
                  onChange={(e) => hardwareHub.setDrawerAutoKick(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600 cursor-pointer"
                />
              </label>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
                <span className="text-slate-500">Last Drawer Pulse</span>
                <span className="font-mono-tabular font-semibold text-slate-800">
                  {hw.lastDrawerKickAt ? new Date(hw.lastDrawerKickAt).toLocaleTimeString() : 'Not fired yet'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={async () => {
                const { transport, job } = await hardwareHub.kickCashDrawer({
                  reason: 'Hardware Hub Manual Test Kick',
                });
                setSelectedJob(job);
                const ctxRes = await fetch('/api/v1/session/context');
                if (ctxRes.ok) onRefresh(await ctxRes.json());
                notify(`Cash drawer kicked via ${transport} — audited with CCTV bookmark.`);
              }}
              className="w-full h-10 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Kick Cash Drawer Now (Audited)
            </button>
          </div>

          {/* Device 3: Camera, USB HID & Gift Card Scanner */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4 min-w-0">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                    <ScanBarcode className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Camera &amp; Barcode Scanner</h3>
                    <p className="text-xs text-slate-500">
                      Live in Till POS (Auto-Wedge + Camera), Gift Cards &amp; Inventory GRN Receiving
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-emerald-700">Ready</span>
              </div>

              {scanHistory.length === 0 ? (
                <p className="text-xs text-slate-500 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  Scan EAN-13 items, Gift Card QR codes, or supplier lot barcodes with your USB HID gun, webcam BarcodeDetector, or SKU quick-lookup triggers.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-28 overflow-y-auto">
                  {scanHistory.slice(0, 4).map((s, idx) => (
                    <div
                      key={`${s.code}-${idx}`}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between text-xs"
                    >
                      <span className="font-mono-tabular font-semibold text-slate-900">{s.code}</span>
                      <span className="text-slate-600 truncate max-w-[200px]">{s.resolved}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="w-full h-10 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ScanBarcode className="w-4 h-4 text-emerald-400" />
              <span>Open Barcode &amp; Gift Card Scanner</span>
            </button>
          </div>

          {/* Device 4: Web Serial Kitchen Portion Scale */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4 min-w-0">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
                    <Scale className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Kitchen Scale</h3>
                    <p className="text-xs text-slate-500">{hw.scaleDeviceName}</p>
                  </div>
                </div>
                <span
                  className={`text-xs font-bold ${
                    scaleStatus === 'IN_SPEC'
                      ? 'text-emerald-700'
                      : scaleStatus === 'OVER'
                        ? 'text-rose-700'
                        : scaleStatus === 'NOT_CONNECTED'
                          ? 'text-slate-400'
                          : 'text-amber-700'
                  }`}
                >
                  {scaleStatus === 'NOT_CONNECTED'
                    ? 'NOT CONNECTED'
                    : scaleStatus === 'IN_SPEC'
                      ? 'IN SPEC'
                      : scaleStatus === 'OVER'
                        ? `+${deltaGrams}g OVER`
                        : `${deltaGrams}g UNDER`}
                </span>
              </div>

              <div className="p-3.5 bg-slate-950 text-white rounded-lg flex items-center justify-between gap-4">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">Net Plated Weight</p>
                  <p className="text-3xl font-extrabold font-mono-tabular tracking-tight text-emerald-400">
                    {netGrams}g
                  </p>
                </div>
                <div className="text-right text-xs font-mono-tabular">
                  <p className="text-slate-400">Target: {targetGrams}g ±{toleranceGrams}g</p>
                  <p className="text-slate-400">Tare: {hw.scaleTareOffsetGrams}g</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                <select
                  value={scaleDishId}
                  onChange={(e) => setScaleDishId(e.target.value)}
                  className="h-9 px-2.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 bg-white"
                >
                  {ctx.catalog.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.platingSpec?.targetGrams || 250}g)
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={0}
                    max={600}
                    value={hw.scaleRawGrams}
                    onChange={(e) => hardwareHub.setManualScaleGrams(Number(e.target.value))}
                    className="flex-1 accent-emerald-600 cursor-pointer"
                  />
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    value={hw.scaleRawGrams}
                    onChange={(e) => hardwareHub.setManualScaleGrams(Number(e.target.value) || 0)}
                    className="w-16 h-8 px-2 border border-slate-200 rounded text-xs font-mono-tabular text-right"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  const res = await hardwareHub.connectSerialScale();
                  notify(res.message);
                }}
                className="flex-1 h-9 px-3 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Pair RS-232 Serial Scale
              </button>
              <button
                type="button"
                onClick={() => hardwareHub.tareScale()}
                className="h-9 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold cursor-pointer"
              >
                Tare
              </button>
              <button
                type="button"
                onClick={() => hardwareHub.clearTare()}
                className="h-9 px-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold inline-flex items-center justify-center cursor-pointer"
                title="Reset Tare"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        )}
        {isPrintCentre && (
        <>
        <div id="print-fields" className="scroll-mt-4">
          <PrintDesignerStudio ctx={ctx} onRefresh={onRefresh} notify={notify} />
          <PrintFieldSelectionPanel ctx={ctx} onRefresh={onRefresh} notify={notify} />
        </div>

        {/* Recent print jobs and preview */}
        <div id="print-jobs" className="grid grid-cols-1 xl:grid-cols-12 gap-5 scroll-mt-4">
          {/* Left 7 cols */}
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col min-w-0">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Recent Print Jobs
                </h3>
                <p className="text-xs text-slate-500">
                  {activePreviewJob
                    ? `${activePreviewJob.title} · ${activePreviewJob.byteLength} bytes (${activePreviewJob.statusMessage})`
                    : 'Print a receipt, pre-bill, KOT or test slip to check the layout'}
                </p>
              </div>
            </div>

            {activePreviewJob ? (
              <div className="mt-4 bg-slate-950 rounded-xl p-5 flex justify-center overflow-x-auto">
                {(
                  <pre
                    className={`bg-white text-slate-900 p-4 rounded shadow-sm font-mono-tabular text-[11px] leading-relaxed whitespace-pre max-w-full ${
                      activePreviewJob.width === '58mm' ? 'min-w-[240px]' : 'min-w-[260px] sm:min-w-[330px]'
                    }`}
                  >
                    {activePreviewJob.textPreview}
                  </pre>
                )}
              </div>
            ) : (
              <div className="mt-4 py-12 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                No print jobs yet in this session. Use <strong>Print Test Slip</strong> above to check the printer.
              </div>
            )}
          </div>

          {/* Right 5 cols: Recent Peripheral Command Log */}
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col min-w-0">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">Device Activity ({hw.jobs.length})</h3>
              {selectedJob && (
                <button
                  type="button"
                  onClick={() => setSelectedJob(null)}
                  className="text-xs text-slate-500 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Latest</span>
                </button>
              )}
            </div>

            {hw.jobs.length === 0 ? (
              <p className="text-xs text-slate-500 py-10 text-center">
                Print jobs and cash drawer pulses will appear here in chronological order.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
                {hw.jobs.map((job) => (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setSelectedJob(job)}
                    className={`w-full py-2.5 px-2 text-left flex items-center justify-between gap-3 rounded-md transition-colors cursor-pointer ${
                      activePreviewJob?.id === job.id ? 'bg-slate-100' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{job.title}</p>
                      <p className="text-[11px] text-slate-500 font-mono-tabular">
                        {job.transport} · {job.byteLength}B · {new Date(job.createdAt).toLocaleTimeString()}
                      </p>
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 shrink-0">
                      {job.kind}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        </>
        )}
      </div>

      {scannerOpen && (
        <BarcodeScannerModal
          mode="TEST"
          ctx={ctx}
          onClose={() => setScannerOpen(false)}
          onScan={(code) => {
            const menuMatch = ctx.catalog.find((c) => c.barcode === code || c.id === code);
            const resolved = menuMatch
              ? `Menu: ${menuMatch.name} (${formatPKR(menuMatch.pricePaisa)})`
              : /^ZB-GC-/i.test(code) || /^REK-GC-/i.test(code)
                ? 'Gift card code (redeem at till with its PIN)'
                : 'Raw Barcode Captured';
            setScanHistory((prev) => [{ code, resolved, at: new Date().toLocaleTimeString() }, ...prev]);
            notify(`Decoded ${code} → ${resolved}`);
          }}
        />
      )}
    </div>
  );
};


const PrintTemplatesPanel: React.FC<{
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  notify: (msg: string) => void;
}> = ({ ctx, onRefresh, notify }) => {
  const profile = ctx.enterpriseProfile;
  const [design, setDesign] = useState<'CLASSIC' | 'CENTERED' | 'MINIMAL'>(profile?.receiptTemplateDesign || 'CENTERED');
  const [header, setHeader] = useState(profile?.receiptHeader || '');
  const [footer, setFooter] = useState(profile?.receiptFooter || '');
  const [a4Design, setA4Design] = useState<'CLASSIC' | 'MODERN' | 'MINIMAL'>(profile?.a4TemplateDesign || 'MODERN');
  const [a4Header, setA4Header] = useState(profile?.a4HeaderText || '');
  const [a4Footer, setA4Footer] = useState(profile?.a4FooterText || '');
  const [a4ShowLogo, setA4ShowLogo] = useState(profile?.a4ShowLogo !== false);
  const [a4ShowName, setA4ShowName] = useState(profile?.a4ShowBusinessName !== false);
  const [a4ShowAddress, setA4ShowAddress] = useState(profile?.a4ShowAddressPhone !== false);
  const [a4ShowTaxIds, setA4ShowTaxIds] = useState(profile?.a4ShowNtnStrn === true);
  const [a4Orientation, setA4Orientation] = useState<'PORTRAIT' | 'LANDSCAPE'>(profile?.a4Orientation || 'PORTRAIT');
  const [a4Margin, setA4Margin] = useState(profile?.a4MarginMm || 12);
  const [a4Accent, setA4Accent] = useState(profile?.a4AccentColor || '#047857');
  const [saving, setSaving] = useState(false);
  const a4PreviewSettings = sanitizeA4PrintSettings({
    design: a4Design, headerText: a4Header, footerText: a4Footer,
    showLogo: a4ShowLogo, showBusinessName: a4ShowName, showAddressPhone: a4ShowAddress,
    showNtnStrn: a4ShowTaxIds, orientation: a4Orientation, marginMm: a4Margin, accentColor: a4Accent,
    businessName: ctx.businessProfile?.businessName || profile?.brandName || ctx.branchName,
    logoUrl: ctx.businessProfile?.logoDataUrl || profile?.logoUrl || '',
    address: ctx.businessProfile?.address || profile?.branchAddress || '',
    phone: ctx.businessProfile?.phone || profile?.phone || '',
    ntn: ctx.businessProfile?.ntn || profile?.ntnNumber || '',
    strn: ctx.businessProfile?.strn || profile?.strnNumber || '',
  });
  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/v1/enterprise/business-profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiptTemplateDesign: design, receiptHeader: header, receiptFooter: footer,
          a4TemplateDesign: a4Design, a4HeaderText: a4Header, a4FooterText: a4Footer,
          a4ShowLogo, a4ShowBusinessName: a4ShowName, a4ShowAddressPhone: a4ShowAddress,
          a4ShowNtnStrn: a4ShowTaxIds, a4Orientation, a4MarginMm: a4Margin, a4AccentColor: a4Accent }),
      }).catch(() => null);
      if (res?.ok) {
        const c = await fetch('/api/v1/session/context').catch(() => null);
        if (c?.ok) onRefresh(await c.json());
        notify('Print template saved.');
      } else {
        notify('Could not save print template (admin login required).');
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 min-w-0">
      <h3 className="text-base font-bold text-slate-900">Templates</h3>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {([
          { id: 'CENTERED', label: 'Centered', hint: 'Name and header centered' },
          { id: 'CLASSIC', label: 'Classic', hint: 'Rule lines top and bottom' },
          { id: 'MINIMAL', label: 'Minimal', hint: 'Clean, fewer lines' },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setDesign(t.id)}
            className={`rounded-xl border p-3.5 text-left cursor-pointer transition ${
              design === t.id ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="block text-sm font-bold text-slate-900">{t.label}</span>
            <span className="block text-xs text-slate-500 mt-0.5">{t.hint}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block">
          <span className="block text-xs font-semibold text-slate-700 mb-1">Receipt Header</span>
          <textarea rows={2} value={header} onChange={(e) => setHeader(e.target.value)}
            placeholder="Address, phone, timings"
            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-slate-700 mb-1">Receipt Footer</span>
          <textarea rows={2} value={footer} onChange={(e) => setFooter(e.target.value)}
            placeholder="Thank-you message"
            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
        </label>
      </div>
      <div className="border-t border-slate-100 pt-4 space-y-3">
        <div>
          <h4 className="text-sm font-bold text-slate-900">A4 Document Templates</h4>
          <p className="text-xs text-slate-500 mt-0.5">Reports, statements, proposals, ledgers and every other A4 print use this template.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {([
            { id: 'MODERN', label: 'Modern', hint: 'Accent rule and coloured table header' },
            { id: 'CLASSIC', label: 'Classic', hint: 'Double rule, formal letterhead' },
            { id: 'MINIMAL', label: 'Minimal', hint: 'Clean, light lines only' },
          ] as const).map((t) => (
            <button key={t.id} type="button" onClick={() => setA4Design(t.id)}
              className={`rounded-xl border p-3.5 text-left cursor-pointer transition ${a4Design === t.id ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 hover:bg-slate-50'}`}>
              <span className="block text-sm font-bold text-slate-900">{t.label}</span>
              <span className="block text-xs text-slate-500 mt-0.5">{t.hint}</span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block"><span className="block text-xs font-semibold text-slate-700 mb-1">A4 Header Line</span>
            <textarea rows={2} value={a4Header} onChange={(e) => setA4Header(e.target.value)} placeholder="Timings, website or tagline shown under the name" className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" /></label>
          <label className="block"><span className="block text-xs font-semibold text-slate-700 mb-1">A4 Footer Line</span>
            <textarea rows={2} value={a4Footer} onChange={(e) => setA4Footer(e.target.value)} placeholder="Thank-you note or terms shown at the bottom" className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" /></label>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">
          {([
            ['Logo', a4ShowLogo, setA4ShowLogo],
            ['Business name', a4ShowName, setA4ShowName],
            ['Address & phone', a4ShowAddress, setA4ShowAddress],
            ['NTN / STRN', a4ShowTaxIds, setA4ShowTaxIds],
          ] as const).map(([label, value, setter]) => (
            <label key={label} className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={value} onChange={(e) => setter(e.target.checked)} className="h-4 w-4 accent-emerald-600" /> {label}
            </label>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block"><span className="block text-xs font-semibold text-slate-700 mb-1">Page Orientation</span>
            <select value={a4Orientation} onChange={(e) => setA4Orientation(e.target.value as 'PORTRAIT' | 'LANDSCAPE')} className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm bg-white">
              <option value="PORTRAIT">Portrait</option><option value="LANDSCAPE">Landscape</option>
            </select></label>
          <label className="block"><span className="block text-xs font-semibold text-slate-700 mb-1">Page Margin (mm)</span>
            <input type="number" min={6} max={25} value={a4Margin} onChange={(e) => setA4Margin(Math.max(6, Math.min(25, Number(e.target.value) || 12)))} className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm" /></label>
          <label className="block"><span className="block text-xs font-semibold text-slate-700 mb-1">Accent Colour</span>
            <span className="flex items-center gap-2">
              <input type="color" value={a4Accent} onChange={(e) => setA4Accent(e.target.value)} className="h-10 w-14 border border-slate-300 rounded-lg bg-white cursor-pointer" />
              {['#047857', '#101820', '#1d4ed8', '#b45309', '#be123c'].map((c) => (
                <button key={c} type="button" aria-label={`Accent ${c}`} onClick={() => setA4Accent(c)}
                  className={`h-7 w-7 rounded-full border-2 cursor-pointer ${a4Accent === c ? 'border-slate-900' : 'border-white'}`} style={{ background: c }} />
              ))}
            </span></label>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-2">A4 Preview</p>
          <div className="bg-white rounded-lg shadow-sm px-5 py-4 max-w-2xl mx-auto">
            <div dangerouslySetInnerHTML={{ __html: buildA4LetterheadHtml(a4PreviewSettings, 'Sample Report', 'Statement · This month') }} />
            <table className="w-full text-xs"><thead><tr>
              <th className="text-left px-2 py-1.5 text-white" style={{ background: a4Design === 'MINIMAL' ? '#f1f5f9' : a4Accent, color: a4Design === 'MINIMAL' ? '#0f172a' : '#fff' }}>Item</th>
              <th className="text-right px-2 py-1.5 text-white" style={{ background: a4Design === 'MINIMAL' ? '#f1f5f9' : a4Accent, color: a4Design === 'MINIMAL' ? '#0f172a' : '#fff' }}>Amount</th>
            </tr></thead><tbody>
              <tr className="border-b border-slate-100"><td className="px-2 py-1.5">Sample entry</td><td className="px-2 py-1.5 text-right">PKR 1,000</td></tr>
              <tr><td className="px-2 py-1.5">Sample entry</td><td className="px-2 py-1.5 text-right">PKR 2,500</td></tr>
            </tbody></table>
            <div dangerouslySetInnerHTML={{ __html: buildA4FooterHtml(a4PreviewSettings) }} />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => { setA4PrintSettings(a4PreviewSettings); printA4TableDocument({ title: 'Sample Report', subtitle: 'A4 template test print', columns: [{ label: 'Item' }, { label: 'Amount', align: 'right' }], rows: [['Sample entry', 'PKR 1,000'], ['Sample entry', 'PKR 2,500']], totals: [['Total', 'PKR 3,500']] }); }}
          className="min-h-[42px] px-5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer">
          Test Print A4
        </button>
        <button type="button" disabled={saving} onClick={() => void save()}
          className="min-h-[42px] px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg disabled:opacity-60 cursor-pointer">
          {saving ? 'Saving...' : 'Save Template'}
        </button>
      </div>
    </div>
  );
};
