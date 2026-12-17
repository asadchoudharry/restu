import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  FileUp,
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
  certType: 'MEDICAL_FITNESS' | 'FOOD_HANDLER_PFA' | 'FIRE_SAFETY' | 'ALLERGEN_AWARENESS' | 'POS_CASH_CONTROL' | 'HYGIENE_HACCP' | 'FIRST_AID' | 'POLICE_CHARACTER' | 'PFA_FOOD_BUSINESS_LICENCE' | 'TRADE_LICENCE' | 'FIRE_NOC';
  certNumber: string;
  issuedDate: string;
  expiryDate: string;
  daysToExpiry: number;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';
  documentName?: string;
  hasDocument?: boolean;
  feePaisa?: number;
  invoiceNumber?: string;
  renewalNotifyDays?: number;
}

const CERT_LABELS: Record<StaffCertView['certType'], string> = {
  MEDICAL_FITNESS: 'Medical Fitness Certificate',
  FOOD_HANDLER_PFA: 'PFA Food Handler Card',
  FIRE_SAFETY: 'Fire & Kitchen Safety',
  HYGIENE_HACCP: 'HACCP Hygiene Certified',
  ALLERGEN_AWARENESS: 'Allergen Awareness',
  FIRST_AID: 'First Aid',
  POLICE_CHARACTER: 'Police Character Certificate',
  POS_CASH_CONTROL: 'POS Cash Control',
  PFA_FOOD_BUSINESS_LICENCE: 'Punjab Food Authority Food Business Licence',
  TRADE_LICENCE: 'Trade Licence',
  FIRE_NOC: 'Fire Safety NOC',
};

const BUSINESS_LICENCE_TYPES: Array<StaffCertView['certType']> = [
  'PFA_FOOD_BUSINESS_LICENCE',
  'TRADE_LICENCE',
  'FIRE_NOC',
];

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
    missingRequiredCount?: number;
    renewalAlertCount?: number;
  };
  missingBusinessLicences?: Array<{ certType: StaffCertView['certType']; label: string }>;
  renewalAlerts?: Array<{
    id: string;
    staffName: string;
    certType: StaffCertView['certType'];
    certNumber: string;
    expiryDate: string;
    daysToExpiry: number;
    status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';
    feePaisa?: number;
    invoiceNumber?: string;
  }>;
  requiredCertificates?: Array<{
    certType: StaffCertView['certType'];
    label: string;
    required: boolean;
    note: string;
  }>;
  missingRequired?: Array<{ staffId: string; staffName: string; certType: StaffCertView['certType'] }>;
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
  const [certType, setCertType] = useState<StaffCertView['certType']>('MEDICAL_FITNESS');
  const [documentName, setDocumentName] = useState('');
  const [documentDataUrl, setDocumentDataUrl] = useState('');
  const [feePkr, setFeePkr] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [renewalNotifyDays, setRenewalNotifyDays] = useState('30');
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
          documentName: documentName || undefined,
          documentDataUrl: documentDataUrl || undefined,
          feePaisa: feePkr ? Math.round(Number(feePkr) * 100) : undefined,
          invoiceNumber: invoiceNumber || undefined,
          renewalNotifyDays: Number(renewalNotifyDays || 30),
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
      setDocumentName('');
      setDocumentDataUrl('');
      setFeePkr('');
      setInvoiceNumber('');
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleDocumentFile = (file: File | undefined) => {
    setBanner(null);
    if (!file) return;
    if (!/^(image\/(png|jpeg|webp)|application\/pdf)$/.test(file.type)) {
      setBanner({ kind: 'err', msg: 'Upload a PNG, JPG, WebP image or a PDF.' });
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setBanner({ kind: 'err', msg: 'Certificate file is too large. Upload a file under 3 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setDocumentName(file.name);
      setDocumentDataUrl(String(reader.result || ''));
    };
    reader.readAsDataURL(file);
  };

  const handleViewDocument = async (cert: StaffCertView) => {
    try {
      const res = await fetch(
        `/api/v1/staff-training-sop/certifications/${encodeURIComponent(cert.id)}/document`,
        { credentials: 'include' }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not open the uploaded document.' });
        return;
      }
      const win = window.open();
      if (win) {
        win.document.write(
          `<title>${json.documentName}</title><iframe src="${json.documentDataUrl}" style="border:0;width:100%;height:100vh"></iframe>`
        );
        win.document.close();
      }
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
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700">
            <GraduationCap className="h-4 w-4" />
            Human Resources • Training & SOP Compliance
          </div>
          <h2 className="mt-1 text-xl font-bold text-slate-900">
            Staff Certifications & Daily SOP Checklists
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Branch: <span className="text-slate-700">{ctx.branchName}</span> • Track food-handler and fire-safety certificate expiry dates, and complete opening and closing checklists with manager sign-off.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {banner.kind === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{banner.msg}</span>
        </div>
      )}

      {/* 5-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Staff Certificates</span>
            <Award className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {data?.kpis.totalCertifications ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-700">
            {data?.kpis.validCertsCount ?? 0} valid
          </div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-center justify-between text-xs text-amber-800">
            <span>Expiring in 30 Days</span>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-800">
            {data?.kpis.expiringSoonCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-amber-700">Renewal required soon</div>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
          <div className="flex items-center justify-between text-xs text-rose-700">
            <span>Expired Certificates</span>
            <ShieldAlert className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-700">
            {data?.kpis.expiredCertsCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-rose-600">Renew immediately</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>SOP Signed Off</span>
            <ClipboardCheck className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {data?.kpis.sopSignedOffCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Verified shift audits</div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-800">
            <span>Avg SOP Compliance</span>
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-800">
            {data?.kpis.avgSopCompliancePct ?? 100}%
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-700">Across active checklists</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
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
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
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
            className="space-y-4 rounded-2xl border border-slate-200 bg-white shadow-sm p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-slate-900">Issue / Renew Staff Certification</h3>
            <div>
              <label className="block text-[11px] text-slate-500">
                {BUSINESS_LICENCE_TYPES.includes(certType) ? 'Business Licence (no staff needed)' : 'Staff Member'}
              </label>
              <select
                value={staffId}
                disabled={BUSINESS_LICENCE_TYPES.includes(certType)}
                onChange={(e) => setStaffId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {(data?.staffList || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.role})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Certification Type</label>
              <select
                value={certType}
                onChange={(e) => setCertType(e.target.value as StaffCertView['certType'])}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <optgroup label="Required in Pakistan">
                  <option value="MEDICAL_FITNESS">Medical Fitness Certificate</option>
                  <option value="FOOD_HANDLER_PFA">PFA Food Handler Card</option>
                </optgroup>
                <optgroup label="Business Licences">
                  <option value="PFA_FOOD_BUSINESS_LICENCE">Punjab Food Authority Food Business Licence</option>
                  <option value="TRADE_LICENCE">Trade Licence</option>
                  <option value="FIRE_NOC">Fire Safety NOC</option>
                </optgroup>
                <optgroup label="Other Certificates">
                  <option value="HYGIENE_HACCP">HACCP Hygiene Certified</option>
                  <option value="FIRE_SAFETY">Fire & Kitchen Safety</option>
                  <option value="ALLERGEN_AWARENESS">Allergen Awareness</option>
                  <option value="FIRST_AID">First Aid</option>
                  <option value="POLICE_CHARACTER">Police Character Certificate</option>
                  <option value="POS_CASH_CONTROL">POS Cash Control</option>
                </optgroup>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Certificate # (Optional)</label>
              <input
                value={certNumber}
                onChange={(e) => setCertNumber(e.target.value)}
                placeholder="PFA-2026-8812"
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Expiry Date</label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500">Fee Paid (PKR, manual)</label>
                <input
                  type="number"
                  min={0}
                  value={feePkr}
                  onChange={(e) => setFeePkr(e.target.value)}
                  placeholder="e.g. 15000"
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">Invoice Number</label>
                <input
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  placeholder="Fee invoice / challan no."
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Renewal Alert (days before expiry)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={renewalNotifyDays}
                onChange={(e) => setRenewalNotifyDays(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Certificate Upload (Photo or PDF, max 3 MB)</label>
              <label className="mt-1 flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">
                <FileUp className="h-4 w-4 text-emerald-600" />
                {documentName || 'Choose certificate file'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => handleDocumentFile(e.target.files?.[0])}
                />
              </label>
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              Save Certification
            </button>
          </form>

          <div className="space-y-3 lg:col-span-8">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900">Required Certificates in Pakistan</h3>
              <div className="mt-2 space-y-1.5">
                {(data?.requiredCertificates || []).map((r) => (
                  <div key={r.certType} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${r.required ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-600'}`}>
                      {r.required ? 'REQUIRED' : 'RECOMMENDED'}
                    </span>
                    <span className="font-semibold text-slate-800">{r.label}</span>
                    <span className="text-slate-500">{r.note}</span>
                  </div>
                ))}
              </div>
              {(data?.kpis.missingRequiredCount ?? 0) > 0 && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  {data?.kpis.missingRequiredCount} required certificate(s) missing or expired:{' '}
                  {(data?.missingRequired || [])
                    .slice(0, 6)
                    .map((m) => `${m.staffName} (${CERT_LABELS[m.certType]})`)
                    .join(', ')}
                  {(data?.missingRequired || []).length > 6 ? '…' : ''}
                  {(data?.missingBusinessLicences || []).map((m) => ` Business licence missing: ${m.label}.`).join('')}
                </div>
              )}
            </div>
            {(data?.renewalAlerts || []).length > 0 && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
                <h3 className="text-sm font-bold text-rose-900">
                  Renewal Alerts ({data?.renewalAlerts?.length})
                </h3>
                <div className="mt-2 space-y-1.5">
                  {(data?.renewalAlerts || []).map((a) => (
                    <div key={a.id} className="flex flex-wrap items-baseline gap-x-2 text-xs text-rose-900">
                      <span className="font-semibold">{CERT_LABELS[a.certType] || a.certType}</span>
                      <span>{a.staffName}</span>
                      <span>
                        {a.daysToExpiry < 0
                          ? `expired ${Math.abs(a.daysToExpiry)} day(s) ago`
                          : `expires in ${a.daysToExpiry} day(s)`}{' '}
                        ({a.expiryDate})
                      </span>
                      {a.feePaisa ? <span>Last fee: Rs {Math.round(a.feePaisa / 100).toLocaleString()}</span> : null}
                      {a.invoiceNumber ? <span>Invoice: {a.invoiceNumber}</span> : null}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {(data?.certifications || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                No staff certifications logged yet. Add the medical fitness certificate and PFA food handler card from the form.
              </div>
            ) : (
              (data?.certifications || []).map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white shadow-sm p-4 text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900">
                      {c.staffName}{' '}
                      <span className="text-[11px] font-normal text-slate-500">({c.staffRole})</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      {CERT_LABELS[c.certType] || c.certType.replace(/_/g, ' ')} • <span className="font-mono">{c.certNumber}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      Expires: {c.expiryDate} ({c.daysToExpiry >= 0 ? `${c.daysToExpiry}d left` : `${Math.abs(c.daysToExpiry)}d overdue`})
                      {c.feePaisa ? ` • Fee: Rs ${Math.round(c.feePaisa / 100).toLocaleString()}` : ''}
                      {c.invoiceNumber ? ` • Invoice: ${c.invoiceNumber}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {c.hasDocument && (
                      <button
                        type="button"
                        onClick={() => void handleViewDocument(c)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        View Document
                      </button>
                    )}
                  <span
                    className={`rounded-full px-3 py-1 text-[11px] font-bold ${
                      c.status === 'EXPIRED'
                        ? 'bg-rose-100 text-rose-700'
                        : c.status === 'EXPIRING_SOON'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {c.status.replace(/_/g, ' ')}
                  </span>
                  </div>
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
            className="space-y-4 rounded-2xl border border-slate-200 bg-white shadow-sm p-5 lg:col-span-4"
          >
            <h3 className="text-sm font-bold text-slate-900">Start Shift SOP Checklist</h3>
            <div>
              <label className="block text-[11px] text-slate-500">SOP Template</label>
              <select
                value={templateCode}
                onChange={(e) => setTemplateCode(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {(data?.templates || []).map((t) => (
                  <option key={t.templateCode} value={t.templateCode}>
                    {t.title} ({t.itemCount} items)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Assigned Staff</label>
              <select
                value={sopStaffId}
                onChange={(e) => setSopStaffId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {(data?.staffList || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Shift Label</label>
              <input
                value={shiftLabel}
                onChange={(e) => setShiftLabel(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"
            >
              Start Checklist
            </button>
          </form>

          <div className="space-y-4 lg:col-span-8">
            {(data?.sopRuns || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                No SOP checklists started yet. Start an opening, mid-shift, or closing checklist from the form.
              </div>
            ) : (
              (data?.sopRuns || []).map((run) => (
                <div
                  key={run.id}
                  className="space-y-3 rounded-2xl border border-slate-200 bg-white shadow-sm p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-[11px] text-emerald-700">{run.runCode}</span>{' '}
                      <span className="font-bold text-slate-900">{run.templateTitle}</span>
                      <div className="text-[11px] text-slate-500">
                        {run.shiftLabel} • Assigned: {run.assignedStaffName} • {run.completionPct}% done
                      </div>
                    </div>
                    {run.status === 'SIGNED_OFF' ? (
                      <span className="rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-bold text-emerald-800">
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
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                      >
                        <span className="flex items-center gap-2 text-slate-700">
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
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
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
