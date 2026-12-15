import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Crown,
  Gift,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

type SubTab = 'CHURN_RADAR' | 'WINBACK_CAMPAIGNS' | 'LOYALTY_TIERS';
type RiskFilter = 'ALL' | 'CRITICAL_CHURN' | 'AT_RISK' | 'ACTIVE_LOYAL';

interface LoyaltyTierRule {
  tierCode: 'BRONZE' | 'SILVER' | 'GOLD' | 'VIP_PLATINUM';
  displayName: string;
  minLifetimeSpendPaisa: number;
  minVisits: number;
  cashbackPct: number;
  birthdayBonusPaisa: number;
  priorityWaitlist: boolean;
  updatedAt: string;
}

interface CustomerChurnRadarRow {
  customerId: string;
  customerName: string;
  phone: string;
  totalVisits: number;
  lifetimeSpendPaisa: number;
  avgBasketPaisa: number;
  daysSinceLastVisit: number;
  expectedCycleDays: number;
  churnScore: number;
  riskLevel: 'ACTIVE_LOYAL' | 'AT_RISK' | 'CRITICAL_CHURN';
  tierCode: 'BRONZE' | 'SILVER' | 'GOLD' | 'VIP_PLATINUM';
  tierName: string;
  cashbackPct: number;
  loyaltyCashbackPaisa: number;
  nextTierName: string | null;
  spendToNextTierPaisa: number;
  recommendedOfferType: 'CASHBACK_CREDIT' | 'PERCENT_DISCOUNT' | 'FREE_DESSERT_VOUCHER';
  recommendedIncentivePaisa: number;
  favoriteCategory: string;
}

interface WinBackRecipient {
  customerId: string;
  customerName: string;
  phone: string;
  tierCode: string;
  voucherCode: string;
  messagePreview: string;
  status: 'SENT' | 'REDEEMED';
  redeemedAt?: string;
  recoveredOrderPaisa?: number;
}

interface WinBackCampaign {
  id: string;
  campaignCode: string;
  campaignName: string;
  targetSegment: string;
  channel: 'WHATSAPP' | 'SMS' | 'BOTH';
  incentivePaisa: number;
  expiryDate: string;
  creditCashbackNow: boolean;
  recipientsCount: number;
  redeemedCount: number;
  projectedCostPaisa: number;
  recoveredRevenuePaisa: number;
  roiPct: number;
  journalId?: string;
  recipients: WinBackRecipient[];
  createdAt: string;
}

interface LoyaltyBonusLog {
  id: string;
  customerId: string;
  customerName: string;
  bonusPaisa: number;
  reason: string;
  journalId: string;
  createdAt: string;
}

interface CrmChurnOverview {
  kpis: {
    totalCustomers: number;
    criticalChurnCount: number;
    atRiskCount: number;
    vipCount: number;
    campaignsLaunched: number;
    recoveredRevenuePaisa: number;
    totalLoyaltyLiabilityPaisa: number;
  };
  churnRadar: CustomerChurnRadarRow[];
  tierRules: LoyaltyTierRule[];
  campaigns: WinBackCampaign[];
  bonusLogs: LoyaltyBonusLog[];
}

export function CrmChurnLoyaltyHub({ ctx }: { ctx: SystemContextPayload }) {
  const [subTab, setSubTab] = useState<SubTab>('CHURN_RADAR');
  const [data, setData] = useState<CrmChurnOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('ALL');

  // Campaign form state
  const [campaignName, setCampaignName] = useState('VIP Weekend Win-Back');
  const [targetSegment, setTargetSegment] = useState<'CRITICAL_CHURN' | 'AT_RISK' | 'VIP_LAPSED' | 'ALL_AT_RISK'>('ALL_AT_RISK');
  const [channel, setChannel] = useState<'WHATSAPP' | 'SMS' | 'BOTH'>('WHATSAPP');
  const [incentivePkr, setIncentivePkr] = useState('500');
  const [expiryDays, setExpiryDays] = useState('14');
  const [creditCashbackNow, setCreditCashbackNow] = useState(true);
  const [messageTemplate, setMessageTemplate] = useState(
    'Assalam-o-Alaikum {{name}}! We miss you at {{branch}}. Enjoy PKR {{offer}} off on your next visit with code {{voucher}} (valid till {{expiry}}).'
  );
  const [redeemOrderPkr, setRedeemOrderPkr] = useState('4500');

  // Tier draft edits
  const [tierDrafts, setTierDrafts] = useState<Record<string, LoyaltyTierRule>>({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/crm-churn/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to load CRM churn overview.' });
      } else {
        setData(json);
        const drafts: Record<string, LoyaltyTierRule> = {};
        for (const r of json.tierRules || []) {
          drafts[r.tierCode] = { ...r };
        }
        setTierDrafts(drafts);
      }
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleGrantVipBonus = async (row: CustomerChurnRadarRow) => {
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/crm-churn/customers/${encodeURIComponent(row.customerId)}/bonus`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bonusPaisa: row.recommendedIncentivePaisa,
          reason: `Automated Retention Bonus (${row.riskLevel})`,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Could not grant bonus.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Credited ${formatPKR(row.recommendedIncentivePaisa)} to ${row.customerName} (GL ${json.log.journalId}).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleLaunchCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await fetch('/api/v1/crm-churn/campaigns/launch', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignName,
          targetSegment,
          channel,
          incentivePaisa: Math.round(Number(incentivePkr) * 100),
          expiryDays: Number(expiryDays),
          creditCashbackNow,
          messageTemplate,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to launch win-back campaign.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Campaign ${json.campaign.campaignCode} dispatched via ${json.campaign.channel} to ${json.campaign.recipientsCount} guests.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleRedeemVoucher = async (campaignId: string, voucherCode: string) => {
    setBanner(null);
    try {
      const res = await fetch(`/api/v1/crm-churn/campaigns/${encodeURIComponent(campaignId)}/redeem`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voucherCode,
          orderTotalPaisa: Math.round(Number(redeemOrderPkr || '4500') * 100),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Voucher redemption failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Voucher ${voucherCode} redeemed! Campaign ROI is now ${json.campaign.roiPct}%.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const handleSaveTier = async (tierCode: LoyaltyTierRule['tierCode']) => {
    const draft = tierDrafts[tierCode];
    if (!draft) return;
    setBanner(null);
    try {
      const res = await fetch('/api/v1/crm-churn/tiers', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'err', msg: json.error || 'Failed to update loyalty tier.' });
        return;
      }
      setBanner({
        kind: 'ok',
        msg: `Saved ${json.rule.displayName} (${json.rule.cashbackPct}% cashback). Customer tiers recalculated.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({ kind: 'err', msg: String(err) });
    }
  };

  const filteredRadar = (data?.churnRadar || []).filter((r) =>
    riskFilter === 'ALL' ? true : r.riskLevel === riskFilter
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-400">
            <Crown className="h-4 w-4" />
            Phase 36 • CRM Retention & Loyalty Intelligence
          </div>
          <h2 className="mt-1 text-xl font-bold text-white">
            Customer Churn Prediction, VIP Win-Back & Dynamic Loyalty Tiers
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Branch: <span className="text-slate-200">{ctx.branchName}</span> • Automated RFM churn scoring, WhatsApp/SMS win-back vouchers with GL accrual, and live tier rules.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Radar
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
          {banner.kind === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
          <span>{banner.msg}</span>
        </div>
      )}

      {/* 5-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Tracked Guests</span>
            <Users className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{data?.kpis.totalCustomers ?? 0}</div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            {data?.kpis.vipCount ?? 0} Gold / VIP Platinum
          </div>
        </div>
        <div className="rounded-xl border border-rose-900/50 bg-rose-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-rose-300">
            <span>Critical Churn Risk</span>
            <ShieldAlert className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-300">
            {data?.kpis.criticalChurnCount ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-rose-300/70">Score ≥ 72 or 45+ days idle</div>
        </div>
        <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-amber-300">
            <span>At-Risk Guests</span>
            <Sparkles className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-300">{data?.kpis.atRiskCount ?? 0}</div>
          <div className="mt-0.5 text-[11px] text-amber-300/70">Needs timely win-back nudge</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Win-Back Campaigns</span>
            <MessageSquare className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {data?.kpis.campaignsLaunched ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            Liability: {formatPKR(data?.kpis.totalLoyaltyLiabilityPaisa ?? 0)}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-900/50 bg-emerald-950/20 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>Recovered Revenue</span>
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-300">
            {formatPKR(data?.kpis.recoveredRevenuePaisa ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-emerald-300/70">From redeemed vouchers</div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'CHURN_RADAR', label: 'Churn Risk Radar & VIP Retention', icon: ShieldAlert },
            { id: 'WINBACK_CAMPAIGNS', label: 'WhatsApp / SMS Win-Back Campaigns', icon: Send },
            { id: 'LOYALTY_TIERS', label: 'Dynamic Loyalty Tier Rules', icon: Award },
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
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CHURN RADAR */}
      {subTab === 'CHURN_RADAR' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'CRITICAL_CHURN', 'AT_RISK', 'ACTIVE_LOYAL'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setRiskFilter(f)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  riskFilter === f
                    ? 'bg-slate-200 text-slate-950'
                    : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                {f.replace(/_/g, ' ')}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Dynamic Tier</th>
                  <th className="px-4 py-3">RFM / Spend</th>
                  <th className="px-4 py-3">Inactive</th>
                  <th className="px-4 py-3">Churn Score</th>
                  <th className="px-4 py-3">Wallet</th>
                  <th className="px-4 py-3 text-right">1-Click Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredRadar.map((row) => (
                  <tr key={row.customerId} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">{row.customerName}</div>
                      <div className="text-[11px] text-slate-400">
                        {row.phone} • {row.favoriteCategory}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                        {row.tierName} ({row.cashbackPct}%)
                      </span>
                      {row.nextTierName && (
                        <div className="mt-0.5 text-[10px] text-slate-500">
                          {formatPKR(row.spendToNextTierPaisa)} to {row.nextTierName}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-200">
                        {formatPKR(row.lifetimeSpendPaisa)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {row.totalVisits} visits • Avg {formatPKR(row.avgBasketPaisa)}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono font-semibold text-slate-200">
                        {row.daysSinceLastVisit}d
                      </span>
                      <div className="text-[10px] text-slate-500">
                        Cycle: {row.expectedCycleDays}d
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          row.riskLevel === 'CRITICAL_CHURN'
                            ? 'bg-rose-500/20 text-rose-300'
                            : row.riskLevel === 'AT_RISK'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {row.churnScore}/100 • {row.riskLevel.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-emerald-300">
                      {formatPKR(row.loyaltyCashbackPaisa)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleGrantVipBonus(row)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                      >
                        <Gift className="h-3.5 w-3.5" />
                        Credit {formatPKR(row.recommendedIncentivePaisa)}
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredRadar.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No customers in this segment.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: WIN-BACK CAMPAIGNS */}
      {subTab === 'WINBACK_CAMPAIGNS' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleLaunchCampaign}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-5"
          >
            <h3 className="flex items-center gap-2 text-sm font-bold text-white">
              <Send className="h-4 w-4 text-amber-400" />
              Launch VIP Win-Back Campaign
            </h3>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400">Campaign Name</label>
              <input
                value={campaignName}
                onChange={(e) => setCampaignName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400">Target Segment</label>
                <select
                  value={targetSegment}
                  onChange={(e) => setTargetSegment(e.target.value as typeof targetSegment)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                >
                  <option value="ALL_AT_RISK">All At-Risk + Critical</option>
                  <option value="CRITICAL_CHURN">Critical Churn Only</option>
                  <option value="AT_RISK">At-Risk Only</option>
                  <option value="VIP_LAPSED">Lapsed Gold & VIP Platinum</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400">Channel</label>
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as typeof channel)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                >
                  <option value="WHATSAPP">WhatsApp Business</option>
                  <option value="SMS">Branded SMS</option>
                  <option value="BOTH">WhatsApp + SMS</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400">Incentive (PKR)</label>
                <input
                  type="number"
                  min={50}
                  step={50}
                  value={incentivePkr}
                  onChange={(e) => setIncentivePkr(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400">Validity (Days)</label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={expiryDays}
                  onChange={(e) => setExpiryDays(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400">
                Message Template ({'{{name}}'}, {'{{offer}}'}, {'{{voucher}}'}, {'{{expiry}}'})
              </label>
              <textarea
                rows={3}
                value={messageTemplate}
                onChange={(e) => setMessageTemplate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={creditCashbackNow}
                onChange={(e) => setCreditCashbackNow(e.target.checked)}
                className="rounded border-slate-600"
              />
              Credit loyalty cashback immediately & post GL accrual (Dr 6300 / Cr 2150)
            </label>
            <button
              type="submit"
              className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              Dispatch Win-Back Campaign
            </button>
          </form>

          <div className="space-y-4 lg:col-span-7">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3">
              <span className="text-xs font-semibold text-slate-300">
                Simulated / POS Redemption Order Value (PKR):
              </span>
              <input
                type="number"
                min={100}
                value={redeemOrderPkr}
                onChange={(e) => setRedeemOrderPkr(e.target.value)}
                className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-right text-xs text-white"
              />
            </div>

            {(data?.campaigns || []).length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                No win-back campaigns dispatched yet. Launch one from the left panel to generate personalized vouchers.
              </div>
            ) : (
              (data?.campaigns || []).map((cmp) => (
                <div
                  key={cmp.id}
                  className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-300">
                        {cmp.campaignCode}
                      </span>
                      <span className="ml-2 text-sm font-bold text-white">{cmp.campaignName}</span>
                    </div>
                    <div className="text-xs text-slate-300">
                      <span className="font-semibold text-emerald-400">ROI {cmp.roiPct}%</span> •{' '}
                      {cmp.redeemedCount}/{cmp.recipientsCount} redeemed • Recovered{' '}
                      <span className="font-semibold text-white">
                        {formatPKR(cmp.recoveredRevenuePaisa)}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {cmp.recipients.map((rec) => (
                      <div
                        key={rec.voucherCode}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                      >
                        <div className="max-w-md">
                          <div className="font-semibold text-slate-200">
                            {rec.customerName}{' '}
                            <span className="font-mono text-[11px] text-amber-300">
                              [{rec.voucherCode}]
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            {rec.messagePreview}
                          </div>
                        </div>
                        {rec.status === 'REDEEMED' ? (
                          <span className="rounded-full bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                            Redeemed ({formatPKR(rec.recoveredOrderPaisa || 0)})
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleRedeemVoucher(cmp.id, rec.voucherCode)}
                            className="rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500"
                          >
                            Record Redemption
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: DYNAMIC LOYALTY TIERS */}
      {subTab === 'LOYALTY_TIERS' && (
        <div className="grid gap-4 md:grid-cols-2">
          {(data?.tierRules || []).map((rule) => {
            const draft = tierDrafts[rule.tierCode] || rule;
            const updateDraft = (patch: Partial<LoyaltyTierRule>) =>
              setTierDrafts((prev) => ({
                ...prev,
                [rule.tierCode]: { ...draft, ...patch },
              }));
            return (
              <div
                key={rule.tierCode}
                className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Crown className="h-4 w-4 text-amber-400" />
                    <span className="text-sm font-bold text-white">{rule.tierCode}</span>
                  </div>
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                    {draft.cashbackPct}% Cashback
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="text-[11px] text-slate-400">Display Name</label>
                    <input
                      value={draft.displayName}
                      onChange={(e) => updateDraft({ displayName: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Cashback % (0–25)</label>
                    <input
                      type="number"
                      min={0}
                      max={25}
                      step={0.5}
                      value={draft.cashbackPct}
                      onChange={(e) => updateDraft({ cashbackPct: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Min Lifetime Spend (PKR)</label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={Math.round(draft.minLifetimeSpendPaisa / 100)}
                      onChange={(e) =>
                        updateDraft({ minLifetimeSpendPaisa: Math.round(Number(e.target.value) * 100) })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Min Visits</label>
                    <input
                      type="number"
                      min={0}
                      value={draft.minVisits}
                      onChange={(e) => updateDraft({ minVisits: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Birthday Bonus (PKR)</label>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      value={Math.round(draft.birthdayBonusPaisa / 100)}
                      onChange={(e) =>
                        updateDraft({ birthdayBonusPaisa: Math.round(Number(e.target.value) * 100) })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="flex items-center gap-2 text-xs text-slate-300">
                      <input
                        type="checkbox"
                        checked={draft.priorityWaitlist}
                        onChange={(e) => updateDraft({ priorityWaitlist: e.target.checked })}
                      />
                      Priority Waitlist
                    </label>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveTier(rule.tierCode)}
                  className="w-full rounded-xl border border-amber-500/40 bg-amber-500/15 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  Save {rule.tierCode} Rule & Recalculate Tiers
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
