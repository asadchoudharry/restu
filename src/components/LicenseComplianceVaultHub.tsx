import React, { useEffect, useState } from 'react';
import {
  FileCheck2,
  RefreshCw,
  Plus,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  CreditCard,
  Printer,
} from 'lucide-react';
import { printA4TableDocument } from '../utils/printDocument.ts';
import type { SystemContextPayload } from '../types/rektrs.ts';

type RegulatoryAuthority = 'PFA' | 'PRA_FBR' | 'CIVIL_DEFENCE_FIRE' | 'MUNICIPAL_TRADE' | 'BOILER_GAS';

interface EnrichedLicense {
  id: string;
  authority: RegulatoryAuthority;
  licenseTitle: string;
  licenseNumber: string;
  branchId: string;
  branchName: string;
  issuedDate: string;
  expiryDate: string;
  renewalFeePaisa: number;
  status: 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED';
  daysRemaining: number;
  lastRenewalJournalId?: string;
}

interface InspectionItem {
  id: string;
  authority: RegulatoryAuthority;
  title: string;
  critical: boolean;
  completed: boolean;
}

interface OverviewPayload {
  kpis: {
    totalLicenses: number;
    activeCount: number;
    expiringSoonCount: number;
    expiredCount: number;
    inspectionReadinessPct: number;
  };
  licenses: EnrichedLicense[];
  checklist: InspectionItem[];
  branches: Array<{ id: string; branchCode: string; branchName: string }>;
}

const AUTHORITIES: Array<{ code: RegulatoryAuthority; label: string }> = [
  { code: 'PFA', label: 'Punjab / Provincial Food Authority (PFA)' },
  { code: 'PRA_FBR', label: 'PRA / FBR Tax Registration' },
  { code: 'CIVIL_DEFENCE_FIRE', label: 'Civil Defence Fire Safety NOC' },
  { code: 'MUNICIPAL_TRADE', label: 'Municipal Trade License' },
  { code: 'BOILER_GAS', label: 'Boiler & LPG Gas Safety' },
];

function formatPkr(paisa: number): string {
  return `PKR ${Math.round(paisa / 100).toLocaleString('en-PK')}`;
}

export const LicenseComplianceVaultHub: React.FC<{ ctx: SystemContextPayload }> = () => {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [showAdd, setShowAdd] = useState(false);
  const [authority, setAuthority] = useState<RegulatoryAuthority>('PFA');
  const [branchId, setBranchId] = useState('branch-main');
  const [licenseTitle, setLicenseTitle] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState(() =>
    new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10)
  );
  const [feePkr, setFeePkr] = useState(15000);

  const fetchOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/license-compliance/overview', { credentials: 'include' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to load license compliance vault');
      setData(body);
      if (Array.isArray(body.branches) && body.branches.length > 0) {
        setBranchId((prev) => prev || body.branches[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load license vault');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchOverview();
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const handleSaveLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch('/api/v1/license-compliance/licenses', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          authority,
          branchId,
          licenseTitle,
          licenseNumber,
          expiryDate,
          renewalFeePaisa: Math.round(feePkr * 100),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to save license');
      setShowAdd(false);
      setLicenseTitle('');
      setLicenseNumber('');
      showToast(`Saved ${body.license.licenseTitle} (${body.license.licenseNumber}).`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save license');
    }
  };

  const handleRenew = async (lic: EnrichedLicense) => {
    setError(null);
    const nextExpiry = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
    try {
      const res = await fetch(`/api/v1/license-compliance/licenses/${lic.id}/renew`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          newExpiryDate: nextExpiry,
          renewalFeePaisa: lic.renewalFeePaisa,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Renewal failed');
      showToast(`Renewed ${lic.licenseNumber} until ${nextExpiry} — GL ${body.journalId} posted.`);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Renewal failed');
    }
  };

  const handleToggleChecklist = async (item: InspectionItem) => {
    setError(null);
    try {
      const res = await fetch(`/api/v1/license-compliance/checklist/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ completed: !item.completed }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Checklist update failed');
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checklist update failed');
    }
  };

  if (loading && !data) {
    return (
      <div className="p-6 text-sm text-slate-500 flex items-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin" /> Loading Multi-Authority License &amp; Inspection Vault...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-emerald-600" />
            <h2 className="text-lg font-bold text-slate-900">
              Multi-Authority License Vault &amp; Inspection Readiness
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Track PFA, PRA/FBR, Fire NOC &amp; Trade Licenses per branch with 1-click GL renewal posting &amp; readiness scoring.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => printA4TableDocument({
              title: 'Licence & Compliance Register',
              subtitle: data ? `${data.kpis.activeCount} active · ${data.kpis.expiringSoonCount} expiring soon · ${data.kpis.expiredCount} expired` : '',
              orientation: 'LANDSCAPE',
              columns: [{ label: 'Licence' }, { label: 'Authority' }, { label: 'Number' }, { label: 'Branch' }, { label: 'Issued' }, { label: 'Expiry' }, { label: 'Status' }, { label: 'Renewal Fee', align: 'right' }],
              rows: (data?.licenses || []).map((l) => [l.licenseTitle, AUTHORITIES.find((a) => a.code === l.authority)?.label || l.authority, l.licenseNumber, l.branchName, l.issuedDate, l.expiryDate, `${l.status.replace(/_/g, ' ')} (${l.daysRemaining} days)`, formatPkr(l.renewalFeePaisa)]),
              emptyText: 'No licences recorded yet.',
            })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" /> Print A4 Register
          </button>
          <button
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Register License
          </button>
          <button
            onClick={() => void fetchOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">{error}</div>
      )}
      {toast && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 font-medium">{toast}</div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500 font-medium">Total Licenses</div>
              <div className="text-lg font-bold text-slate-900 mt-1">{data.kpis.totalLicenses}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500 font-medium">Active &amp; Valid</div>
              <div className="text-lg font-bold text-emerald-700 mt-1">{data.kpis.activeCount}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500 font-medium">Expiring (≤30d)</div>
              <div className="text-lg font-bold text-amber-700 mt-1">{data.kpis.expiringSoonCount}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500 font-medium">Expired</div>
              <div className="text-lg font-bold text-rose-700 mt-1">{data.kpis.expiredCount}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500 font-medium">Inspection Readiness</div>
              <div className="text-lg font-bold text-slate-900 mt-1">{data.kpis.inspectionReadinessPct}%</div>
            </div>
          </div>

          {showAdd && (
            <form onSubmit={handleSaveLicense} className="bg-white border border-emerald-200 rounded-2xl p-5 space-y-3 shadow-sm">
              <div className="text-sm font-bold text-slate-900">Register Regulatory License / NOC</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <select
                  value={authority}
                  onChange={(e) => setAuthority(e.target.value as RegulatoryAuthority)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white font-semibold"
                >
                  {AUTHORITIES.map((a) => (
                    <option key={a.code} value={a.code}>{a.label}</option>
                  ))}
                </select>
                <select
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white font-semibold"
                >
                  {data.branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.branchName} ({b.branchCode})</option>
                  ))}
                </select>
                <input
                  required
                  placeholder="License / NOC Number"
                  value={licenseNumber}
                  onChange={(e) => setLicenseNumber(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
                <select
                  value={licenseTitle || 'Food Business License'}
                  onChange={(e) => setLicenseTitle(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white font-semibold"
                >
                  <option value="Food Business License">PFA Food Business License</option>
                  <option value="PRA / FBR IMS POS Registration">PRA / FBR IMS POS Registration</option>
                  <option value="Civil Defence Fire Safety NOC">Civil Defence Fire Safety NOC</option>
                  <option value="Municipal Trade & Signage License">Municipal Trade &amp; Signage License</option>
                  <option value="SNGPL / Boiler Safety Certificate">SNGPL / Boiler Safety Certificate</option>
                </select>
                <input
                  required
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
                <input
                  type="number"
                  min={0}
                  placeholder="Renewal Fee (PKR)"
                  value={feePkr}
                  onChange={(e) => setFeePkr(Number(e.target.value))}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 text-xs rounded-xl border border-slate-200">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-1.5 text-xs font-semibold rounded-xl bg-emerald-600 text-white">
                  Save License
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-3">
              {data.licenses.map((lic) => (
                <div key={lic.id} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-100 text-slate-700">
                        {lic.authority}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${
                          lic.status === 'ACTIVE'
                            ? 'bg-emerald-50 text-emerald-700'
                            : lic.status === 'EXPIRING_SOON'
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {lic.status} ({lic.daysRemaining}d)
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mt-1">{lic.licenseTitle}</h3>
                    <p className="text-xs text-slate-500">
                      #{lic.licenseNumber} · {lic.branchName} · Expires {lic.expiryDate}
                    </p>
                  </div>
                  <div className="text-right space-y-1">
                    <div className="text-xs font-bold text-slate-800">{formatPkr(lic.renewalFeePaisa)}</div>
                    <button
                      onClick={() => void handleRenew(lic)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-950 hover:bg-slate-800 text-white cursor-pointer"
                    >
                      <CreditCard className="w-3 h-3" /> Renew +1 Yr &amp; Post GL
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 shadow-sm h-fit">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ShieldCheck className="w-4 h-4 text-emerald-600" /> On-Site Inspection Readiness Checklist
              </div>
              <div className="space-y-2">
                {data.checklist.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleToggleChecklist(item)}
                    className={`w-full text-left p-3 rounded-xl border flex items-center justify-between gap-2 text-xs cursor-pointer transition ${
                      item.completed ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <span className="flex items-center gap-2 font-medium text-slate-800">
                      {item.completed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                      )}
                      {item.title}
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 shrink-0">
                      {item.authority}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
