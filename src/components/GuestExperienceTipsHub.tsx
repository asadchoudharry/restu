import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Coins,
  Gift,
  MessageSquareHeart,
  Printer,
  RefreshCw,
  ShieldCheck,
  Star,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

type FeedbackChannel = 'DINE_IN_QR' | 'TAKEAWAY' | 'DELIVERY' | 'GOOGLE_MAPS' | 'PHONE';

interface GuestFeedback {
  id: string;
  customerName: string;
  customerPhone: string;
  orderRef: string;
  channel: FeedbackChannel;
  foodRating: number;
  serviceRating: number;
  ambienceRating: number;
  overallRating: number;
  comment: string;
  sentiment: 'PROMOTER' | 'PASSIVE' | 'DETRACTOR';
  status: 'NEW' | 'FOLLOWED_UP' | 'RESOLVED';
  recoveryVoucherCode?: string;
  recoveryVoucherPaisa?: number;
  resolutionNotes?: string;
  createdAt: string;
}

interface RecoveryVoucher {
  id: string;
  code: string;
  customerName: string;
  customerPhone: string;
  amountPaisa: number;
  status: 'ACTIVE' | 'REDEEMED';
  issuedBy: string;
  issuedAt: string;
  redeemedAt?: string;
  redeemedOrderRef?: string;
}

interface MysteryAudit {
  id: string;
  auditDate: string;
  auditorAlias: string;
  shiftLabel: string;
  sections: { section: string; maxScore: number; score: number }[];
  totalScore: number;
  maxScore: number;
  scorePct: number;
  grade: 'A' | 'B' | 'C' | 'FAIL';
  highlights?: string;
  actionItems?: string;
}

interface TipPoolBatch {
  id: string;
  batchCode: string;
  periodLabel: string;
  totalPoolPaisa: number;
  rule: 'EQUAL' | 'ROLE_WEIGHTED';
  status: 'DRAFT' | 'DISTRIBUTED';
  allocations: { staffId: string; staffName: string; role: string; weight: number; sharePaisa: number }[];
  journalId?: string;
  createdBy: string;
  createdAt: string;
  distributedAt?: string;
}

interface GuestExperienceOverview {
  kpis: {
    totalFeedbacks: number;
    avgRating: number;
    npsScore: number;
    openDetractors: number;
    activeVouchersCount: number;
    avgAuditScorePct: number;
    totalTipsDistributedPaisa: number;
  };
  feedbacks: GuestFeedback[];
  recoveryVouchers: RecoveryVoucher[];
  audits: MysteryAudit[];
  tipBatches: TipPoolBatch[];
}

const DEFAULT_AUDIT_SECTIONS = [
  { section: 'Greeting & Seating (<2 min)', maxScore: 20, score: 18 },
  { section: 'Order Taking & Upsell', maxScore: 20, score: 17 },
  { section: 'Food Temp, Taste & Presentation', maxScore: 25, score: 23 },
  { section: 'Dining Hall & Washroom Hygiene', maxScore: 20, score: 18 },
  { section: 'Billing Speed & Accuracy', maxScore: 15, score: 14 },
];

export const GuestExperienceTipsHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'FEEDBACK' | 'AUDITS' | 'TIPS' | 'VOUCHERS'>('FEEDBACK');
  const [data, setData] = useState<GuestExperienceOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const tipSheetRef = useRef<HTMLDivElement | null>(null);

  // Feedback form
  const [fbName, setFbName] = useState('');
  const [fbPhone, setFbPhone] = useState('+92-300-1234567');
  const [fbOrderRef, setFbOrderRef] = useState('ORD-1042');
  const [fbChannel, setFbChannel] = useState<FeedbackChannel>('DINE_IN_QR');
  const [fbFood, setFbFood] = useState('4');
  const [fbService, setFbService] = useState('4');
  const [fbAmbience, setFbAmbience] = useState('4');
  const [fbComment, setFbComment] = useState('');

  // Recovery voucher inline form
  const [recoveringId, setRecoveringId] = useState<string | null>(null);
  const [voucherAmountPkr, setVoucherAmountPkr] = useState('1000');
  const [recoveryNotes, setRecoveryNotes] = useState('Manager called guest & apologized');

  // Voucher redeem form
  const [redeemCode, setRedeemCode] = useState('');
  const [redeemOrderRef, setRedeemOrderRef] = useState('POS-NEW');

  // Mystery Audit form
  const [auditorAlias, setAuditorAlias] = useState('Shopper-PK-07');
  const [auditShift, setAuditShift] = useState('Dinner Peak (8 PM)');
  const [auditSections, setAuditSections] = useState(DEFAULT_AUDIT_SECTIONS);
  const [auditHighlights, setAuditHighlights] = useState('');
  const [auditActions, setAuditActions] = useState('');

  // Tip Pool form
  const [tipPeriod, setTipPeriod] = useState(`Shift ${new Date().toISOString().slice(0, 10)}`);
  const [tipTotalPkr, setTipTotalPkr] = useState('15000');
  const [tipRule, setTipRule] = useState<'EQUAL' | 'ROLE_WEIGHTED'>('ROLE_WEIGHTED');

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const r = await fetch('/api/v1/guest-experience/overview');
      if (r.ok) {
        setData((await r.json()) as GuestExperienceOverview);
      }
    } catch {
      notify('err', 'Failed to load Guest Experience & Tip-Pool overview.');
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleLogFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbName.trim()) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/guest-experience/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: fbName,
          customerPhone: fbPhone,
          orderRef: fbOrderRef,
          channel: fbChannel,
          foodRating: Number(fbFood),
          serviceRating: Number(fbService),
          ambienceRating: Number(fbAmbience),
          comment: fbComment,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not log feedback.');
      } else {
        notify('ok', `Feedback logged (${json.feedback.sentiment}, ${json.feedback.overallRating}/5).`);
        setFbName('');
        setFbComment('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleIssueRecovery = async (feedbackId: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/guest-experience/feedback/${feedbackId}/recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountPaisa: Math.round((Number(voucherAmountPkr) || 0) * 100),
          resolutionNotes: recoveryNotes,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not issue recovery voucher.');
      } else {
        notify('ok', `Recovery Voucher ${json.voucher.code} issued & WhatsApp alert queued.`);
        setRecoveringId(null);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRedeemVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!redeemCode.trim()) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/guest-experience/vouchers/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: redeemCode, orderRef: redeemOrderRef }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Voucher redemption failed.');
      } else {
        notify('ok', `Voucher ${json.voucher.code} (${formatPKR(json.voucher.amountPaisa)}) redeemed!`);
        setRedeemCode('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/guest-experience/audits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          auditorAlias,
          shiftLabel: auditShift,
          sections: auditSections,
          highlights: auditHighlights,
          actionItems: auditActions,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not record mystery audit.');
      } else {
        notify('ok', `Mystery Audit saved — Grade ${json.audit.grade} (${json.audit.scorePct}%).`);
        setAuditHighlights('');
        setAuditActions('');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTipPool = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await fetch('/api/v1/guest-experience/tip-pools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodLabel: tipPeriod,
          totalPoolPaisa: Math.round((Number(tipTotalPkr) || 0) * 100),
          rule: tipRule,
        }),
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not create tip pool batch.');
      } else {
        notify('ok', `Tip Pool ${json.batch.batchCode} calculated across ${json.batch.allocations.length} staff.`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDistributeTipPool = async (batchId: string) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/v1/guest-experience/tip-pools/${batchId}/distribute`, {
        method: 'PATCH',
      });
      const json = await r.json();
      if (!r.ok) {
        notify('err', json.message || 'Could not distribute tip pool.');
      } else {
        notify('ok', `Tip Pool distributed & GL Journal ${json.journalId} posted.`);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePrintTipSheet = () => {
    if (!tipSheetRef.current) return;
    printElementInIsolation(tipSheetRef.current, {
      title: `${ctx.branchName} — Staff Tip-Pool Payout Sheet`,
      pageSize: 'A4',
    });
  };

  const liveAuditScore = auditSections.reduce((s, x) => s + x.score, 0);
  const liveAuditMax = auditSections.reduce((s, x) => s + x.maxScore, 0);
  const liveAuditPct = liveAuditMax > 0 ? Math.round((liveAuditScore / liveAuditMax) * 100) : 0;

  return (
    <div className="space-y-5">
      {/* Header & KPI Bar */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <MessageSquareHeart className="w-5 h-5 text-emerald-600" />
              Guest Experience, Mystery Shopper Audits & Staff Tip-Pool Distribution
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Track NPS & ratings, issue single-use WhatsApp recovery vouchers, score mystery audits, and split tips with exact paisa GL posting.
            </p>
          </div>
          <button
            onClick={() => void loadOverview()}
            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {toast && (
          <div
            className={`mb-4 px-3.5 py-2.5 rounded-xl text-xs font-semibold border ${
              toast.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {toast.text}
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-amber-800">Avg Guest Rating / NPS</div>
            <div className="text-2xl font-black text-amber-900 mt-1">
              {data?.kpis.avgRating ?? 0}★ · NPS {data?.kpis.npsScore ?? 0}
            </div>
            <div className="text-[11px] text-amber-700 font-semibold mt-0.5">
              {data?.kpis.totalFeedbacks ?? 0} Responses
            </div>
          </div>
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-rose-800">Open Detractors</div>
            <div className="text-2xl font-black text-rose-900 mt-1">{data?.kpis.openDetractors ?? 0}</div>
            <div className="text-[11px] text-rose-700 font-semibold mt-0.5">
              {data?.kpis.activeVouchersCount ?? 0} Active Recovery Vouchers
            </div>
          </div>
          <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-indigo-800">Mystery Audit Avg</div>
            <div className="text-2xl font-black text-indigo-900 mt-1">{data?.kpis.avgAuditScorePct ?? 0}%</div>
            <div className="text-[11px] text-indigo-700 font-semibold mt-0.5">
              {data?.audits.length ?? 0} Audits Logged
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5">
            <div className="text-[11px] font-bold uppercase text-emerald-800">Tips Distributed</div>
            <div className="text-2xl font-black text-emerald-900 mt-1">
              {formatPKR(data?.kpis.totalTipsDistributedPaisa ?? 0)}
            </div>
            <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">Posted to GL 2150</div>
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'FEEDBACK', label: 'Guest Feedback & Recovery', icon: Star },
          { id: 'AUDITS', label: 'Mystery Shopper Audits', icon: ShieldCheck },
          { id: 'TIPS', label: 'Staff Tip-Pool Distribution', icon: Coins },
          { id: 'VOUCHERS', label: `Recovery Vouchers (${data?.kpis.activeVouchersCount ?? 0})`, icon: Gift },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: FEEDBACK & RECOVERY */}
      {subTab === 'FEEDBACK' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleLogFeedback} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Record Guest Feedback</h3>
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={fbName}
                onChange={(e) => setFbName(e.target.value)}
                placeholder="Guest Name"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <input
                value={fbPhone}
                onChange={(e) => setFbPhone(e.target.value)}
                placeholder="+92-300-..."
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={fbOrderRef}
                onChange={(e) => setFbOrderRef(e.target.value)}
                placeholder="Order Ref"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <select
                value={fbChannel}
                onChange={(e) => setFbChannel(e.target.value as FeedbackChannel)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="DINE_IN_QR">Dine-In QR</option>
                <option value="TAKEAWAY">Takeaway</option>
                <option value="DELIVERY">Delivery</option>
                <option value="GOOGLE_MAPS">Google Maps</option>
                <option value="PHONE">Phone</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Food (1-5)</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={fbFood}
                  onChange={(e) => setFbFood(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Service (1-5)</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={fbService}
                  onChange={(e) => setFbService(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Ambience (1-5)</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={fbAmbience}
                  onChange={(e) => setFbAmbience(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <textarea
              rows={3}
              value={fbComment}
              onChange={(e) => setFbComment(e.target.value)}
              placeholder="Guest comments or complaint details..."
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
            >
              + Save Guest Feedback
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Feedback Queue & Service Recovery</h3>
            {!data || data.feedbacks.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No guest feedback recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {data.feedbacks.map((fb) => (
                  <div key={fb.id} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-extrabold text-slate-900">{fb.customerName}</span>{' '}
                        <span className="text-[11px] text-slate-500">({fb.orderRef} · {fb.channel})</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-black text-amber-600">{fb.overallRating}★</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            fb.sentiment === 'PROMOTER'
                              ? 'bg-emerald-100 text-emerald-800'
                              : fb.sentiment === 'DETRACTOR'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {fb.sentiment}
                        </span>
                      </div>
                    </div>
                    {fb.comment && <p className="text-xs text-slate-700 mt-1.5">{fb.comment}</p>}
                    <div className="text-[11px] text-slate-500 mt-1">
                      Food {fb.foodRating}/5 · Service {fb.serviceRating}/5 · Ambience {fb.ambienceRating}/5
                    </div>

                    {fb.recoveryVoucherCode ? (
                      <div className="mt-2 pt-2 border-t border-slate-200 text-[11px] text-emerald-800 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" />
                        Recovered with Voucher <span className="font-mono font-bold">{fb.recoveryVoucherCode}</span> (
                        {formatPKR(fb.recoveryVoucherPaisa || 0)}) — {fb.resolutionNotes}
                      </div>
                    ) : recoveringId === fb.id ? (
                      <div className="mt-2.5 pt-2.5 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-2">
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          value={voucherAmountPkr}
                          onChange={(e) => setVoucherAmountPkr(e.target.value)}
                          placeholder="Voucher PKR"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                        <input
                          value={recoveryNotes}
                          onChange={(e) => setRecoveryNotes(e.target.value)}
                          placeholder="Resolution notes"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                        <button
                          disabled={busy}
                          onClick={() => void handleIssueRecovery(fb.id)}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
                        >
                          Issue Voucher & WhatsApp
                        </button>
                      </div>
                    ) : (
                      <div className="mt-2">
                        <button
                          onClick={() => setRecoveringId(fb.id)}
                          className="px-3 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Issue Recovery Voucher
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: MYSTERY SHOPPER AUDITS */}
      {subTab === 'AUDITS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleSaveAudit} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Mystery Shopper Scorecard</h3>
              <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 text-xs font-black">
                {liveAuditPct}%
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={auditorAlias}
                onChange={(e) => setAuditorAlias(e.target.value)}
                placeholder="Auditor Alias"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <input
                value={auditShift}
                onChange={(e) => setAuditShift(e.target.value)}
                placeholder="Shift"
                className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="space-y-2">
              {auditSections.map((sec, idx) => (
                <div key={sec.section} className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-700 font-semibold">{sec.section}</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={sec.maxScore}
                      value={sec.score}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(sec.maxScore, Number(e.target.value) || 0));
                        setAuditSections((prev) => prev.map((p, i) => (i === idx ? { ...p, score: val } : p)));
                      }}
                      className="w-14 px-2 py-1 rounded border border-slate-300 text-xs text-right"
                    />
                    <span className="text-slate-400">/{sec.maxScore}</span>
                  </div>
                </div>
              ))}
            </div>
            <input
              value={auditHighlights}
              onChange={(e) => setAuditHighlights(e.target.value)}
              placeholder="Key strengths observed"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <input
              value={auditActions}
              onChange={(e) => setAuditActions(e.target.value)}
              placeholder="Corrective action items"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer"
            >
              + Submit Audit Scorecard
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Completed Mystery Shopper Audits</h3>
            {!data || data.audits.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No mystery audits logged yet.</p>
            ) : (
              <div className="space-y-3">
                {data.audits.map((a) => (
                  <div key={a.id} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/60">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-xs font-extrabold text-slate-900">{a.auditorAlias}</span> ·{' '}
                        <span className="text-xs text-slate-600">{a.shiftLabel} ({a.auditDate})</span>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg text-xs font-black ${
                          a.grade === 'A'
                            ? 'bg-emerald-100 text-emerald-800'
                            : a.grade === 'FAIL'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        Grade {a.grade} ({a.scorePct}%)
                      </span>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2 mt-2">
                      {a.sections.map((s) => (
                        <div key={s.section} className="text-[11px] bg-white rounded-lg px-2 py-1 border border-slate-200">
                          <span className="text-slate-600">{s.section}:</span>{' '}
                          <strong>{s.score}/{s.maxScore}</strong>
                        </div>
                      ))}
                    </div>
                    {a.actionItems && (
                      <div className="text-[11px] text-rose-700 mt-2 font-semibold">Action: {a.actionItems}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: STAFF TIP-POOL */}
      {subTab === 'TIPS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleCreateTipPool} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <Award className="w-4 h-4 text-emerald-600" /> Calculate Tip-Pool Split
            </h3>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Shift / Period Label</label>
              <input
                required
                value={tipPeriod}
                onChange={(e) => setTipPeriod(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Total Tip Pool (PKR)</label>
              <input
                type="number"
                min={1}
                value={tipTotalPkr}
                onChange={(e) => setTipTotalPkr(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Split Formula</label>
              <select
                value={tipRule}
                onChange={(e) => setTipRule(e.target.value as 'EQUAL' | 'ROLE_WEIGHTED')}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
              >
                <option value="ROLE_WEIGHTED">Role-Weighted (Waiters 3x, Kitchen 2x, Support 1x)</option>
                <option value="EQUAL">Equal Split Across All Active Staff</option>
              </select>
            </div>
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
            >
              + Calculate Exact Paisa Split
            </button>
          </form>

          <div ref={tipSheetRef} className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Tip-Pool Batches & Staff Payouts</h3>
              <button
                onClick={handlePrintTipSheet}
                className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print A4 Sheet
              </button>
            </div>
            {!data || data.tipBatches.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No tip-pool batches created yet.</p>
            ) : (
              <div className="space-y-4">
                {data.tipBatches.map((b) => (
                  <div key={b.id} className="rounded-xl border border-slate-200 p-3.5 bg-slate-50/50">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <div>
                        <span className="font-mono text-xs font-extrabold text-slate-900">{b.batchCode}</span> ·{' '}
                        <span className="text-xs font-bold text-slate-700">{b.periodLabel}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black text-emerald-700">{formatPKR(b.totalPoolPaisa)}</span>
                        {b.status === 'DRAFT' ? (
                          <button
                            disabled={busy}
                            onClick={() => void handleDistributeTipPool(b.id)}
                            className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                          >
                            Distribute & Post GL
                          </button>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            DISTRIBUTED · {b.journalId}
                          </span>
                        )}
                      </div>
                    </div>
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-[10px] text-slate-500 uppercase">
                          <th className="py-1">Staff</th>
                          <th className="py-1">Role</th>
                          <th className="py-1">Weight</th>
                          <th className="py-1 text-right">Share</th>
                        </tr>
                      </thead>
                      <tbody>
                        {b.allocations.map((row) => (
                          <tr key={row.staffId} className="border-b border-slate-100">
                            <td className="py-1 font-semibold text-slate-800">{row.staffName}</td>
                            <td className="py-1 text-slate-500">{row.role}</td>
                            <td className="py-1 text-slate-500">{row.weight}x</td>
                            <td className="py-1 text-right font-bold text-slate-900">{formatPKR(row.sharePaisa)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: VOUCHERS LEDGER & REDEMPTION */}
      {subTab === 'VOUCHERS' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={handleRedeemVoucher} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">Redeem Service Recovery Voucher</h3>
            <input
              required
              value={redeemCode}
              onChange={(e) => setRedeemCode(e.target.value)}
              placeholder="REC-XXXXXX"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono uppercase"
            />
            <input
              value={redeemOrderRef}
              onChange={(e) => setRedeemOrderRef(e.target.value)}
              placeholder="Order Reference"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
            />
            <button
              disabled={busy}
              type="submit"
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-extrabold cursor-pointer"
            >
              Verify & Redeem Single-Use Voucher
            </button>
          </form>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3">Issued Recovery Vouchers</h3>
            {!data || data.recoveryVouchers.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No recovery vouchers issued yet.</p>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                    <th className="py-2">Code</th>
                    <th className="py-2">Guest</th>
                    <th className="py-2">Amount</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recoveryVouchers.map((v) => (
                    <tr key={v.id} className="border-b border-slate-100">
                      <td className="py-2 font-mono font-bold text-slate-900">{v.code}</td>
                      <td className="py-2">
                        {v.customerName} <span className="text-slate-400">({v.customerPhone || 'N/A'})</span>
                      </td>
                      <td className="py-2 font-bold text-emerald-700">{formatPKR(v.amountPaisa)}</td>
                      <td className="py-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            v.status === 'ACTIVE'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {v.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
