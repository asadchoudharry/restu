import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Cpu,
  HardDrive,
  Printer,
  RotateCcw,
  Scale,
  ScanBarcode,
  Usb,
  Wallet,
  X,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { hardwareHub, useHardwareHub, type EscPosJob } from '../lib/hardware-hub.ts';
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { formatPKR } from '../utils/money.ts';

interface HardwareHubViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

export const HardwareHubView: React.FC<HardwareHubViewProps> = ({ ctx, onRefresh }) => {
  const hw = useHardwareHub();
  const [toast, setToast] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanHistory, setScanHistory] = useState<Array<{ code: string; resolved: string; at: string }>>([]);
  const [selectedJob, setSelectedJob] = useState<EscPosJob | null>(null);
  const [inspectHex, setInspectHex] = useState(false);
  const [scaleDishId, setScaleDishId] = useState<string>(ctx.catalog[0]?.id || '');

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const selectedScaleDish = useMemo(
    () => ctx.catalog.find((c) => c.id === scaleDishId) || ctx.catalog[0],
    [ctx.catalog, scaleDishId]
  );

  const targetGrams = selectedScaleDish?.platingSpec?.targetGrams || 250;
  const toleranceGrams = selectedScaleDish?.platingSpec?.toleranceGrams || 15;
  const netGrams = Math.max(0, hw.scaleRawGrams - hw.scaleTareOffsetGrams);
  const deltaGrams = netGrams - targetGrams;
  const scaleStatus: 'IN_SPEC' | 'UNDER' | 'OVER' =
    Math.abs(deltaGrams) <= toleranceGrams ? 'IN_SPEC' : deltaGrams < 0 ? 'UNDER' : 'OVER';

  const latestPaidOrder = useMemo(
    () => ctx.orders.find((o) => o.status === 'PAID') || ctx.orders[0] || null,
    [ctx.orders]
  );

  const activePreviewJob = selectedJob || hw.lastPreviewJob || hw.jobs[0] || null;

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-3 bg-emerald-900 text-white text-xs font-semibold rounded-lg shadow-lg flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Hardware Peripheral Hub &amp; Laptop Simulator
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Direct browser WebUSB, Web Serial &amp; Camera APIs for {ctx.branchName} — seamless virtual fallbacks on laptops without POS gear
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono-tabular text-slate-600">
            <span>WebUSB: {hardwareHub.isWebUsbSupported() ? 'Supported' : 'Simulator'}</span>
            <span className="opacity-35">·</span>
            <span>Web Serial: {hardwareHub.isWebSerialSupported() ? 'Supported' : 'Simulator'}</span>
          </div>
        </div>

        {/* 4-Device Core Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Device 1: ESC/POS Thermal Printer */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                    <Printer className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">ESC/POS Thermal Printer</h3>
                    <p className="text-xs text-slate-500">{hw.printerDeviceName}</p>
                  </div>
                </div>
                <span
                  className={`text-xs font-bold inline-flex items-center gap-1.5 ${
                    hw.printerTransport === 'SIMULATOR' ? 'text-blue-700' : 'text-emerald-700'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      hw.printerTransport === 'SIMULATOR' ? 'bg-blue-600' : 'bg-emerald-500'
                    }`}
                  />
                  {hw.printerTransport}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <span className="text-xs font-medium text-slate-600">Thermal Roll Width</span>
                <div className="flex p-0.5 bg-slate-100 rounded-md text-xs font-semibold">
                  {(['80mm', '58mm'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => hardwareHub.setPaperWidth(w)}
                      className={`px-2.5 py-1 rounded cursor-pointer ${
                        hw.printerPaperWidth === w ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {w} ({w === '80mm' ? '42 col' : '32 col'})
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await hardwareHub.connectUsbPrinter();
                    notify(res.message);
                  }}
                  className="h-9 px-2.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Usb className="w-3.5 h-3.5" />
                  <span>WebUSB</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await hardwareHub.connectSerialPrinter();
                    notify(res.message);
                  }}
                  className="h-9 px-2.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Cpu className="w-3.5 h-3.5" />
                  <span>Web Serial</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    hardwareHub.switchPrinterToSimulator();
                    notify('Switched thermal printer to Virtual 80mm/58mm Tape Simulator.');
                  }}
                  className={`h-9 px-2.5 border rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    hw.printerTransport === 'SIMULATOR'
                      ? 'bg-blue-50 border-blue-200 text-blue-800'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>Simulator</span>
                </button>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const job = await hardwareHub.printTestSlip(ctx.branchName);
                    setSelectedJob(job);
                    notify(`Sent ${job.byteLength} ESC/POS bytes (${job.transport}).`);
                  }}
                  className="flex-1 h-10 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Print ESC/POS Self-Test
                </button>
                {latestPaidOrder && (
                  <button
                    type="button"
                    onClick={async () => {
                      const job = await hardwareHub.printOrderReceipt(latestPaidOrder, ctx.branchName, {
                        openSimulatorPreview: true,
                      });
                      setSelectedJob(job);
                      notify(`Printed ${latestPaidOrder.orderNumber} via ${job.transport} (${job.byteLength} bytes).`);
                    }}
                    className="flex-1 h-10 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Print Last Order ({latestPaidOrder.orderNumber})
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Device 2: RJ11 Cash Drawer Kick */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Wallet className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">RJ11 Cash Drawer Kick</h3>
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
                // Refresh context to reflect new audit log entry
                const ctxRes = await fetch('/api/v1/session/context');
                if (ctxRes.ok) onRefresh(await ctxRes.json());
                notify(`Cash drawer kicked via ${transport} — audited with CCTV bookmark.`);
              }}
              className="w-full h-10 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Kick Cash Drawer Now (Audited)
            </button>
          </div>

          {/* Device 3: Camera Barcode & QR Scanner */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                    <ScanBarcode className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Camera Barcode &amp; QR Scanner</h3>
                    <p className="text-xs text-slate-500">
                      Live in Till POS (SKU + Gift Cards) &amp; Inventory GRN Receiving
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-emerald-700">Ready</span>
              </div>

              {scanHistory.length === 0 ? (
                <p className="text-xs text-slate-500 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  Test scanning EAN-13 menu items, Gift Card QR codes, or supplier lot barcodes using your laptop camera or 1-click simulator deck.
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
              <span>Launch Camera / Simulator Scanner</span>
            </button>
          </div>

          {/* Device 4: Web Serial Kitchen Portion Scale */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
                    <Scale className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Kitchen Portion Scale (RS-232)</h3>
                    <p className="text-xs text-slate-500">{hw.scaleDeviceName}</p>
                  </div>
                </div>
                <span
                  className={`text-xs font-bold ${
                    scaleStatus === 'IN_SPEC'
                      ? 'text-emerald-700'
                      : scaleStatus === 'OVER'
                      ? 'text-rose-700'
                      : 'text-amber-700'
                  }`}
                >
                  {scaleStatus === 'IN_SPEC'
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
                    onChange={(e) => hardwareHub.setSimulatedScaleGrams(Number(e.target.value))}
                    className="flex-1 accent-emerald-600 cursor-pointer"
                  />
                  <span className="text-[11px] font-mono-tabular text-slate-500 w-10 text-right">
                    {hw.scaleRawGrams}g
                  </span>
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
                Connect Serial Scale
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

        {/* Bottom Split: Virtual 80mm/58mm Thermal Tape Inspector + Command Queue Log */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left 7 cols: Live Thermal Tape & Raw ESC/POS Hex Dump */}
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Virtual ESC/POS Thermal Tape &amp; Byte Inspector
                </h3>
                <p className="text-xs text-slate-500">
                  {activePreviewJob
                    ? `${activePreviewJob.title} · ${activePreviewJob.byteLength} bytes via ${activePreviewJob.transport}`
                    : 'Print a receipt or self-test slip to inspect rendered thermal output & raw ESC/POS bytes'}
                </p>
              </div>
              {activePreviewJob && (
                <button
                  type="button"
                  onClick={() => setInspectHex((v) => !v)}
                  className="h-8 px-3 border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{inspectHex ? 'Show Tape Preview' : 'Inspect Raw Hex'}</span>
                </button>
              )}
            </div>

            {activePreviewJob ? (
              <div className="mt-4 bg-slate-950 rounded-xl p-5 flex justify-center overflow-x-auto">
                {inspectHex ? (
                  <pre className="text-[11px] font-mono-tabular text-emerald-400 leading-relaxed whitespace-pre w-full">
                    {activePreviewJob.hexDump}
                  </pre>
                ) : (
                  <pre
                    className={`bg-white text-slate-900 p-4 rounded shadow-sm font-mono-tabular text-[11px] leading-relaxed whitespace-pre ${
                      activePreviewJob.width === '58mm' ? 'min-w-[260px]' : 'min-w-[330px]'
                    }`}
                  >
                    {activePreviewJob.textPreview}
                  </pre>
                )}
              </div>
            ) : (
              <div className="mt-4 py-12 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                No ESC/POS jobs yet in this session. Click <strong>Print ESC/POS Self-Test</strong> above.
              </div>
            )}
          </div>

          {/* Right 5 cols: Recent Peripheral Command Log */}
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Peripheral Command Log ({hw.jobs.length})</h3>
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
      </div>

      {scannerOpen && (
        <BarcodeScannerModal
          mode="TEST"
          ctx={ctx}
          onClose={() => setScannerOpen(false)}
          onScan={(code) => {
            const menuMatch = ctx.catalog.find((c) => c.barcode === code || c.id === code);
            const gcMatch = ctx.giftCards.find((g) => g.code.toUpperCase() === code.toUpperCase());
            const resolved = menuMatch
              ? `Menu: ${menuMatch.name} (${formatPKR(menuMatch.pricePaisa)})`
              : gcMatch
              ? `Gift Card: ${gcMatch.issuedTo} (${formatPKR(gcMatch.balancePaisa)})`
              : 'Raw Barcode Captured';
            setScanHistory((prev) => [{ code, resolved, at: new Date().toLocaleTimeString() }, ...prev]);
            notify(`Decoded ${code} → ${resolved}`);
          }}
        />
      )}
    </div>
  );
};
