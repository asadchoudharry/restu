import React, { useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Globe,
  MessageSquareHeart,
  Plus,
  RefreshCw,
  Save,
  ShoppingBag,
  Star,
  Wallet,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface LoyaltyTierRule {
  id: 'BRONZE' | 'SILVER' | 'GOLD' | 'VIP';
  label: string;
  minLifetimePoints: number;
  earnMultiplier: number;
  freeDelivery: boolean;
  birthdayBonusPoints: number;
}

interface LoyaltyConfig {
  enabled: boolean;
  programName: string;
  earnUnitPaisa: number;
  pointValuePaisa: number;
  minRedeemPoints: number;
  maxRedeemPctOfBill: number;
  expiryDays: number;
  tiers: LoyaltyTierRule[];
}

interface LoyaltyAccount {
  customerId: string;
  customerName: string;
  phone: string;
  pointsBalance: number;
  lifetimePoints: number;
  tier: string;
  walletBalancePaisa: number;
  transactions: Array<{
    id: string;
    type: string;
    pointsDelta: number;
    walletDeltaPaisa: number;
    note: string;
    createdAt: string;
  }>;
}

interface DeliveryZone {
  id: string;
  name: string;
  feePaisa: number;
  etaMinutes: number;
  active: boolean;
}

interface StorefrontConfig {
  enabled: boolean;
  storefrontName: string;
  headline: string;
  bannerText: string;
  acceptsDelivery: boolean;
  acceptsPickup: boolean;
  acceptsDineInQr: boolean;
  minOrderPaisa: number;
  freeDeliveryThresholdPaisa: number;
  pickupEtaMinutes: number;
  deliveryEtaMinutes: number;
  deliveryZones: DeliveryZone[];
}

interface DirectOrder {
  id: string;
  trackingCode: string;
  fulfillmentType: 'DELIVERY' | 'PICKUP';
  customerName: string;
  customerPhone: string;
  zoneName?: string;
  paymentMethod: string;
  subtotalPaisa: number;
  deliveryFeePaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  status: string;
  createdAt: string;
}

interface FeedbackEntry {
  id: string;
  customerName: string;
  phone: string;
  npsScore: number;
  starRating: number;
  tags: string[];
  comment: string;
  ownerReply?: string;
  createdAt: string;
}

interface OverviewPayload {
  loyaltyConfig: LoyaltyConfig;
  accounts: LoyaltyAccount[];
  stats: {
    memberCount: number;
    totalPointsOutstanding: number;
    totalWalletLiabilityPaisa: number;
    directOrdersCount: number;
  };
  storefront: StorefrontConfig;
  directOrders: DirectOrder[];
  feedback: FeedbackEntry[];
  npsSummary: {
    totalResponses: number;
    npsScore: number;
    avgStarRating: number;
    promoters: number;
    passives: number;
    detractors: number;
    pendingReplies: number;
  };
}

export const LoyaltyAndOnlineOrderingHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [subTab, setSubTab] = useState<'LOYALTY' | 'WALLET' | 'STOREFRONT' | 'NPS'>('LOYALTY');
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Loyalty form state
  const [earnCustomerId, setEarnCustomerId] = useState('');
  const [earnOrderRs, setEarnOrderRs] = useState('');
  const [redeemPts, setRedeemPts] = useState('');

  // Wallet form state
  const [walletCustomerId, setWalletCustomerId] = useState('');
  const [walletCustomerName, setWalletCustomerName] = useState('');
  const [walletPhone, setWalletPhone] = useState('');
  const [walletAmountRs, setWalletAmountRs] = useState('');

  // Feedback reply state
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const isDemoTenant =
    ctx.isSandbox || /\bdemo\b|sandbox/i.test(`${ctx.tenantName} ${ctx.branchName} ${ctx.tenantId}`);

  async function loadOverview() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/loyalty-ordering/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || 'Failed to load loyalty & ordering data');
      setData(json);
      if (!earnCustomerId && json.accounts?.[0]?.customerId) {
        setEarnCustomerId(json.accounts[0].customerId);
        setWalletCustomerId(json.accounts[0].customerId);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error loading data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  async function saveLoyaltyConfig() {
    if (!data) return;
    setNotice(null);
    setError(null);
    const res = await fetch('/api/v1/loyalty-ordering/loyalty/config', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data.loyaltyConfig),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.message || 'Could not save loyalty rules');
      return;
    }
    setNotice('Loyalty program rules saved.');
    await loadOverview();
  }

  async function handleEarnPoints() {
    if (!data) return;
    const acc = data.accounts.find((a) => a.customerId === earnCustomerId);
    const res = await fetch('/api/v1/loyalty-ordering/loyalty/earn', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: earnCustomerId || `cust-${Date.now().toString(36)}`,
        customerName: acc?.customerName || 'Walk-in Member',
        phone: acc?.phone || '',
        orderTotalPaisa: Math.round(Number(earnOrderRs || 0) * 100),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.message || 'Could not earn points');
      return;
    }
    setNotice(`Credited ${json.pointsEarned} loyalty points (Tier: ${json.account.tier}).`);
    await loadOverview();
  }

  async function handleRedeemPoints() {
    const res = await fetch('/api/v1/loyalty-ordering/loyalty/redeem', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: earnCustomerId,
        pointsToRedeem: Number(redeemPts || 0),
        billTotalPaisa: Math.round(Number(earnOrderRs || 0) * 100),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.message || 'Redemption failed');
      return;
    }
    setNotice(`Redeemed ${redeemPts} pts for ${formatPKR(json.discountPaisa)} bill discount.`);
    await loadOverview();
  }

  async function handleWalletTx(kind: 'topup' | 'debit') {
    setError(null);
    setNotice(null);
    const acc = data?.accounts.find((a) => a.customerId === walletCustomerId);
    const endpoint = kind === 'topup' ? '/api/v1/loyalty-ordering/wallet/topup' : '/api/v1/loyalty-ordering/wallet/debit';
    const res = await fetch(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerId: walletCustomerId || `cust-${Date.now().toString(36)}`,
        customerName: acc?.customerName || walletCustomerName || 'Wallet Member',
        phone: acc?.phone || walletPhone,
        amountPaisa: Math.round(Number(walletAmountRs || 0) * 100),
        note: kind === 'topup' ? 'Counter Cash/Raast Wallet Top-Up' : 'POS Order Wallet Settlement',
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.message || 'Wallet transaction failed');
      return;
    }
    setNotice(
      kind === 'topup'
        ? `Wallet topped up! New balance: ${formatPKR(json.account.walletBalancePaisa)}`
        : `Wallet debited! Remaining balance: ${formatPKR(json.account.walletBalancePaisa)}`
    );
    await loadOverview();
  }

  async function saveStorefront() {
    if (!data) return;
    const res = await fetch('/api/v1/loyalty-ordering/storefront/config', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data.storefront),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.message || 'Failed to save storefront settings');
      return;
    }
    setNotice('Online direct ordering storefront updated.');
    await loadOverview();
  }

  async function placeSampleDirectOrder() {
    if (!isDemoTenant) {
      setError('Test checkout is only available on the demo tenant.');
      return;
    }
    const firstItem = ctx.catalog.find((m) => !m.soldOut86);
    if (!firstItem) {
      setError('No active menu item available to test checkout.');
      return;
    }
    const res = await fetch('/api/v1/loyalty-ordering/public/checkout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fulfillmentType: 'DELIVERY',
        customerName: 'Direct Web Guest',
        customerPhone: '+923007778899',
        deliveryAddress: 'Model Town A, Bahawalpur',
        zoneId: data?.storefront.deliveryZones?.[0]?.id,
        paymentMethod: 'RAAST',
        items: [{ menuItemId: firstItem.id, qty: 2 }],
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.message || 'Direct checkout failed');
      return;
    }
    setNotice(`Direct Order ${json.order.trackingCode} placed (${formatPKR(json.order.totalPaisa)}).`);
    await loadOverview();
  }

  async function updateDirectOrderStatus(orderId: string, status: string) {
    const res = await fetch(`/api/v1/loyalty-ordering/storefront/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      setNotice(`Order updated to ${status}.`);
      await loadOverview();
    }
  }

  async function replyFeedback(id: string) {
    const reply = (replyDrafts[id] || '').trim();
    if (!reply) return;
    const res = await fetch(`/api/v1/loyalty-ordering/feedback/${encodeURIComponent(id)}/reply`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reply }),
    });
    if (res.ok) {
      setNotice('Owner reply posted.');
      setReplyDrafts((prev) => ({ ...prev, [id]: '' }));
      await loadOverview();
    }
  }

  if (loading && !data) {
    return <div className="p-6 text-sm text-slate-500">Loading Loyalty, Digital Wallet & Direct Ordering Hub…</div>;
  }

  return (
    <div className="space-y-5">
      {/* Header + KPI Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Loyalty, Digital Wallet & Online Direct Ordering</h2>
          <p className="text-xs text-slate-500">
            Zero-commission direct storefront, tiered loyalty points, prepaid customer wallets, and NPS feedback.
          </p>
        </div>
        <button
          onClick={() => void loadOverview()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs font-medium text-slate-500">Loyalty Members</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{data.stats.memberCount}</div>
            <div className="text-[11px] text-emerald-600">{data.stats.totalPointsOutstanding.toLocaleString()} pts active</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs font-medium text-slate-500">Prepaid Wallet Liability</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{formatPKR(data.stats.totalWalletLiabilityPaisa)}</div>
            <div className="text-[11px] text-slate-500">Instant cashless checkout</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs font-medium text-slate-500">Direct Web Orders</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{data.stats.directOrdersCount}</div>
            <div className="text-[11px] text-indigo-600">0% aggregator commission</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="text-xs font-medium text-slate-500">Live NPS Score</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{data.npsSummary.npsScore}</div>
            <div className="text-[11px] text-amber-600">
              {data.npsSummary.avgStarRating} ★ ({data.npsSummary.totalResponses} reviews)
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">{error}</div>
      )}

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'LOYALTY', label: 'Loyalty & Tiers', icon: Award },
          { id: 'WALLET', label: 'Digital Wallets', icon: Wallet },
          { id: 'STOREFRONT', label: 'Direct Online Storefront', icon: Globe },
          { id: 'NPS', label: 'Feedback & NPS', icon: MessageSquareHeart },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                active ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: LOYALTY & TIERS */}
      {subTab === 'LOYALTY' && data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Program Rules & Tiers</h3>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={data.loyaltyConfig.enabled}
                  onChange={(e) =>
                    setData({ ...data, loyaltyConfig: { ...data.loyaltyConfig, enabled: e.target.checked } })
                  }
                />
                Program Active
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-600">Earn 1 Pt Per (PKR)</span>
                <input
                  type="number"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  value={Math.round(data.loyaltyConfig.earnUnitPaisa / 100)}
                  onChange={(e) =>
                    setData({
                      ...data,
                      loyaltyConfig: { ...data.loyaltyConfig, earnUnitPaisa: Math.max(1, Number(e.target.value)) * 100 },
                    })
                  }
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-600">1 Pt Redeem Value (PKR)</span>
                <input
                  type="number"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  value={Math.round(data.loyaltyConfig.pointValuePaisa / 100)}
                  onChange={(e) =>
                    setData({
                      ...data,
                      loyaltyConfig: { ...data.loyaltyConfig, pointValuePaisa: Math.max(1, Number(e.target.value)) * 100 },
                    })
                  }
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-600">Min Redeem Points</span>
                <input
                  type="number"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  value={data.loyaltyConfig.minRedeemPoints}
                  onChange={(e) =>
                    setData({
                      ...data,
                      loyaltyConfig: { ...data.loyaltyConfig, minRedeemPoints: Math.max(1, Number(e.target.value)) },
                    })
                  }
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-600">Max Bill Redemption %</span>
                <input
                  type="number"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  value={data.loyaltyConfig.maxRedeemPctOfBill}
                  onChange={(e) =>
                    setData({
                      ...data,
                      loyaltyConfig: { ...data.loyaltyConfig, maxRedeemPctOfBill: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              {data.loyaltyConfig.tiers.map((t) => (
                <div key={t.id} className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-xs">
                  <div className="font-bold text-slate-900">{t.label}</div>
                  <div className="text-slate-600">{t.minLifetimePoints}+ pts · {t.earnMultiplier}x earn</div>
                  <div className="text-[11px] text-emerald-700">{t.freeDelivery ? 'Free Delivery Included' : `Birthday +${t.birthdayBonusPoints} pts`}</div>
                </div>
              ))}
            </div>
            <button
              onClick={() => void saveLoyaltyConfig()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Save className="h-3.5 w-3.5" /> Save Loyalty Rules
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Member Points Earn / Redeem</h3>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <select
                className="col-span-3 rounded-lg border border-slate-300 px-2.5 py-2"
                value={earnCustomerId}
                onChange={(e) => setEarnCustomerId(e.target.value)}
              >
                {data.accounts.map((a) => (
                  <option key={a.customerId} value={a.customerId}>
                    {a.customerName} ({a.tier} · {a.pointsBalance} pts)
                  </option>
                ))}
              </select>
              <input
                type="number"
                placeholder="Order PKR"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                value={earnOrderRs}
                onChange={(e) => setEarnOrderRs(e.target.value)}
              />
              <button
                onClick={() => void handleEarnPoints()}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
              >
                + Earn Points
              </button>
              <div className="flex gap-1">
                <input
                  type="number"
                  className="w-16 rounded-lg border border-slate-300 px-2 py-1.5"
                  value={redeemPts}
                  onChange={(e) => setRedeemPts(e.target.value)}
                />
                <button
                  onClick={() => void handleRedeemPoints()}
                  className="flex-1 rounded-lg bg-indigo-600 px-2 py-1.5 font-semibold text-white hover:bg-indigo-700"
                >
                  Redeem
                </button>
              </div>
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
              {data.accounts.map((a) => (
                <div key={a.customerId} className="flex items-center justify-between py-2">
                  <div>
                    <div className="font-semibold text-slate-900">{a.customerName}</div>
                    <div className="text-[11px] text-slate-500">{a.phone} · Tier: {a.tier}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-emerald-700">{a.pointsBalance} pts</div>
                    <div className="text-[11px] text-slate-500">Wallet: {formatPKR(a.walletBalancePaisa)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: DIGITAL WALLETS */}
      {subTab === 'WALLET' && data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Prepaid Customer Wallet Top-Up / Debit</h3>
            <div className="grid gap-2.5 text-xs">
              <select
                className="rounded-lg border border-slate-300 px-2.5 py-2"
                value={walletCustomerId}
                onChange={(e) => setWalletCustomerId(e.target.value)}
              >
                {data.accounts.map((a) => (
                  <option key={a.customerId} value={a.customerId}>
                    {a.customerName} — Balance {formatPKR(a.walletBalancePaisa)}
                  </option>
                ))}
                <option value="">+ New Customer Wallet</option>
              </select>
              {!walletCustomerId && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    placeholder="Customer Name"
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    value={walletCustomerName}
                    onChange={(e) => setWalletCustomerName(e.target.value)}
                  />
                  <input
                    placeholder="+92300..."
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5"
                    value={walletPhone}
                    onChange={(e) => setWalletPhone(e.target.value)}
                  />
                </div>
              )}
              <input
                type="number"
                placeholder="Amount (PKR)"
                className="rounded-lg border border-slate-300 px-2.5 py-2"
                value={walletAmountRs}
                onChange={(e) => setWalletAmountRs(e.target.value)}
              />
              <div className="flex gap-2">
                <button
                  onClick={() => void handleWalletTx('topup')}
                  className="flex-1 rounded-xl bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-700"
                >
                  + Top-Up Wallet
                </button>
                <button
                  onClick={() => void handleWalletTx('debit')}
                  className="flex-1 rounded-xl bg-amber-600 py-2 font-semibold text-white hover:bg-amber-700"
                >
                  - Debit for Order
                </button>
              </div>
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900">Recent Wallet & Points Ledger</h3>
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs">
              {data.accounts
                .flatMap((a) => a.transactions.map((tx) => ({ ...tx, customerName: a.customerName })))
                .slice(0, 20)
                .map((tx) => (
                  <div key={tx.id} className="flex items-center justify-between py-2">
                    <div>
                      <div className="font-semibold text-slate-800">{tx.customerName} · {tx.type}</div>
                      <div className="text-[11px] text-slate-500">{tx.note}</div>
                    </div>
                    <div className="font-bold text-slate-900">
                      {tx.walletDeltaPaisa !== 0
                        ? `${tx.walletDeltaPaisa > 0 ? '+' : ''}${formatPKR(tx.walletDeltaPaisa)}`
                        : `${tx.pointsDelta > 0 ? '+' : ''}${tx.pointsDelta} pts`}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: DIRECT ONLINE STOREFRONT */}
      {subTab === 'STOREFRONT' && data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Direct Online Ordering Config</h3>
              <label className="inline-flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={data.storefront.enabled}
                  onChange={(e) =>
                    setData({ ...data, storefront: { ...data.storefront, enabled: e.target.checked } })
                  }
                />
                Storefront Live
              </label>
            </div>
            <div className="space-y-2.5 text-xs">
              <input
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                value={data.storefront.headline}
                onChange={(e) => setData({ ...data, storefront: { ...data.storefront, headline: e.target.value } })}
                placeholder="Storefront Headline"
              />
              <input
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                value={data.storefront.bannerText}
                onChange={(e) => setData({ ...data, storefront: { ...data.storefront, bannerText: e.target.value } })}
                placeholder="Promo Banner"
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-600">Min Order (PKR)</span>
                  <input
                    type="number"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                    value={Math.round(data.storefront.minOrderPaisa / 100)}
                    onChange={(e) =>
                      setData({
                        ...data,
                        storefront: { ...data.storefront, minOrderPaisa: Number(e.target.value) * 100 },
                      })
                    }
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Free Delivery Above (PKR)</span>
                  <input
                    type="number"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                    value={Math.round(data.storefront.freeDeliveryThresholdPaisa / 100)}
                    onChange={(e) =>
                      setData({
                        ...data,
                        storefront: { ...data.storefront, freeDeliveryThresholdPaisa: Number(e.target.value) * 100 },
                      })
                    }
                  />
                </label>
              </div>
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-700">Delivery Zones</div>
                {data.storefront.deliveryZones.map((z) => (
                  <div key={z.id} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5">
                    <span>{z.name}</span>
                    <span className="font-semibold text-slate-800">{formatPKR(z.feePaisa)} · {z.etaMinutes}m</span>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => void saveStorefront()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 font-semibold text-white hover:bg-slate-800"
                >
                  <Save className="h-3.5 w-3.5" /> Save Storefront
                </button>
                {isDemoTenant && (
                <button
                  onClick={() => void placeSampleDirectOrder()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 font-semibold text-white hover:bg-indigo-700"
                >
                  <Plus className="h-3.5 w-3.5" /> Test Public Checkout
                </button>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <ShoppingBag className="h-4 w-4 text-indigo-600" /> Incoming Direct Web Orders
            </h3>
            {data.directOrders.length === 0 ? (
              <p className="text-xs text-slate-500">No direct online orders yet. Click "Test Public Checkout" to verify live flow.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2">
                {data.directOrders.map((ord) => (
                  <div key={ord.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">{ord.trackingCode} · {ord.customerName}</span>
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">{ord.status}</span>
                    </div>
                    <div className="text-slate-600">
                      {ord.fulfillmentType} · {ord.paymentMethod} · Total {formatPKR(ord.totalPaisa)} (Tax: {formatPKR(ord.taxPaisa)})
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {['ACCEPTED', 'PREPARING', 'DISPATCHED', 'COMPLETED'].map((st) => (
                        <button
                          key={st}
                          onClick={() => void updateDirectOrderStatus(ord.id, st)}
                          className="rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-semibold hover:bg-slate-100"
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: FEEDBACK & NPS */}
      {subTab === 'NPS' && data && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Customer Feedback & Net Promoter Score (NPS)</h3>
            <div className="flex gap-3 text-xs font-semibold">
              <span className="text-emerald-700">Promoters: {data.npsSummary.promoters}</span>
              <span className="text-amber-600">Passives: {data.npsSummary.passives}</span>
              <span className="text-rose-600">Detractors: {data.npsSummary.detractors}</span>
            </div>
          </div>
          <div className="space-y-3">
            {data.feedback.map((fb) => (
              <div key={fb.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-slate-900">{fb.customerName} <span className="font-normal text-slate-500">({fb.phone})</span></div>
                  <div className="inline-flex items-center gap-1 font-bold text-amber-600">
                    <Star className="h-3.5 w-3.5 fill-amber-400" /> {fb.starRating}/5 · NPS {fb.npsScore}/10
                  </div>
                </div>
                <p className="text-slate-700">{fb.comment}</p>
                {fb.ownerReply ? (
                  <div className="rounded-lg bg-emerald-50 px-3 py-1.5 text-emerald-800">
                    <strong>Owner Reply:</strong> {fb.ownerReply}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      placeholder="Write owner reply..."
                      className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                      value={replyDrafts[fb.id] || ''}
                      onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [fb.id]: e.target.value }))}
                    />
                    <button
                      onClick={() => void replyFeedback(fb.id)}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                    >
                      Reply
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
