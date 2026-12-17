import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Globe,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';

type SupportedCurrency = 'PKR' | 'SAR' | 'AED' | 'USD' | 'GBP';

interface BillingOpsOverview {
  state: {
    currencyProfile: {
      billingCountry: string;
      legalEntityId: string;
      activeCurrency: SupportedCurrency;
      verifiedEvidenceRef: string | null;
    };
    pricebooks: Array<{
      id: string;
      currency: SupportedCurrency;
      versionNumber: number;
      eligibleCountries: string[];
      starterMonthlyMinor: number | null;
      growthMonthlyMinor: number | null;
      proMonthlyMinor: number | null;
      extraBranchMinor: number | null;
      franchiseOutletMinor: number | null;
      franchiseHqMinor: number | null;
      isPublished: boolean;
    }>;
    wallets: Array<{
      id: string;
      currency: SupportedCurrency;
      balanceMinor: number;
      reservedMinor: number;
      creditLimitMinor: number;
      status: string;
    }>;
    walletEntries: Array<{
      id: string;
      entryType: string;
      currency: SupportedCurrency;
      deltaMinor: number;
      balanceAfterMinor: number;
      note?: string;
      createdAt: string;
    }>;
    invoices: Array<{
      id: string;
      invoiceNumber: string;
      currency: SupportedCurrency;
      totalMinor: number;
      paidMinor: number;
      balanceDueMinor: number;
      taxMinor: number;
      status: string;
      dueAt: string;
    }>;
    bankSlips: Array<{
      id: string;
      invoiceId: string;
      currency: SupportedCurrency;
      claimedAmountMinor: number;
      bankReference: string;
      submittedBy: string;
      approvedBy: string | null;
      status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
      version: number;
      submittedAt: string;
    }>;
    collectionAttempts: Array<{
      id: string;
      invoiceId: string;
      channel: string;
      provider: string;
      status: string;
      errorCode: string | null;
      errorMessage: string | null;
      attemptedAt: string;
    }>;
    providerConfigs: Record<
      'STRIPE_BILLING' | 'PAYFAST' | 'PAYTABS',
      {
        provider: string;
        enabled: boolean;
        environment: string;
        apiKeyConfigured: boolean;
        webhookSecretConfigured: boolean;
      }
    >;
    sendqonConfig: {
      enabled: boolean;
      channel: string;
      apiKeyConfigured: boolean;
      recipientPhoneE164: string | null;
    };
  };
  continuity: {
    posCheckoutAllowedMidShift: boolean;
    offlineContinuityAllowed: boolean;
    openOverdueInvoices: number;
    softDegradationActive: boolean;
  };
  conservation: {
    conserved: boolean;
    walletBalanceMinor: number;
    ledgerSumMinor: number;
    entryCount: number;
  };
}

function formatMinor(minor: number | null, currency: string): string {
  if (minor === null || minor === undefined) return 'Not configured';
  return `${currency} ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function BillingOperationsCenterPanel({
  mode = 'RESTAURANT_ADMIN',
}: {
  mode?: 'TENANT' | 'SUPER_ADMIN' | 'RESTAURANT_ADMIN';
}) {
  const [data, setData] = useState<BillingOpsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  const [slipInvoiceId, setSlipInvoiceId] = useState('');
  const [slipAmountMajor, setSlipAmountMajor] = useState('');
  const [slipRef, setSlipRef] = useState('');
  const [slipKey, setSlipKey] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch('/api/v1/billing-operations/overview', { credentials: 'include' });
      if (res.status === 403) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Failed to load billing operations data.');
        setLoading(false);
        return;
      }
      setData(json as BillingOpsOverview);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSubmitBankSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slipInvoiceId || !slipAmountMajor || !slipRef || !slipKey) return;
    setBusy(true);
    setBanner(null);
    try {
      const claimedAmountMinor = Math.round(Number(slipAmountMajor) * 100);
      const fakeHex = Array.from(new TextEncoder().encode(`${slipKey}:${slipRef}`))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .padEnd(64, '0')
        .slice(0, 64);
      const res = await fetch('/api/v1/billing-operations/bank-slips', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceId: slipInvoiceId,
          claimedAmountMinor,
          bankReference: slipRef,
          privateStorageKey: slipKey,
          receiptSha256: fakeHex,
          idempotencyKey: `ui_slip_${slipInvoiceId}_${slipRef}`,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Bank slip submission failed.' });
      } else {
        setBanner({ kind: 'ok', msg: 'Bank slip queued for verification. No balance is credited until reviewed.' });
        setSlipAmountMajor('');
        setSlipRef('');
        setSlipKey('');
        await loadOverview();
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleDecideSlip = async (slipId: string, version: number, decision: 'APPROVE' | 'REJECT') => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/billing-operations/bank-slips/${encodeURIComponent(slipId)}/decision`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, expectedVersion: version }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Decision failed.' });
      } else {
        setBanner({ kind: 'ok', msg: `Bank slip ${decision === 'APPROVE' ? 'approved and allocated' : 'rejected'}.` });
        await loadOverview();
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        <RefreshCw className="h-4 w-4 animate-spin" />
        Loading billing centre, usage wallets, and provider controls...
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        <div className="flex items-center gap-2 font-bold">
          <AlertTriangle className="h-4 w-4" />
          Access Restricted
        </div>
        <p className="mt-1">Your account role does not have permission to view billing operations.</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900">
        <div className="font-bold">Unable to load Billing Operations</div>
        <p className="mt-1">{error || 'No billing operations data returned.'}</p>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="mt-3 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
        >
          Retry
        </button>
      </div>
    );
  }

  const { state, continuity, conservation } = data;
  const activeWallet = state.wallets.find((w) => w.currency === state.currencyProfile.activeCurrency) || state.wallets[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#101820] bg-[#101820] p-5 text-white">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C8F546]">
            <Wallet className="h-4 w-4" />
            Billing Operations & Usage Centre
          </div>
          <h2 className="mt-1 text-xl font-bold">
            Multi-Currency Pricebooks, Usage Wallets, Invoices & Collections
          </h2>
          <p className="mt-0.5 text-xs text-slate-300">
            Billing Country: {state.currencyProfile.billingCountry} • Active Currency: {state.currencyProfile.activeCurrency} • POS Checkout Mid-Shift Protection: {continuity.posCheckoutAllowedMidShift ? 'Active' : 'Inactive'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {banner.msg}
        </div>
      )}

      {/* Top KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-semibold text-slate-500">Usage Wallet Balance</div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {activeWallet ? formatMinor(activeWallet.balanceMinor, activeWallet.currency) : 'No wallet'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Reserved: {activeWallet ? formatMinor(activeWallet.reservedMinor, activeWallet.currency) : '0.00'} • Ledger: {conservation.conserved ? 'Balanced' : 'Mismatch'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-semibold text-slate-500">Open Invoices</div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {state.invoices.filter((i) => i.status === 'OPEN' || i.status === 'PARTIALLY_PAID').length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Overdue: {continuity.openOverdueInvoices} • Tax applies only when a fiscal plugin is active
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-semibold text-slate-500">Bank-Slip Review Queue</div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {state.bankSlips.filter((s) => s.status === 'PENDING_REVIEW').length} Pending
          </div>
          <div className="mt-1 text-xs text-slate-500">Maker-checker enforced; no auto-credit on upload</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-semibold text-slate-500">Dunning Channel</div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            Sendqon ({state.sendqonConfig.enabled && state.sendqonConfig.apiKeyConfigured ? 'Configured' : 'Unconfigured'})
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Attempts recorded: {state.collectionAttempts.length}
          </div>
        </div>
      </div>

      {/* Regional Pricebooks */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Globe className="h-4 w-4 text-slate-600" />
          Regional Pricebooks (PKR / SAR / AED / USD / GBP)
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Canonical PKR pricing is active. International currencies remain unconfigured until published by a Platform Administrator.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Currency</th>
                <th className="py-2 pr-3">Countries</th>
                <th className="py-2 pr-3">Starter</th>
                <th className="py-2 pr-3">Growth</th>
                <th className="py-2 pr-3">Pro</th>
                <th className="py-2 pr-3">Extra Branch</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {state.pricebooks.map((pb) => (
                <tr key={pb.id} className="border-b border-slate-100">
                  <td className="py-2 pr-3 font-semibold text-slate-900">{pb.currency} (v{pb.versionNumber})</td>
                  <td className="py-2 pr-3">{pb.eligibleCountries.join(', ')}</td>
                  <td className="py-2 pr-3">{formatMinor(pb.starterMonthlyMinor, pb.currency)}</td>
                  <td className="py-2 pr-3">{formatMinor(pb.growthMonthlyMinor, pb.currency)}</td>
                  <td className="py-2 pr-3">{formatMinor(pb.proMonthlyMinor, pb.currency)}</td>
                  <td className="py-2 pr-3">{formatMinor(pb.extraBranchMinor, pb.currency)}</td>
                  <td className="py-2">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        pb.isPublished ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {pb.isPublished ? 'Published' : 'Unconfigured'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment Providers (Validate-or-Error) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <CreditCard className="h-4 w-4 text-slate-600" />
          Payment Providers (Validate-or-Error)
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {(['STRIPE_BILLING', 'PAYFAST', 'PAYTABS'] as const).map((key) => {
            const cfg = state.providerConfigs[key];
            return (
              <div key={key} className="rounded-xl border border-slate-200 p-3 text-xs">
                <div className="font-bold text-slate-900">{key.replace('_', ' ')}</div>
                <div className="mt-1 text-slate-600">
                  Status: {cfg.enabled ? 'Enabled' : 'Disabled'} ({cfg.environment})
                </div>
                <div className="mt-0.5 text-slate-500">
                  API Key: {cfg.apiKeyConfigured ? 'Configured' : 'Missing'} • Webhook Secret: {cfg.webhookSecretConfigured ? 'Configured' : 'Missing'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bank-Slip Verification Queue */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <FileCheck2 className="h-4 w-4 text-slate-600" />
          Bank-Slip Submission & Maker-Checker Queue
        </div>

        <form onSubmit={handleSubmitBankSlip} className="mt-3 grid gap-2 sm:grid-cols-5">
          <input
            type="text"
            placeholder="Invoice ID"
            value={slipInvoiceId}
            onChange={(e) => setSlipInvoiceId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <input
            type="number"
            step="0.01"
            placeholder="Amount"
            value={slipAmountMajor}
            onChange={(e) => setSlipAmountMajor(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <input
            type="text"
            placeholder="Bank Reference"
            value={slipRef}
            onChange={(e) => setSlipRef(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <input
            type="text"
            placeholder="Private Storage Key"
            value={slipKey}
            onChange={(e) => setSlipKey(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
          />
          <button
            type="submit"
            disabled={busy || !slipInvoiceId || !slipAmountMajor || !slipRef || !slipKey}
            className="rounded-lg bg-[#101820] px-3 py-1.5 text-xs font-semibold text-[#C8F546] disabled:opacity-50"
          >
            Submit Bank Slip
          </button>
        </form>

        {state.bankSlips.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">No bank slips submitted yet.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {state.bankSlips.map((slip) => (
              <div
                key={slip.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900">
                    {slip.bankReference} • {formatMinor(slip.claimedAmountMinor, slip.currency)}
                  </div>
                  <div className="text-slate-500">
                    Invoice: {slip.invoiceId} • Submitted by: {slip.submittedBy} • Status: {slip.status} (v{slip.version})
                  </div>
                </div>
                {slip.status === 'PENDING_REVIEW' && (mode === 'SUPER_ADMIN' || mode === 'RESTAURANT_ADMIN') && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecideSlip(slip.id, slip.version, 'APPROVE')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecideSlip(slip.id, slip.version, 'REJECT')}
                      className="rounded-lg bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Invoices & Wallet Ledger */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Building2 className="h-4 w-4 text-slate-600" />
            Invoices
          </div>
          {state.invoices.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No invoices issued yet.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {state.invoices.map((inv) => (
                <div key={inv.id} className="rounded-xl border border-slate-100 p-3 text-xs">
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>{inv.invoiceNumber}</span>
                    <span>{inv.status}</span>
                  </div>
                  <div className="mt-1 text-slate-500">
                    Total: {formatMinor(inv.totalMinor, inv.currency)} • Balance Due: {formatMinor(inv.balanceDueMinor, inv.currency)} • Tax: {formatMinor(inv.taxMinor, inv.currency)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-slate-600" />
            Wallet Ledger History
          </div>
          {state.walletEntries.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No wallet ledger entries recorded yet.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {state.walletEntries.slice(-10).reverse().map((e) => (
                <div key={e.id} className="flex justify-between rounded-xl border border-slate-100 p-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{e.entryType}</div>
                    <div className="text-slate-500">{e.note || e.id}</div>
                  </div>
                  <div className="text-right">
                    <div className={`font-semibold ${e.deltaMinor >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {e.deltaMinor >= 0 ? '+' : ''}
                      {formatMinor(e.deltaMinor, e.currency)}
                    </div>
                    <div className="text-slate-500">Bal: {formatMinor(e.balanceAfterMinor, e.currency)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
