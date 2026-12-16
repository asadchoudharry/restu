import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck, AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';

interface ProviderReadinessItem {
  id: string;
  providerCategory: string;
  providerCode: string;
  environment: 'SANDBOX' | 'PRODUCTION';
  verificationStatus: 'CONFIG_MISSING' | 'UNVERIFIED' | 'VERIFIED_SANDBOX' | 'VERIFIED_LIVE' | 'FAILED';
  missingFields: string[];
  failureReason?: string;
  authoritativeReceiptRef?: string;
  updatedAt: string;
}

interface ReconFinding {
  code: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  referenceId?: string;
  variancePaisa?: number;
}

interface ReconRun {
  runId: string;
  status: 'BALANCED' | 'VARIANCE_DETECTED' | 'UNBALANCED_LEDGER';
  trialBalanceDebitPaisa: number;
  trialBalanceCreditPaisa: number;
  trialBalanceBalanced: boolean;
  clearing1020ExpectedPaisa: number;
  clearing1020SettledPaisa: number;
  clearing1020VariancePaisa: number;
  aggregator1205VariancePaisa: number;
  fiscalVerifiedCount: number;
  fiscalPendingCount: number;
  fiscalDeadLetterCount: number;
  provisionalFiscalOrderCount: number;
  findings: ReconFinding[];
  createdBy: string;
  createdAt: string;
}

interface Props {
  tenantId: string;
  isReadOnly?: boolean;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const formatPkr = (paisa: number) =>
  `Rs ${(Math.trunc(paisa || 0) / 100).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const badgeClass = (status: string) => {
  if (status === 'VERIFIED_LIVE' || status === 'BALANCED') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  if (status === 'VERIFIED_SANDBOX') return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
  if (status === 'UNVERIFIED' || status === 'VARIANCE_DETECTED') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
};

export const FinancialReconciliationPanel: React.FC<Props> = ({ tenantId, isReadOnly, notify }) => {
  const [runs, setRuns] = useState<ReconRun[]>([]);
  const [paymentProviders, setPaymentProviders] = useState<ProviderReadinessItem[]>([]);
  const [fiscalProvider, setFiscalProvider] = useState<ProviderReadinessItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const headers = { 'x-tenant-id': tenantId };
      const [reconRes, provRes] = await Promise.all([
        fetch('/api/v1/finance/reconciliation?limit=10', { credentials: 'include', headers }),
        fetch('/api/v1/finance/providers/verification', { credentials: 'include', headers }),
      ]);
      if (reconRes.ok) {
        const d = await reconRes.json();
        setRuns(Array.isArray(d.runs) ? d.runs : []);
      }
      if (provRes.ok) {
        const p = await provRes.json();
        setPaymentProviders(Array.isArray(p.paymentProviders) ? p.paymentProviders : []);
        setFiscalProvider(p.fiscalProvider || null);
      }
    } catch {
      notify('Unable to load financial reconciliation status.', 'error');
    } finally {
      setLoading(false);
    }
  }, [tenantId, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRunReconciliation = async () => {
    if (isReadOnly) return;
    setRunning(true);
    try {
      const res = await fetch('/api/v1/finance/reconciliation/run', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reconciliation failed');
      notify(`Reconciliation complete: ${data.run?.status || 'OK'}`, data.run?.status === 'BALANCED' ? 'success' : 'info');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reconciliation failed', 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleRequeueDeadLetters = async () => {
    if (isReadOnly) return;
    try {
      const res = await fetch('/api/v1/finance/fiscal/requeue-dead-letters', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-tenant-id': tenantId },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Fiscal requeue failed');
      notify(`Re-queued ${data.requeuedCount ?? 0} dead-letter fiscal job(s).`, 'success');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Fiscal requeue failed', 'error');
    }
  };

  const latest = runs[0] || null;

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            Financial Reconciliation & Honest Provider Verification
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Audits Trial Balance (Dr = Cr), Account 1020 digital clearing, Account 1205 aggregator receivables, and authoritative payment/fiscal credentials.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 text-xs font-semibold text-slate-200 hover:bg-slate-700 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleRequeueDeadLetters()}
            disabled={isReadOnly}
            className="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 flex items-center gap-1.5 disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Requeue Fiscal Dead-Letters
          </button>
          <button
            type="button"
            onClick={() => void handleRunReconciliation()}
            disabled={isReadOnly || running}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            {running ? 'Running Audit...' : 'Run Reconciliation Audit'}
          </button>
        </div>
      </div>

      {/* Honest Provider Readiness Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
        {paymentProviders.map((p) => (
          <div key={p.providerCode} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-white truncate">{p.providerCode}</span>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${badgeClass(p.verificationStatus)}`}>
                {p.verificationStatus}
              </span>
            </div>
            <div className="text-[11px] text-slate-400">Env: {p.environment}</div>
            {p.missingFields.length > 0 && (
              <div className="text-[10px] text-rose-300">Missing: {p.missingFields.join(', ')}</div>
            )}
            {p.authoritativeReceiptRef && (
              <div className="text-[10px] text-emerald-300 truncate">Ref: {p.authoritativeReceiptRef}</div>
            )}
          </div>
        ))}
        {fiscalProvider && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-white truncate">FISCAL ({fiscalProvider.providerCode})</span>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${badgeClass(fiscalProvider.verificationStatus)}`}>
                {fiscalProvider.verificationStatus}
              </span>
            </div>
            <div className="text-[11px] text-slate-400">Env: {fiscalProvider.environment}</div>
            {fiscalProvider.missingFields.length > 0 && (
              <div className="text-[10px] text-rose-300">Missing: {fiscalProvider.missingFields.join(', ')}</div>
            )}
          </div>
        )}
      </div>

      {/* Latest Reconciliation Summary */}
      {latest ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {latest.status === 'BALANCED' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400" />
              )}
              <span className="text-xs font-bold text-white">Latest Audit: {latest.runId}</span>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${badgeClass(latest.status)}`}>
                {latest.status}
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              {new Date(latest.createdAt).toLocaleString()} · by {latest.createdBy}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg bg-slate-900 p-2.5 border border-slate-800">
              <div className="text-[10px] text-slate-400">Trial Balance (Dr / Cr)</div>
              <div className="font-bold text-white mt-0.5">
                {formatPkr(latest.trialBalanceDebitPaisa)} / {formatPkr(latest.trialBalanceCreditPaisa)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900 p-2.5 border border-slate-800">
              <div className="text-[10px] text-slate-400">Acct 1020 Variance</div>
              <div className="font-bold text-white mt-0.5">{formatPkr(latest.clearing1020VariancePaisa)}</div>
            </div>
            <div className="rounded-lg bg-slate-900 p-2.5 border border-slate-800">
              <div className="text-[10px] text-slate-400">Fiscal Verified / Pending</div>
              <div className="font-bold text-white mt-0.5">
                {latest.fiscalVerifiedCount} / {latest.fiscalPendingCount}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900 p-2.5 border border-slate-800">
              <div className="text-[10px] text-slate-400">Fiscal Dead-Letter / Provisional</div>
              <div className="font-bold text-white mt-0.5">
                {latest.fiscalDeadLetterCount} / {latest.provisionalFiscalOrderCount}
              </div>
            </div>
          </div>

          {latest.findings.length > 0 && (
            <div className="space-y-1.5">
              {latest.findings.map((f, idx) => (
                <div key={`${f.code}-${idx}`} className="text-xs px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 flex items-center justify-between gap-2">
                  <span>
                    <strong className={f.severity === 'CRITICAL' ? 'text-rose-400' : 'text-amber-300'}>[{f.severity}]</strong>{' '}
                    {f.message}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">{f.code}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-800 p-4 text-xs text-slate-400 text-center">
          No reconciliation audit recorded yet. Click <strong>Run Reconciliation Audit</strong> to verify Trial Balance, Account 1020/1205 clearing, and fiscal integrity.
        </div>
      )}
    </div>
  );
};
