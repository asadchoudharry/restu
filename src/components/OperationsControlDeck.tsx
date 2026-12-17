import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Upload,
  FileCheck2,
  Lock,
  Package,
  Printer,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { TenantWorkspacesOnboardingPanel } from './TenantWorkspacesOnboardingPanel.tsx';
import { OperationalIntelligencePanel } from './OperationalIntelligencePanel.tsx';
import { GatedDifferentiatorsPanel } from './GatedDifferentiatorsPanel.tsx';

interface OperationsControlDeckProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

export const OperationsControlDeck: React.FC<OperationsControlDeckProps> = ({ ctx, onRefresh }) => {
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [deckTab, setDeckTab] = useState<'OPERATIONS' | 'WORKSPACES' | 'INTELLIGENCE' | 'GATED'>('OPERATIONS');

  // Accounting Period Lock & Journal Reversal
  const [lockDate, setLockDate] = useState(ctx.accountingPeriodLockDate || new Date().toISOString().slice(0, 10));
  const [activeLockDate, setActiveLockDate] = useState<string | null>(ctx.accountingPeriodLockDate || null);

  // Inventory Alerts, FEFO Batches & PO GRN
  const [lowStockAlerts, setLowStockAlerts] = useState<{ ingredientId: string; name: string; severity: string; stockQty: number; reorderLevel: number }[]>([]);
  const [fefoAlerts, setFefoAlerts] = useState<{ id: string; ingredientName: string; lotNumber: string; remainingQty: number; expiryDate: string }[]>([]);
  const [batchIngId, setBatchIngId] = useState(ctx.ingredients[0]?.id || '');
  const [batchLot, setBatchLot] = useState(`LOT-${Date.now().toString().slice(-4)}`);
  const [batchQty, setBatchQty] = useState('');
  const [batchExpiry, setBatchExpiry] = useState(new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10));
  const [allocQty, setAllocQty] = useState('');
  const [poReceiveId, setPoReceiveId] = useState('');

  // Warehouse Kitchen Variance & Vendor Contracts
  const [varIngId, setVarIngId] = useState(ctx.ingredients[0]?.id || '');
  const [varOpening, setVarOpening] = useState('');
  const [varIssued, setVarIssued] = useState('');
  const [varWastage, setVarWastage] = useState('');
  const [varTheoretical, setVarTheoretical] = useState('');
  const [varClosing, setVarClosing] = useState('');
  const [varianceResult, setVarianceResult] = useState<{ totalUnexplainedVariancePaisa: number; rows: { ingredientName: string; unexplainedVarianceQty: number; varianceValuePaisa: number }[] } | null>(null);
  const [vcSupplier, setVcSupplier] = useState('');
  const [vcIngId, setVcIngId] = useState(ctx.ingredients[0]?.id || '');
  const [vcRatePkr, setVcRatePkr] = useState('');
  const [vcValidUntil, setVcValidUntil] = useState(new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10));

  // Hardware Print Spooler, Scale/EAN-13 Parser & Diagnostics
  const [printJobs, setPrintJobs] = useState<{ id: string; printerTarget: string; jobType: string; status: string; retryCount: number; lastError?: string }[]>([]);
  const [scaleRawInput, setScaleRawInput] = useState('');
  const [scaleResult, setScaleResult] = useState<string>('');
  const [hwDiag, setHwDiag] = useState<{ status: string; spoolerFailedJobs?: number; activePrinters?: number } | null>(null);

  // Disaster Recovery: 1-Click Backup & SHA-256 Verified Restore
  const [lastBackupInfo, setLastBackupInfo] = useState<{ checksumSha256: string; exportedAt: string; orders: number; catalog: number } | null>(null);
  const [pendingRestorePayload, setPendingRestorePayload] = useState<Record<string, unknown> | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<{ ok: boolean; message: string; checksumSha256?: string } | null>(null);

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const refreshContext = useCallback(async () => {
    const r = await fetch('/api/v1/session/context');
    if (r.ok) onRefresh((await r.json()) as SystemContextPayload);
  }, [onRefresh]);

  const loadAll = useCallback(async () => {
    try {
      const [lockRes, alertRes, fefoRes, pqRes, diagRes] = await Promise.all([
        fetch('/api/v1/accounting/period-lock'),
        fetch('/api/v1/inventory/alerts'),
        fetch('/api/v1/inventory/batches/fefo-alerts'),
        fetch('/api/v1/hardware/print-queue'),
        fetch('/api/v1/hardware/diagnostics'),
      ]);
      if (lockRes.ok) {
        const d = (await lockRes.json()) as { lockedThroughDate: string | null };
        setActiveLockDate(d.lockedThroughDate);
        if (d.lockedThroughDate) setLockDate(d.lockedThroughDate);
      }
      if (alertRes.ok) {
        const d = (await alertRes.json()) as { alerts?: typeof lowStockAlerts };
        setLowStockAlerts(d.alerts || []);
      }
      if (fefoRes.ok) {
        const d = (await fefoRes.json()) as { expiringSoon?: typeof fefoAlerts; batches?: typeof fefoAlerts };
        setFefoAlerts(d.expiringSoon || d.batches || []);
      }
      if (pqRes.ok) {
        const d = (await pqRes.json()) as { jobs?: typeof printJobs };
        setPrintJobs(d.jobs || []);
      }
      if (diagRes.ok) {
        setHwDiag(await diagRes.json());
      }
    } catch {
      // ignore transient load failures
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSetPeriodLock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/accounting/period-lock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lockedThroughDate: lockDate }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else {
        setActiveLockDate(data.lockedThroughDate);
        notify('ok', `Accounting period locked through ${data.lockedThroughDate}.`);
        await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReverseJournal = async (journalId: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/accounting/journals/${encodeURIComponent(journalId)}/reverse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Authorized owner reversal from Ops Control Deck' }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error || 'Reversal blocked.');
      else {
        notify('ok', `Posted immutable reversing journal ${data.reversingJournal?.id || ''}.`);
        await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddFefoBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/inventory/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ingredientId: batchIngId,
          lotNumber: batchLot,
          qty: Number(batchQty) || 1,
          expiryDate: batchExpiry,
        }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else {
        notify('ok', `Logged FEFO batch ${batchLot} (expires ${batchExpiry}).`);
        setBatchLot(`LOT-${Date.now().toString().slice(-4)}`);
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAllocateFefo = async () => {
    setBusy(true);
    try {
      const r = await fetch('/api/v1/inventory/batches/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ingredientId: batchIngId, qtyNeeded: Number(allocQty) || 1 }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else {
        notify('ok', `FEFO allocated ${data.allocatedQty ?? allocQty} unit(s) from earliest-expiring lots.`);
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReceivePoGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poReceiveId.trim()) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/inventory/po/${encodeURIComponent(poReceiveId.trim())}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentMode: 'AP' }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else {
        notify('ok', `GRN ${data.grnNumber} posted (Journal ${data.journalId}).`);
        setPoReceiveId('');
        await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleKitchenVariance = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/warehouses/kitchen-variance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: [
            {
              ingredientId: varIngId,
              openingQty: Number(varOpening) || 0,
              issuedFromMainQty: Number(varIssued) || 0,
              closingCountQty: Number(varClosing) || 0,
              loggedWastageQty: Number(varWastage) || 0,
              theoreticalPosQty: Number(varTheoretical) || 0,
            },
          ],
        }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else {
        setVarianceResult(data);
        notify('ok', 'Calculated kitchen theoretical vs actual variance.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveVendorContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/warehouses/vendor-contracts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierName: vcSupplier,
          ingredientId: vcIngId,
          contractedRatePaisa: Math.round((Number(vcRatePkr) || 0) * 100),
          maxVariancePct: 5,
          validUntil: vcValidUntil,
        }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else notify('ok', `Saved vendor rate contract for ${data.contract.supplierName}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleEnqueueTestPrint = async () => {
    setBusy(true);
    try {
      const r = await fetch('/api/v1/hardware/print-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          printerTarget: 'COUNTER-80MM-LAN',
          jobType: 'RECEIPT',
          payloadText: `ZILL BILL TEST SLIP · ${new Date().toLocaleTimeString()}`,
        }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else {
        notify('ok', `Spooler job ${data.job?.id || ''} queued (${data.job?.status || 'OK'}).`);
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRetryPrintJob = async (jobId: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/hardware/print-queue/${encodeURIComponent(jobId)}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else {
        notify('ok', `Retried print job ${jobId} -> ${data.job?.status}.`);
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleParseScale = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/hardware/scale-parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawInput: scaleRawInput }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else setScaleResult(JSON.stringify(data));
    } finally {
      setBusy(false);
    }
  };

  const handleReprintOrder = async (orderId: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/orders/${encodeURIComponent(orderId)}/reprint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Customer duplicate copy request' }),
      });
      const data = await r.json();
      if (!r.ok) notify('err', data.message || data.error);
      else {
        notify('ok', `Audited DUPLICATE COPY #${data.reprintCount} logged for order ${data.order?.orderNumber || orderId}.`);
        await refreshContext();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportBackup = async () => {
    setBusy(true);
    try {
      const r = await fetch('/api/v1/enterprise/backup/export');
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Backup export failed.');
        return;
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zillbill-backup-${data.tenantId || 'branch'}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setLastBackupInfo({
        checksumSha256: data.checksumSha256,
        exportedAt: data.exportedAt,
        orders: data.counts?.orders ?? 0,
        catalog: data.counts?.catalog ?? 0,
      });
      notify('ok', `Verified SHA-256 backup downloaded (${String(data.checksumSha256 || '').slice(0, 12)}…).`);
    } finally {
      setBusy(false);
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const r = await fetch('/api/v1/enterprise/backup/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const data = await r.json();
      if (!r.ok) {
        setPendingRestorePayload(null);
        setVerifyStatus({ ok: false, message: data.message || data.error || 'Checksum verification failed.' });
        notify('err', data.message || data.error || 'Backup file failed SHA-256 verification.');
      } else {
        setPendingRestorePayload(parsed);
        setVerifyStatus({
          ok: true,
          message: `SHA-256 Verified · ${data.branchName || 'Branch'} (${data.exportedAt || ''})`,
          checksumSha256: data.checksumSha256,
        });
        notify('ok', 'Backup file passed SHA-256 integrity verification. Ready to restore.');
      }
    } catch {
      setPendingRestorePayload(null);
      setVerifyStatus({ ok: false, message: 'Invalid JSON backup file.' });
      notify('err', 'Could not parse selected JSON backup file.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreVerifiedBackup = async () => {
    if (!pendingRestorePayload) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/enterprise/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pendingRestorePayload),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Backup restore rejected.');
      } else {
        notify('ok', `Restored verified snapshot (${data.restoredKeys?.length ?? 0} modules) successfully.`);
        setPendingRestorePayload(null);
        await refreshContext();
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        <button
          type="button"
          onClick={() => setDeckTab('OPERATIONS')}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
            deckTab === 'OPERATIONS' ? 'bg-[#101820] text-[#C8F546]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Operations Controls
        </button>
        <button
          type="button"
          onClick={() => setDeckTab('WORKSPACES')}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
            deckTab === 'WORKSPACES' ? 'bg-[#101820] text-[#C8F546]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Role Workspaces & Onboarding
        </button>
        <button
          type="button"
          onClick={() => setDeckTab('INTELLIGENCE')}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
            deckTab === 'INTELLIGENCE' ? 'bg-[#101820] text-[#C8F546]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Operational Intelligence
        </button>
        <button
          type="button"
          onClick={() => setDeckTab('GATED')}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
            deckTab === 'GATED' ? 'bg-[#101820] text-[#C8F546]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Optional Capabilities
        </button>
      </div>

      {deckTab === 'WORKSPACES' ? (
        <TenantWorkspacesOnboardingPanel />
      ) : deckTab === 'INTELLIGENCE' ? (
        <OperationalIntelligencePanel ctx={ctx} />
      ) : deckTab === 'GATED' ? (
        <GatedDifferentiatorsPanel />
      ) : (
        <>
      {toast && (
        <div className={`px-4 py-3 rounded-xl text-xs font-semibold flex items-center gap-2 border ${toast.kind === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
          {toast.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertTriangle className="w-4 h-4 text-rose-600" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Row 1: Accounting Period Lock + Immutable Journal Reversal + Audited Duplicate Receipt Reprint */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-slate-900">Accounting Period Lock &amp; Journal Reversal</h2>
            </div>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
              Lock: {activeLockDate || 'UNLOCKED'}
            </span>
          </div>
          <form onSubmit={handleSetPeriodLock} className="flex gap-2">
            <input type="date" value={lockDate} onChange={(e) => setLockDate(e.target.value)} className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
            <button disabled={busy} type="submit" className="px-3.5 py-1.5 rounded-lg bg-slate-950 text-white text-xs font-bold cursor-pointer">
              Lock Period
            </button>
          </form>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {ctx.journals.length === 0 && (
              <p className="text-xs text-slate-500">No journal entries recorded yet.</p>
            )}
            {ctx.journals.slice(0, 6).map((j) => (
              <div key={j.id} className="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 truncate">{j.ref} · {j.description}</p>
                  <p className="text-[11px] text-slate-500">{j.createdAt.slice(0, 10)} {j.reversedByJournalId ? `· Reversed by ${j.reversedByJournalId}` : ''}</p>
                </div>
                {!j.reversedByJournalId && (
                  <button type="button" disabled={busy} onClick={() => void handleReverseJournal(j.id)} className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0">
                    <RotateCcw className="w-3 h-3" /> Reverse
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-bold text-slate-900">Audited Duplicate Receipt Reprint (Recent Orders)</h2>
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {ctx.orders.length === 0 && (
              <p className="text-xs text-slate-500">No orders yet — recent bills will appear here for duplicate reprint.</p>
            )}
            {ctx.orders.slice(0, 6).map((o) => (
              <div key={o.id} className="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-bold text-slate-900">{o.orderNumber} · {formatPKR(o.totalPaisa)}</p>
                  <p className="text-[11px] text-slate-500">{o.channel} · Reprints: {o.reprintCount ?? 0}</p>
                </div>
                <button type="button" disabled={busy} onClick={() => void handleReprintOrder(o.id)} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold cursor-pointer">
                  Reprint Copy
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 2: FEFO Batches, Low-Stock Alerts & PO GRN Receive */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <form onSubmit={handleAddFefoBatch} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-bold text-slate-900">FEFO Expiry Batches</h2>
          </div>
          <select value={batchIngId} onChange={(e) => setBatchIngId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white">
            {ctx.ingredients.length === 0 && <option value="">No ingredients yet — add inventory first</option>}
            {ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input value={batchLot} onChange={(e) => setBatchLot(e.target.value)} placeholder="Lot #" className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
            <input type="number" step="0.5" value={batchQty} onChange={(e) => setBatchQty(e.target.value)} placeholder="Qty" className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
          </div>
          <input type="date" value={batchExpiry} onChange={(e) => setBatchExpiry(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
          <div className="flex gap-2">
            <button disabled={busy} type="submit" className="flex-1 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer">Add FEFO Lot</button>
            <button disabled={busy} type="button" onClick={() => void handleAllocateFefo()} className="flex-1 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">Allocate ({allocQty})</button>
          </div>
          <input type="number" step="0.5" value={allocQty} onChange={(e) => setAllocQty(e.target.value)} placeholder="Allocate qty" className="w-full rounded-lg border border-slate-200 px-2.5 py-1 text-[11px]" />
          {fefoAlerts.length > 0 && <p className="text-[11px] text-amber-700 font-semibold">Tracked FEFO Lots: {fefoAlerts.length}</p>}
        </form>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-bold text-slate-900">PO GRN Receive &amp; Low-Stock Alerts</h2>
          </div>
          <form onSubmit={handleReceivePoGrn} className="flex gap-2">
            <input value={poReceiveId} onChange={(e) => setPoReceiveId(e.target.value)} placeholder="Purchase order ID" className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
            <button disabled={busy} type="submit" className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer">Receive GRN</button>
          </form>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {lowStockAlerts.length === 0 ? (
              <p className="text-xs text-slate-500">
                {ctx.ingredients.length === 0
                  ? 'No ingredients on record yet — low-stock alerts appear once inventory is added.'
                  : 'All ingredients above reorder threshold.'}
              </p>
            ) : (
              lowStockAlerts.slice(0, 5).map((a) => (
                <div key={a.ingredientId} className="text-xs px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 flex justify-between">
                  <span className="font-semibold text-amber-950">{a.name}</span>
                  <span className="font-bold text-amber-800">{a.severity} ({a.stockQty})</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-bold text-slate-900">Kitchen Variance &amp; Vendor Rate Contracts</h2>
          </div>
          <form onSubmit={handleKitchenVariance} className="grid grid-cols-3 gap-1.5">
            <select value={varIngId} onChange={(e) => setVarIngId(e.target.value)} className="col-span-3 rounded-lg border border-slate-300 px-2 py-1 text-xs bg-white">
              {ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <input type="number" value={varOpening} onChange={(e) => setVarOpening(e.target.value)} placeholder="Opening qty" className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
            <input type="number" value={varIssued} onChange={(e) => setVarIssued(e.target.value)} placeholder="Issued from main" className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
            <input type="number" value={varWastage} onChange={(e) => setVarWastage(e.target.value)} placeholder="Logged wastage" className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
            <input type="number" value={varTheoretical} onChange={(e) => setVarTheoretical(e.target.value)} placeholder="POS theoretical" className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
            <input type="number" value={varClosing} onChange={(e) => setVarClosing(e.target.value)} placeholder="Closing count" className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
            <button disabled={busy || !varIngId} type="submit" className="rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50">Audit</button>
          </form>
          {varianceResult && (
            <p className="text-[11px] font-semibold text-rose-700">
              Unexplained Variance Value: {formatPKR(varianceResult.totalUnexplainedVariancePaisa)}
            </p>
          )}
          <form onSubmit={handleSaveVendorContract} className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100">
            <input value={vcSupplier} onChange={(e) => setVcSupplier(e.target.value)} placeholder="Supplier name" className="col-span-2 rounded-lg border border-slate-300 px-2 py-1 text-xs" />
            <select value={vcIngId} onChange={(e) => setVcIngId(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs bg-white">
              {ctx.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <input type="number" value={vcRatePkr} onChange={(e) => setVcRatePkr(e.target.value)} placeholder="Contracted rate (PKR)" className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
            <input type="date" value={vcValidUntil} onChange={(e) => setVcValidUntil(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs" />
            <button disabled={busy} type="submit" className="rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer">Lock Rate</button>
          </form>
        </div>
      </div>

      {/* Row 3: Hardware Print Spooler, Weighing Scale/EAN-13 Parser & Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-slate-900">Hardware Print Spooler &amp; Diagnostics</h2>
            </div>
            <button type="button" disabled={busy} onClick={() => void handleEnqueueTestPrint()} className="px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">
              + Test Spooler Job
            </button>
          </div>
          {hwDiag && (
            <p className="text-xs text-slate-600">
              Diagnostics Status: <strong className="text-emerald-700">{hwDiag.status || 'HEALTHY'}</strong> · Spooler Jobs: <strong>{printJobs.length}</strong>
            </p>
          )}
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {printJobs.length === 0 && (
              <p className="text-xs text-slate-500">No print spooler jobs recorded yet.</p>
            )}
            {printJobs.map((job) => (
              <div key={job.id} className="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-slate-900">{job.printerTarget} · {job.jobType}</p>
                  <p className="text-[11px] text-slate-500">Status: {job.status} · Retries: {job.retryCount}</p>
                </div>
                {(job.status === 'FAILED' || job.status === 'DEAD_LETTER') && (
                  <button type="button" disabled={busy} onClick={() => void handleRetryPrintJob(job.id)} className="px-2.5 py-1 rounded-lg bg-amber-500 text-white font-semibold inline-flex items-center gap-1 cursor-pointer">
                    <RefreshCw className="w-3 h-3" /> Retry
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={handleParseScale} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-bold text-slate-900">RS-232 Weighing Scale &amp; EAN-13 Barcode Parser</h2>
          </div>
          <p className="text-xs text-slate-500">Test live serial scale frames (e.g. <code>ST,GS,+  1.250kg</code>) or variable-weight EAN-13 barcodes.</p>
          <div className="flex gap-2">
            <input value={scaleRawInput} onChange={(e) => setScaleRawInput(e.target.value)} placeholder="Paste a scale frame or scan a barcode" className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono" />
            <button disabled={busy} type="submit" className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer">Parse</button>
          </div>
          {scaleResult && (
            <pre className="p-2.5 rounded-xl bg-slate-900 text-emerald-300 text-[11px] font-mono overflow-x-auto">{scaleResult}</pre>
          )}
        </form>
      </div>

      {/* Row 4: Disaster Recovery — 1-Click Backup & SHA-256 Verified Restore */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Disaster Recovery — 1-Click Backup &amp; SHA-256 Verified Restore</h2>
              <p className="text-xs text-slate-500">
                Export sanitized branch snapshots (PIN hashes automatically stripped) signed with SHA-256 tamper protection.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportBackup()}
            className="px-4 py-2 rounded-xl bg-slate-950 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            1-Click Download Verified Backup (.json)
          </button>
        </div>

        {lastBackupInfo && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              Last Export: <strong>{lastBackupInfo.catalog}</strong> menu items · <strong>{lastBackupInfo.orders}</strong> orders
            </span>
            <span className="font-mono text-[11px] text-emerald-800">
              SHA-256: {lastBackupInfo.checksumSha256.slice(0, 20)}…
            </span>
          </div>
        )}

        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-slate-600" />
            <span>Select Backup JSON to Verify SHA-256</span>
            <input type="file" accept=".json,application/json" onChange={handleSelectBackupFile} className="hidden" />
          </label>

          {verifyStatus && (
            <div className={`flex-1 px-3 py-2 rounded-xl text-xs font-semibold border ${verifyStatus.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
              {verifyStatus.message}
            </div>
          )}

          {pendingRestorePayload && verifyStatus?.ok && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRestoreVerifiedBackup()}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shrink-0"
            >
              Restore Verified Snapshot
            </button>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
};
