import React, { useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  FileText,
  Percent,
  Plus,
  Printer,
  Send,
  ShieldCheck,
  Trash2,
  Truck,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import type { CorporateAccount, CorporateInvoiceRecord, SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';

interface CorporateB2BConsoleProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  onNotify: (msg: string) => void;
}

export const CorporateB2BConsole: React.FC<CorporateB2BConsoleProps> = ({
  ctx,
  onRefresh,
  onNotify,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState(false);

  // Create form fields
  const [companyName, setCompanyName] = useState('');
  const [ntn, setNtn] = useState('');
  const [strn, setStrn] = useState('');
  const [agreementType, setAgreementType] = useState<NonNullable<CorporateAccount['agreementType']>>('POSTPAID_MONTHLY');
  const [paymentTermsDays, setPaymentTermsDays] = useState('30');
  const [creditLimitPkr, setCreditLimitPkr] = useState('250000');
  const [whtPercent, setWhtPercent] = useState('4.5');
  const [specialDiscountPct, setSpecialDiscountPct] = useState('10');
  const [freeDelivery, setFreeDelivery] = useState(true);
  const [waiveServiceCharge, setWaiveServiceCharge] = useState(false);
  const [focalPersonName, setFocalPersonName] = useState('');
  const [focalPersonPhone, setFocalPersonPhone] = useState('');
  const [focalPersonEmail, setFocalPersonEmail] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [contractEndDate, setContractEndDate] = useState(
    new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10)
  );

  // Settle WHT modal state
  const [settleCorp, setSettleCorp] = useState<CorporateAccount | null>(null);
  const [whtChallanRef, setWhtChallanRef] = useState('');
  const [bankTransferRef, setBankTransferRef] = useState('');

  // Prepaid Top-Up modal state
  const [topupCorp, setTopupCorp] = useState<CorporateAccount | null>(null);
  const [topupPkr, setTopupPkr] = useState('50000');
  const [topupBankRef, setTopupBankRef] = useState('');

  // Printable A4 Branded Corporate Invoice modal
  const [invoiceModal, setInvoiceModal] = useState<{
    corp: CorporateAccount;
    invoice: CorporateInvoiceRecord;
  } | null>(null);
  const invoicePrintRef = useRef<HTMLDivElement>(null);

  const totalUnbilled = ctx.corporates.reduce((s, c) => s + c.unbilledBalancePaisa, 0);
  const totalLimit = ctx.corporates.reduce((s, c) => s + c.creditLimitPaisa, 0);

  const handleCreateCorporate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !ntn.trim()) return onNotify('Company Name and NTN are required.');
    setBusy(true);
    try {
      const res = await fetch('/api/v1/corporate-b2b', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: companyName.trim(),
          ntn: ntn.trim(),
          strn: strn.trim() || undefined,
          agreementType,
          paymentTermsDays: Number(paymentTermsDays) || 30,
          creditLimitPkr: Number(creditLimitPkr) || 100000,
          whtPercent: Number(whtPercent) || 0,
          specialDiscountPct: Number(specialDiscountPct) || 0,
          freeDelivery,
          waiveServiceCharge,
          focalPersonName: focalPersonName.trim() || undefined,
          focalPersonPhone: focalPersonPhone.trim() || undefined,
          focalPersonEmail: focalPersonEmail.trim() || undefined,
          billingAddress: billingAddress.trim() || undefined,
          contractEndDate: contractEndDate || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onNotify(data.message || 'Could not create corporate client');
      if (data.context) onRefresh(data.context);
      setCompanyName('');
      setNtn('');
      setStrn('');
      setFocalPersonName('');
      setFocalPersonPhone('');
      setFocalPersonEmail('');
      setBillingAddress('');
      setShowCreate(false);
      onNotify(`Created Corporate B2B client ${data.corporate?.companyName}!`);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadCorpLogo = async (corpId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('targetType', 'CORPORATE_LOGO');
    fd.append('targetId', corpId);
    const res = await fetch('/api/v1/media/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) return onNotify(data.message || 'Logo upload failed');
    if (data.context) onRefresh(data.context);
    onNotify('Corporate client logo uploaded!');
  };

  const handleToggleStatus = async (corp: CorporateAccount) => {
    const nextStatus = (corp.status || 'ACTIVE') === 'ACTIVE' ? 'ON_HOLD' : 'ACTIVE';
    const res = await fetch(`/api/v1/corporate-b2b/${corp.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    const data = await res.json();
    if (res.ok && data.context) {
      onRefresh(data.context);
      onNotify(`${corp.companyName} marked ${nextStatus}.`);
    }
  };

  const handleGenerateInvoice = async (corp: CorporateAccount, sendWhatsApp: boolean) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/corporate-b2b/${corp.id}/generate-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          billingMonth: new Date().toISOString().slice(0, 7),
          sendWhatsApp,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onNotify(data.message || 'Failed to generate invoice');
      if (data.context) onRefresh(data.context);
      setInvoiceModal({ corp: data.corporate, invoice: data.invoice });
      onNotify(
        `Generated Tax Invoice ${data.invoice.invoiceNumber}${sendWhatsApp ? ' + WhatsApp sent!' : ''}`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSettleWht = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleCorp) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/corporate-b2b/${settleCorp.id}/settle-wht`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          whtChallanRef: whtChallanRef.trim() || undefined,
          bankTransferRef: bankTransferRef.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onNotify(data.message || 'Settlement failed');
      if (data.context) onRefresh(data.context);
      onNotify(
        `Settled ${settleCorp.companyName} — Net IBFT ${formatPKR(data.breakdown.netReceivablePaisa)} + WHT ${formatPKR(data.breakdown.whtPaisa)} booked to GL!`
      );
      setSettleCorp(null);
      setWhtChallanRef('');
      setBankTransferRef('');
    } finally {
      setBusy(false);
    }
  };

  const handleTopup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topupCorp) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/corporate-b2b/${topupCorp.id}/topup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountPkr: Number(topupPkr) || 0,
          bankRef: topupBankRef.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onNotify(data.message || 'Top-up failed');
      if (data.context) onRefresh(data.context);
      onNotify(`Credited Rs ${Number(topupPkr).toLocaleString('en-PK')} to ${topupCorp.companyName} Prepaid Wallet!`);
      setTopupCorp(null);
      setTopupBankRef('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-indigo-600" />
            Corporate B2B Clients, Agreements &amp; WHT Tax Invoicing
          </h3>
          <p className="text-xs text-slate-500">
            Postpaid / Prepaid / Meal Subsidy contracts with auto-applied POS Special Discounts, Free Delivery perks, Branded A4 Tax Invoices &amp; WHT Challan GL
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Corporate Agreement
        </button>
      </div>

      {/* Portfolio KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
          <span className="text-slate-500 font-semibold block">Corporate Clients</span>
          <span className="text-lg font-bold text-slate-900">{ctx.corporates.length} Accounts</span>
        </div>
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
          <span className="text-slate-500 font-semibold block">Unbilled Receivables</span>
          <span className="text-lg font-bold font-mono-tabular text-amber-700">{formatPKR(totalUnbilled)}</span>
        </div>
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
          <span className="text-slate-500 font-semibold block">Total Credit Line</span>
          <span className="text-lg font-bold font-mono-tabular text-indigo-700">{formatPKR(totalLimit)}</span>
        </div>
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
          <span className="text-slate-500 font-semibold block">Free Delivery Perks</span>
          <span className="text-lg font-bold text-emerald-700">
            {ctx.corporates.filter((c) => c.freeDelivery).length} Active
          </span>
        </div>
      </div>

      {/* Create Form */}
      {showCreate && (
        <form onSubmit={handleCreateCorporate} className="p-4 bg-indigo-50/40 border border-indigo-200 rounded-xl space-y-3 text-xs">
          <h4 className="font-bold text-indigo-950">Create Corporate B2B Client Agreement</h4>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <input
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Company Name (e.g. Systems Limited)"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg"
              required
            />
            <input
              value={ntn}
              onChange={(e) => setNtn(e.target.value)}
              placeholder="NTN (e.g. 42101-8829102-1)"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg"
              required
            />
            <input
              value={strn}
              onChange={(e) => setStrn(e.target.value)}
              placeholder="STRN (Optional)"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg"
            />
            <select
              value={agreementType}
              onChange={(e) => setAgreementType(e.target.value as NonNullable<CorporateAccount['agreementType']>)}
              className="h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
            >
              <option value="POSTPAID_MONTHLY">Postpaid Monthly Credit</option>
              <option value="PREPAID_WALLET">Prepaid Corporate Wallet</option>
              <option value="SUBSIDIZED_MEAL">Employee Meal Subsidy</option>
              <option value="EVENT_CATERING">Recurring Event / Catering</option>
            </select>
            <input
              type="number"
              value={creditLimitPkr}
              onChange={(e) => setCreditLimitPkr(e.target.value)}
              placeholder="Credit Limit (PKR)"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg font-mono-tabular"
            />
            <input
              type="number"
              value={paymentTermsDays}
              onChange={(e) => setPaymentTermsDays(e.target.value)}
              placeholder="Payment Terms (Days, e.g. 30)"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg font-mono-tabular"
            />
            <input
              type="number"
              step="0.5"
              value={specialDiscountPct}
              onChange={(e) => setSpecialDiscountPct(e.target.value)}
              placeholder="Special POS Discount %"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg font-mono-tabular"
            />
            <input
              type="number"
              step="0.5"
              value={whtPercent}
              onChange={(e) => setWhtPercent(e.target.value)}
              placeholder="WHT % (e.g. 4.5)"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg font-mono-tabular"
            />
            <input
              type="date"
              value={contractEndDate}
              onChange={(e) => setContractEndDate(e.target.value)}
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg"
              title="Contract Expiry Date"
            />
            <input
              value={focalPersonName}
              onChange={(e) => setFocalPersonName(e.target.value)}
              placeholder="Focal Person Name"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg"
            />
            <input
              value={focalPersonPhone}
              onChange={(e) => setFocalPersonPhone(e.target.value)}
              placeholder="Focal WhatsApp Phone"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg"
            />
            <input
              value={billingAddress}
              onChange={(e) => setBillingAddress(e.target.value)}
              placeholder="Office Billing Address"
              className="h-9 px-3 bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={freeDelivery}
                  onChange={(e) => setFreeDelivery(e.target.checked)}
                />
                Free Corporate Delivery (Auto-Waive Fee in POS)
              </label>
              <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={waiveServiceCharge}
                  onChange={(e) => setWaiveServiceCharge(e.target.checked)}
                />
                Waive Service Charge
              </label>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-3 py-1.5 text-slate-600 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg cursor-pointer"
              >
                Save Corporate Agreement
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Corporate Client Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {ctx.corporates.map((corp) => {
          const utilPct =
            corp.creditLimitPaisa > 0
              ? Math.min(100, Math.round((corp.unbilledBalancePaisa / corp.creditLimitPaisa) * 100))
              : 0;
          const status = corp.status || 'ACTIVE';
          return (
            <div key={corp.id} className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/40">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  {corp.logoUrl ? (
                    <img
                      src={corp.logoUrl}
                      alt={corp.companyName}
                      className="w-11 h-11 rounded-lg object-contain bg-white border border-slate-200 p-1"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-sm">
                      {corp.companyName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <h4 className="font-bold text-slate-900 text-sm">{corp.companyName}</h4>
                    <p className="text-[11px] text-slate-500">
                      NTN: {corp.ntn}
                      {corp.strn ? ` · STRN: ${corp.strn}` : ''} · {corp.agreementType || 'POSTPAID_MONTHLY'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="px-2 py-1 bg-white border border-slate-200 hover:bg-slate-100 rounded-md text-[11px] font-semibold text-slate-700 cursor-pointer flex items-center gap-1">
                    <Upload className="w-3 h-3" />
                    Logo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadCorpLogo(corp.id, f);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleToggleStatus(corp)}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                      status === 'ACTIVE'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {status}
                  </button>
                </div>
              </div>

              {/* Perks Badges */}
              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                {(corp.specialDiscountPct || 0) > 0 && (
                  <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded-full flex items-center gap-1">
                    <Percent className="w-3 h-3" /> {corp.specialDiscountPct}% POS Discount
                  </span>
                )}
                {corp.freeDelivery && (
                  <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded-full flex items-center gap-1">
                    <Truck className="w-3 h-3" /> Free Delivery
                  </span>
                )}
                <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-full">
                  Net {corp.paymentTermsDays ?? 30} Days · WHT {corp.whtPercent}%
                </span>
                {(corp.prepaidWalletPaisa || 0) > 0 && (
                  <span className="px-2 py-0.5 bg-purple-50 text-purple-700 rounded-full">
                    Prepaid Wallet: {formatPKR(corp.prepaidWalletPaisa || 0)}
                  </span>
                )}
              </div>

              {/* Credit Utilization Bar */}
              <div className="space-y-1 text-xs">
                <div className="flex justify-between font-mono-tabular">
                  <span className="text-slate-600">
                    Unbilled: <strong className="text-amber-700">{formatPKR(corp.unbilledBalancePaisa)}</strong>
                  </span>
                  <span className="text-slate-500">
                    Limit: {formatPKR(corp.creditLimitPaisa)} ({utilPct}%)
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${utilPct >= 85 ? 'bg-rose-500' : 'bg-indigo-600'}`}
                    style={{ width: `${utilPct}%` }}
                  />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGenerateInvoice(corp, false)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  A4 Tax Invoice
                </button>
                {corp.focalPersonPhone && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleGenerateInvoice(corp, true)}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    WhatsApp Invoice
                  </button>
                )}
                {corp.unbilledBalancePaisa > 0 && (
                  <button
                    type="button"
                    onClick={() => setSettleCorp(corp)}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Settle w/ WHT Challan
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTopupCorp(corp)}
                  className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  Top-Up
                </button>
                {corp.unbilledBalancePaisa === 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch(`/api/v1/corporate-b2b/${corp.id}`, { method: 'DELETE' });
                      const data = await res.json();
                      if (res.ok && data.context) {
                        onRefresh(data.context);
                        onNotify(`Deleted ${corp.companyName}`);
                      }
                    }}
                    className="ml-auto p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                    title="Delete Corporate Account"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* WHT Challan Settlement Modal */}
      {settleCorp && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleSettleWht} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                Settle {settleCorp.companyName} (WHT {settleCorp.whtPercent}%)
              </h4>
              <button type="button" onClick={() => setSettleCorp(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-50 rounded-lg space-y-1 font-mono-tabular">
              <div className="flex justify-between">
                <span>Gross Receivable:</span>
                <strong>{formatPKR(settleCorp.unbilledBalancePaisa)}</strong>
              </div>
              <div className="flex justify-between text-amber-700">
                <span>WHT Deducted ({settleCorp.whtPercent}% → GL 1160):</span>
                <strong>
                  {formatPKR(Math.round((settleCorp.unbilledBalancePaisa * settleCorp.whtPercent) / 100))}
                </strong>
              </div>
              <div className="flex justify-between text-emerald-700 border-t border-slate-200 pt-1">
                <span>Net IBFT Received (GL 1020):</span>
                <strong>
                  {formatPKR(
                    settleCorp.unbilledBalancePaisa -
                      Math.round((settleCorp.unbilledBalancePaisa * settleCorp.whtPercent) / 100)
                  )}
                </strong>
              </div>
            </div>
            <input
              value={whtChallanRef}
              onChange={(e) => setWhtChallanRef(e.target.value)}
              placeholder="FBR / PRA WHT Challan PSID # (e.g. PSID-2026-88412)"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg"
            />
            <input
              value={bankTransferRef}
              onChange={(e) => setBankTransferRef(e.target.value)}
              placeholder="Bank IBFT / Cheque Reference #"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg cursor-pointer"
            >
              Confirm Settlement &amp; Post Balanced GL
            </button>
          </form>
        </div>
      )}

      {/* Prepaid Wallet Top-Up Modal */}
      {topupCorp && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleTopup} className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-3 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">Prepaid Wallet Top-Up — {topupCorp.companyName}</h4>
              <button type="button" onClick={() => setTopupCorp(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="number"
              value={topupPkr}
              onChange={(e) => setTopupPkr(e.target.value)}
              placeholder="Amount in PKR"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg font-mono-tabular"
              required
            />
            <input
              value={topupBankRef}
              onChange={(e) => setTopupBankRef(e.target.value)}
              placeholder="Bank IBFT Reference #"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full h-10 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg cursor-pointer"
            >
              Credit Prepaid Wallet (GL 1020 / 2310)
            </button>
          </form>
        </div>
      )}

      {/* Branded A4 Corporate Tax Invoice Print Modal (Isolated Print Engine) */}
      {invoiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between no-print">
              <span className="text-xs font-bold text-indigo-700 uppercase">Branded A4 Corporate Tax Invoice</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (invoicePrintRef.current) {
                      printElementInIsolation(invoicePrintRef.current, {
                        title: `Tax Invoice ${invoiceModal.invoice.invoiceNumber}`,
                        pageSize: 'A4',
                      });
                    }
                  }}
                  className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF (A4)
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceModal(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div ref={invoicePrintRef} className="p-6 border border-slate-200 rounded-xl space-y-5 text-xs text-slate-800">
              <div className="flex items-start justify-between border-b border-slate-200 pb-4">
                <div className="flex items-center gap-3">
                  {ctx.enterpriseProfile?.logoUrl && (
                    <img
                      src={ctx.enterpriseProfile?.logoUrl}
                      alt="Business Logo"
                      className="h-12 w-auto object-contain"
                    />
                  )}
                  <div>
                    <h2 className="text-lg font-extrabold text-slate-900">{ctx.branchName}</h2>
                    <p className="text-slate-500">
                      {ctx.businessProfile?.ntn ? `NTN: ${ctx.businessProfile.ntn}` : 'Zill Bill Corporate Billing'}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-base font-extrabold text-indigo-700">CORPORATE TAX INVOICE</p>
                  <p className="font-mono font-bold">{invoiceModal.invoice.invoiceNumber}</p>
                  <p className="text-slate-500">Period: {invoiceModal.invoice.billingMonth} · Due: {invoiceModal.invoice.dueDate}</p>
                </div>
              </div>

              <div className="flex items-start justify-between bg-slate-50 p-4 rounded-lg">
                <div>
                  <p className="text-[10px] uppercase font-bold text-slate-400">Billed To</p>
                  <p className="text-sm font-bold text-slate-900">{invoiceModal.corp.companyName}</p>
                  <p>NTN: {invoiceModal.corp.ntn}{invoiceModal.corp.strn ? ` · STRN: ${invoiceModal.corp.strn}` : ''}</p>
                  {invoiceModal.corp.billingAddress && <p className="text-slate-500">{invoiceModal.corp.billingAddress}</p>}
                  {invoiceModal.corp.focalPersonName && (
                    <p className="text-slate-500">
                      Attn: {invoiceModal.corp.focalPersonName} ({invoiceModal.corp.focalPersonPhone || ''})
                    </p>
                  )}
                </div>
                {invoiceModal.corp.logoUrl && (
                  <img src={invoiceModal.corp.logoUrl} alt="Client Logo" className="h-12 w-auto object-contain" />
                )}
              </div>

              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-left">
                    <th className="p-2.5 border border-slate-200">Description</th>
                    <th className="p-2.5 border border-slate-200 text-right">Amount (PKR)</th>
                  </tr>
                </thead>
                <tbody className="font-mono-tabular">
                  <tr>
                    <td className="p-2.5 border border-slate-200">
                      Corporate Catering / Meal Orders ({invoiceModal.invoice.billingMonth})
                    </td>
                    <td className="p-2.5 border border-slate-200 text-right font-semibold">
                      {formatPKR(invoiceModal.invoice.grossPaisa)}
                    </td>
                  </tr>
                  <tr>
                    <td className="p-2.5 border border-slate-200 text-amber-800">
                      Less: Withholding Tax (WHT @ {invoiceModal.invoice.whtPercent}%) — Challan to be furnished
                    </td>
                    <td className="p-2.5 border border-slate-200 text-right text-amber-800">
                      − {formatPKR(invoiceModal.invoice.whtPaisa)}
                    </td>
                  </tr>
                  <tr className="bg-indigo-50 font-bold text-sm">
                    <td className="p-3 border border-slate-200 text-indigo-950">Net Amount Payable via Bank IBFT</td>
                    <td className="p-3 border border-slate-200 text-right text-indigo-900">
                      {formatPKR(invoiceModal.invoice.netReceivablePaisa)}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="flex items-center justify-between pt-4 border-t border-slate-200 text-[11px] text-slate-500">
                <span>Payment Terms: Net {invoiceModal.corp.paymentTermsDays ?? 30} Days · Computer-generated invoice</span>
                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Status: {invoiceModal.invoice.status}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
