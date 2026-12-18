import React, { useState } from 'react';
import { formatPKR } from '../utils/money';
import { getOfflineShiftEvents, syncOfflineShiftEventsToServer } from '../utils/offlineShiftQueue';

interface ReconciliationRow {
  method: 'CARD' | 'RAAST' | 'FOODPANDA' | 'JAZZCASH' | 'EASYPAISA';
  expectedPaisa: number;
  declaredPaisa: number;
  variancePaisa: number;
  commissionPaisa?: number;
  netSettlementPaisa?: number;
  settlementRef?: string;
}

interface DaySummaryPayload {
  businessDate: string;
  branchId: string;
  timezone: string;
  cutoffTime: string;
  state: 'OPEN' | 'PENDING_REVIEW' | 'CLOSED';
  sealedShiftCount: number;
  combinedSealedTotals: {
    grossSalesBeforeRefundPaisa: number;
    refundsTotalPaisa: number;
    netSalesAfterRefundPaisa: number;
    serviceChargePaisa: number;
    cashSalesPaisa: number;
    digitalSalesPaisa: number;
    variancePaisa: number;
  };
  openShiftsDisclosedSeparately: Array<{
    shiftId: string;
    shiftNumber: number;
    cashierName: string;
    drawerName: string;
    status: string;
  }>;
  reviewTasks: Array<{ id: string; shiftNumber: number; status: string; reasons: string[] }>;
}

interface Props {
  shiftId: string;
  onNotify: (tone: 'ok' | 'err', msg: string) => void;
}

export const ShiftReconciliationAndDayPanel: React.FC<Props> = ({ shiftId, onNotify }) => {
  const [method, setMethod] = useState<'CARD' | 'RAAST' | 'FOODPANDA'>('CARD');
  const [declaredRs, setDeclaredRs] = useState('');
  const [commissionRs, setCommissionRs] = useState('');
  const [settlementRef, setSettlementRef] = useState('');
  const [postSettlement, setPostSettlement] = useState(false);
  const [recons, setRecons] = useState<ReconciliationRow[]>([]);
  const [busyRecon, setBusyRecon] = useState(false);

  const [daySummary, setDaySummary] = useState<DaySummaryPayload | null>(null);
  const [loadingDay, setLoadingDay] = useState(false);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const offlinePendingCount = typeof window !== 'undefined' ? getOfflineShiftEvents().length : 0;

  async function handleSaveReconciliation() {
    const declaredPaisa = Math.max(0, Math.round((Number(declaredRs) || 0) * 100));
    const commissionPaisa = method === 'FOODPANDA' ? Math.max(0, Math.round((Number(commissionRs) || 0) * 100)) : undefined;
    setBusyRecon(true);
    try {
      const res = await fetch(`/api/v1/shifts/${encodeURIComponent(shiftId)}/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method,
          declaredPaisa,
          commissionPaisa,
          settlementRef: settlementRef.trim() || undefined,
          postSettlementJournal: method === 'FOODPANDA' && postSettlement,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify('err', data.message || 'Could not save tender reconciliation.');
        return;
      }
      setRecons(data.allReconciliations || []);
      setDeclaredRs('');
      setCommissionRs('');
      setSettlementRef('');
      onNotify('ok', `${method} tender reconciliation saved.`);
    } catch {
      onNotify('err', 'Network error while saving tender reconciliation.');
    } finally {
      setBusyRecon(false);
    }
  }

  async function handleLoadDaySummary() {
    setLoadingDay(true);
    try {
      const res = await fetch('/api/v1/business-days/current/summary');
      const data = await res.json();
      if (!res.ok) {
        onNotify('err', data.message || 'Could not load business-day summary.');
        return;
      }
      setDaySummary(data.summary || null);
    } catch {
      onNotify('err', 'Network error while loading business-day summary.');
    } finally {
      setLoadingDay(false);
    }
  }

  async function handleSyncOfflineEvents() {
    setSyncingOffline(true);
    try {
      const r = await syncOfflineShiftEventsToServer();
      if (!r.ok) {
        onNotify('err', r.error || 'Offline shift sync failed.');
      } else if (r.conflicts > 0) {
        onNotify('err', `Synced ${r.accepted} event(s); ${r.conflicts} conflict(s) require manager review.`);
      } else {
        onNotify('ok', `Offline shift sync complete (${r.accepted} synced, ${r.duplicates} already recorded).`);
      }
    } finally {
      setSyncingOffline(false);
    }
  }

  return (
    <div className="space-y-4 pt-2">
      {/* Non-Cash Tender Reconciliation (Card / Raast / Foodpanda) */}
      <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">Non-Cash Tender Reconciliation</h4>
            <p className="text-xs text-slate-600">
              Reconcile Card terminal batches, Raast transfers, and Foodpanda receivables separately from drawer cash.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as 'CARD' | 'RAAST' | 'FOODPANDA')}
            className="h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
            aria-label="Tender reconciliation method"
          >
            <option value="CARD">Card Terminal</option>
            <option value="RAAST">Raast Instant Payment</option>
            <option value="FOODPANDA">Foodpanda Receivable</option>
          </select>
          <input
            type="number"
            min="0"
            step="1"
            value={declaredRs}
            onChange={(e) => setDeclaredRs(e.target.value)}
            placeholder="Declared total (PKR)"
            className="h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
          />
          <input
            type="text"
            value={settlementRef}
            onChange={(e) => setSettlementRef(e.target.value)}
            placeholder="Batch / Settlement reference"
            className="h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
          />
        </div>
        {method === 'FOODPANDA' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
            <input
              type="number"
              min="0"
              step="1"
              value={commissionRs}
              onChange={(e) => setCommissionRs(e.target.value)}
              placeholder="Foodpanda commission (PKR)"
              className="h-10 px-3 border border-slate-200 rounded-lg text-sm bg-white"
            />
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={postSettlement}
                onChange={(e) => setPostSettlement(e.target.checked)}
              />
              Post receivable settlement clearing journal (no new sales)
            </label>
          </div>
        )}
        <button
          type="button"
          disabled={busyRecon}
          onClick={() => void handleSaveReconciliation()}
          className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer"
        >
          {busyRecon ? 'Saving...' : `Record ${method} Reconciliation`}
        </button>

        {recons.length > 0 && (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white text-xs">
            {recons.map((r) => (
              <div key={r.method} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{r.method}</span>
                <span className="text-slate-600">
                  Expected {formatPKR(r.expectedPaisa)} · Declared {formatPKR(r.declaredPaisa)} ·{' '}
                  <span className={r.variancePaisa === 0 ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                    Variance {formatPKR(r.variancePaisa)}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Multi-Shift Business-Day Summary & Offline Sync Controls */}
      <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">Business-Day Summary &amp; Offline Sync</h4>
            <p className="text-xs text-slate-600">
              Review aggregated sealed shifts for the current business day, open shifts separately, and sync queued offline shift events.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loadingDay}
              onClick={() => void handleLoadDaySummary()}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
            >
              {loadingDay ? 'Loading...' : 'Refresh Day Summary'}
            </button>
            <button
              type="button"
              disabled={syncingOffline}
              onClick={() => void handleSyncOfflineEvents()}
              className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold rounded-lg cursor-pointer"
            >
              {syncingOffline ? 'Syncing...' : `Sync Offline Shift Queue (${offlinePendingCount})`}
            </button>
          </div>
        </div>

        {daySummary && (
          <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-900">
                Business Date: {daySummary.businessDate} ({daySummary.timezone}, cut-off {daySummary.cutoffTime})
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-semibold">
                {daySummary.state}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <div className="text-slate-500">Sealed Shifts</div>
                <div className="font-bold text-slate-900">{daySummary.sealedShiftCount}</div>
              </div>
              <div>
                <div className="text-slate-500">Combined Gross</div>
                <div className="font-bold text-slate-900">{formatPKR(daySummary.combinedSealedTotals.grossSalesBeforeRefundPaisa)}</div>
              </div>
              <div>
                <div className="text-slate-500">Combined Net</div>
                <div className="font-bold text-emerald-700">{formatPKR(daySummary.combinedSealedTotals.netSalesAfterRefundPaisa)}</div>
              </div>
              <div>
                <div className="text-slate-500">Open Shifts (Separate)</div>
                <div className="font-bold text-amber-700">{daySummary.openShiftsDisclosedSeparately.length}</div>
              </div>
            </div>
            {daySummary.reviewTasks.length > 0 && (
              <div className="border-t border-amber-200 pt-2 text-amber-900">
                <div className="font-semibold">Pending Cut-Off Review Tasks:</div>
                {daySummary.reviewTasks.map((t) => (
                  <div key={t.id}>Shift #{t.shiftNumber}: {t.reasons.join(' | ')}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
