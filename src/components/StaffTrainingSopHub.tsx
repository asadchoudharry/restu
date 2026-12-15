import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  GraduationCap,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';

type SubTab = 'CERTIFICATIONS' | 'SOP_CHECKLISTS';

interface StaffCertView {
  id: string;
  staffId: string;
  staffName: string;
  staffRole: string;
  certType: 'FOOD_HANDLER_PFA' | 'FIRE_SAFETY' | 'ALLERGEN_AWARENESS' | 'POS_CASH_CONTROL' | 'HYGIENE_HACCP';
  certNumber: string;
  issuedDate: string;
  expiryDate: string;
  daysToExpiry: number;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';
}

interface SopChecklistItem {
  id: string;
  label: string;
  critical: boolean;
  checked: boolean;
}

interface SopChecklistRun {
  id: string;
  runCode: string;
  templateCode: string;
  templateTitle: string;
  shiftLabel: string;
  assignedStaffName: string;
  items: SopChecklistItem[];
  completionPct: number;
  status: 'IN_PROGRESS' | 'SIGNED_OFF';
  signedOffBy?: string;
}

interface StaffTrainingOverview {
  kpis: {
    totalCertifications: number;
    validCertsCount: number;
    expiringSoonCount: number;
    expiredCertsCount: number;
    sopSignedOffCount: number;
    avgSopCompliancePct: number;
  };
  certifications: StaffCertView[];
  sopRuns: SopChecklistRun[];
  templates: Array<{ templateCode: string; title: string; itemCount: number }>;
  staffList: Array<{ id: string; name: string; role: string }>;
}

export function StaffTrainingSopHub({ ctx }: { ctx: SystemContextPayload }) {
  const [subTab, setSubTab] = useState<SubTab>('CERTIFICATIONS');
  const [data, setData] = useState<StaffTrainingOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Cert form
  const [staffId, setStaffId] = useState('');
  const [certType, setCertType] = useState<StaffCertView['certType']>('FOOD_HANDLER_PFA');
  const [certNumber, setCertNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState(
    new Date(Date.now() + 180 * 24 * 3600 * 1000).toISOString().slice(0, 10)
  );

  // SOP run form
  const [templateCode, setTemplateCode] = useState('OPENING_KITCHEN');
  const [sopStaffId, setSopStaffId] = useState('');
  const [shiftLabel, setShiftLabel] = useState('Evening Shift');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/staff-training-sop/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || json.message || 'Failed to load training & SOP data.' });
      } else {
        setData(json);
        if (json.staffList?.length > 0) {
          if (!staffId) setStaffId(json.staffList[0].id);
          if (!sopStaffId) setSopStaffId(json.staffList[0].id);
        }
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    } finally {
      setLoading(false);
    }
  }, [staffId, sopStaffId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSaveCert = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/staff-training-sop/certifications', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffId,
          certType,
          certNumber: certNumber || undefined,
          expiryDate,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to save certification.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Saved ${json.certification.certType} (${json.certification.certNumber}) for ${json.certification.staffName}.`,
      });
      setCertNumber('');
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleStartSop = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/staff-training-sop/sop-runs', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateCode,
          assignedStaffId: sopStaffId,
          shiftLabel,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to start SOP checklist.' });
        return;
      }
      setBanner({ kind: 'ok', msg: `Started ${json.run.runCode}: ${json.run.templateTitle}.` });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleToggleItem = async (runId: string, itemId: string, checked: boolean) => {
    setBanner(null);
    try {
      const res = await fetch(
        `/api/v1/staff-training-sop/sop-runs/${encodeURIComponent(runId)}/items/${encodeURIComponent(itemId)}`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ checked }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not update item.' });
        return;
      }
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleSignOff = async (runId: string) => {
    setBanner(null);
    try {
      const res = await fetch(
        `/api/v1/staff-training-sop/sop-runs/${encodeURIComponent(runId)}/sign-off`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ managerName: 'Branch Manager' }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Manager sign-off failed.' });
        return;
      }
      setBanner({ kind: 'ok', msg: `Signed off SOP ${json.run.runCode} cleanly.` });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-teal-400">
            <GraduationCap className="h-4 w-4" />
            Phase 43 • HR & Shift Loss-Prevention Module • Staff Training & SOP Compliance
          </div>
          <h2 className="mt-1 text-xl font-bold text-white">
            Food-Safety Certifications, Expiry Alerts & Daily SOP Checklists
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-200">{ctx.branchName}</span> • Track PFA food-handler & fire-safety certificate expiries and enforce critical opening/closing SOP sign-offs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.kind === 'ok'
              ? 'border-emerald-700/60 bg-emerald-950/60 text-emerald-200'
              : 'border-rose-700/60 bg-rose-950/60 text-rose-200'
          }`}
        >
          {banner.kind === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{banner.msg}</span>
        </div>
      )}

      {/* 5-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Staff Certs</span>
            <Award className="h-4 w-4 text-teal-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.kpis.totalCertifications ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-300">
            {data?.kpis.validCertsCount ?? 0} valid
          </div>
        </div>
        <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-amber-300">
            <span>Expiring ≤ 30d</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-300">
            {data?.kpis.expiringSoonCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-amber-300/70">Renewal required soon</div>
        </div>
        <div className="rounded-xl border border-rose-900/50 bg-rose-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-rose-300">
            <span>Expired Certs</span>
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-300">
            {data?.kpis.expiredCertsCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-rose-300/70">Immediate PFA/safety risk</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>SOP Signed Off</span>
            <ClipboardCheck className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.kpis.sopSignedOffCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">Verified shift audits</div>
        </div>
        <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>Avg SOP Compliance</span>
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-300">
            {data?.kpis.avgSopCompliancePct ?? 100}%
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-300/70">Across active checklists</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'CERTIFICATIONS', label: 'Staff Certifications & Expiry Tracker', icon: Award },
            { id: 'SOP_CHECKLISTS', label: 'Daily SOP Checklists & Sign-Off', icon: ClipboardCheck },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-teal-500 text-slate-950 shadow-sm'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CERTIFICATIONS */}
      {subTab === 'CERTIFICATIONS' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleSaveCert}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-white">Issue / Renew Staff Certification</h3>
            <div>
              <label className="block text-[11px] text-slate-400">Staff Member</label>
              <select
                value={staffId}
                onChange={(e) => setStaffId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {(data?.staffList || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.role})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Certification Type</label>
              <select
                value={certType}
                onChange={(e) => setCertType(e.target.value as StaffCertView['certType'])}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="FOOD_HANDLER_PFA">PFA Food Handler Card</option>
                <option value="HYGIENE_HACCP">HACCP Hygiene Certified</option>
                <option value="FIRE_SAFETY">Fire & Kitchen Safety</option>
                <option value="ALLERGEN_AWARENESS">Allergen Awareness</option>
                <option value="POS_CASH_CONTROL">POS Cash Control</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Certificate # (Optional)</label>
              <input
                value={certNumber}
                onChange={(e) => setCertNumber(e.target.value)}
                placeholder="PFA-2026-8812"
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Expiry Date</label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-teal-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-teal-400"
            >
              Save Certification
            </button>
          </form>

          <div className="space-y-3 lg:col-span-8">
            {(data?.certifications || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No staff certifications logged yet. Register PFA or Fire Safety cards on the left.
              </div>
            ) : (
              (data?.certifications || []).map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
                >
                  <div>
                    <div className="font-bold text-white">
                      {c.staffName}{' '}
                      <span className="text-[11px] font-normal text-slate-400">({c.staffRole})</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-300">
                      {c.certType.replace(/_/g, ' ')} • <span className="font-mono">{c.certNumber}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      Expires: {c.expiryDate} ({c.daysToExpiry >= 0 ? `${c.daysToExpiry}d left` : `${Math.abs(c.daysToExpiry)}d overdue`})
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-[11px] font-bold ${
                      c.status === 'EXPIRED'
                        ? 'bg-rose-500/20 text-rose-300'
                        : c.status === 'EXPIRING_SOON'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {c.status.replace(/_/g, ' ')}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SOP CHECKLISTS */}
      {subTab === 'SOP_CHECKLISTS' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleStartSop}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-white">Start Shift SOP Checklist</h3>
            <div>
              <label className="block text-[11px] text-slate-400">SOP Template</label>
              <select
                value={templateCode}
                onChange={(e) => setTemplateCode(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {(data?.templates || []).map((t) => (
                  <option key={t.templateCode} value={t.templateCode}>
                    {t.title} ({t.itemCount} items)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Assigned Staff</label>
              <select
                value={sopStaffId}
                onChange={(e) => setSopStaffId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {(data?.staffList || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400">Shift Label</label>
              <input
                value={shiftLabel}
                onChange={(e) => setShiftLabel(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-teal-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-teal-400"
            >
              Start SOP Checklist Run
            </button>
          </form>

          <div className="space-y-4 lg:col-span-8">
            {(data?.sopRuns || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No SOP checklists started yet. Launch an Opening, Mid-Shift, or Closing SOP on the left.
              </div>
            ) : (
              (data?.sopRuns || []).map((run) => (
                <div
                  key={run.id}
                  className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-[11px] text-teal-300">{run.runCode}</span>{' '}
                      <span className="font-bold text-white">{run.templateTitle}</span>
                      <div className="text-[11px] text-slate-400">
                        {run.shiftLabel} • Assigned: {run.assignedStaffName} • {run.completionPct}% done
                      </div>
                    </div>
                    {run.status === 'SIGNED_OFF' ? (
                      <span className="rounded-full bg-emerald-500/20 px-3 py-1 text-[11px] font-bold text-emerald-300">
                        Signed Off ({run.signedOffBy})
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSignOff(run.id)}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                      >
                        Manager Sign-Off
                      </button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {run.items.map((it) => (
                      <label
                        key={it.id}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2"
                      >
                        <span className="flex items-center gap-2 text-slate-200">
                          <input
                            type="checkbox"
                            checked={it.checked}
                            disabled={run.status === 'SIGNED_OFF'}
                            onChange={(e) => void handleToggleItem(run.id, it.id, e.target.checked)}
                          />
                          <span className={it.checked ? 'line-through text-slate-500' : ''}>
                            {it.label}
                          </span>
                        </span>
                        {it.critical && (
                          <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                            CRITICAL
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
