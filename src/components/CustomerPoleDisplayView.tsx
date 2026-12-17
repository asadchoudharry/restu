import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CreditCard, Monitor, QrCode, Sparkles, Utensils } from 'lucide-react';
import {
  buildPoleChannelName,
  loadLastPoleDisplayState,
  type PoleDisplayState,
} from '../lib/pole-display-channel.ts';
import { formatPKR, isTenantTaxConfigured, setActiveCurrency, taxRatePctLabel } from '../utils/money.ts';
import type { MenuItem } from '../types/rektrs.ts';
import { QrCodeCanvas } from './QrCodeCanvas.tsx';

export const CustomerPoleDisplayView: React.FC = () => {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const tenantId = params.get('tenantId') || 'rektrs-flagship';

  const [poleState, setPoleState] = useState<PoleDisplayState | null>(() =>
    loadLastPoleDisplayState(tenantId)
  );
  const [branchFallback, setBranchFallback] = useState('');
  const [sessionTax, setSessionTax] = useState<{ cashTaxBps: number; digitalTaxBps: number } | null>(null);
  const [featuredItems, setFeaturedItems] = useState<MenuItem[]>([]);
  const [nowClock, setNowClock] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    const t = window.setInterval(() => {
      setNowClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }, 15000);
    return () => window.clearInterval(t);
  }, []);

  // Load branch & promo catalog once for rich IDLE display
  useEffect(() => {
    void fetch('/api/v1/session/context')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        if (d.currency) setActiveCurrency(d.currency);
        if (d.branchName) setBranchFallback(d.branchName);
        if (isTenantTaxConfigured(d.taxConfig, d.enterpriseProfile)) {
          setSessionTax({ cashTaxBps: d.taxConfig.cashTaxBps || 0, digitalTaxBps: d.taxConfig.digitalTaxBps || 0 });
        }
        if (Array.isArray(d.catalog)) {
          const picks = (d.catalog as MenuItem[])
            .filter((item) => !item.soldOut86)
            .slice(0, 4);
          setFeaturedItems(picks);
        }
      })
      .catch(() => {
        // non-blocking
      });
  }, []);

  // Live BroadcastChannel + cross-tab localStorage mirror
  useEffect(() => {
    const channelName = buildPoleChannelName(tenantId);
    const storageKey = `rektrs_pole_last_state_${tenantId}`;

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(channelName);
      bc.onmessage = (ev: MessageEvent) => {
        const next = ev.data as PoleDisplayState | null;
        if (next && next.tenantId === tenantId) {
          if (next.currency) setActiveCurrency(next.currency);
          setPoleState(next);
        }
      };
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === storageKey && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue) as PoleDisplayState;
          if (parsed.currency) setActiveCurrency(parsed.currency);
          setPoleState(parsed);
        } catch {
          // ignore malformed payload
        }
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      window.removeEventListener('storage', onStorage);
      if (bc) bc.close();
    };
  }, [tenantId]);

  const branchName = poleState?.branchName || branchFallback;
  const mode = poleState?.mode || 'IDLE';
  const savingsPaisa = poleState
    ? Math.max(0, poleState.totalCashPaisa - poleState.totalDigitalPaisa)
    : 0;
  const cashTaxRateLabel = taxRatePctLabel(poleState?.cashTaxBps ?? sessionTax?.cashTaxBps);
  const digitalTaxRateLabel = taxRatePctLabel(poleState?.digitalTaxBps ?? sessionTax?.digitalTaxBps);
  const poleTaxConfigured = Boolean(cashTaxRateLabel || digitalTaxRateLabel);

  return (
    <div className="min-h-screen bg-[#0B1120] text-white flex flex-col justify-between select-none">
      {/* Top Hospitality Brand Bar */}
      <header className="px-8 py-5 border-b border-slate-800/90 bg-[#111827] flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center font-black text-xl">
            R
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
              Customer Pole Display
            </p>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              Rektrs Kitchen{branchName ? ` · ${branchName}` : ''}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300 bg-emerald-950/60 border border-emerald-500/30 px-3 py-1.5 rounded-lg">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>Live Till Mirror</span>
          </div>
          <span className="font-mono-tabular text-lg font-bold text-slate-300">{nowClock}</span>
          <a
            href="?"
            className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            Back to POS
          </a>
        </div>
      </header>

      {/* Main Display Area */}
      <main className="flex-1 p-8 flex items-center justify-center">
        {mode === 'PAID' && poleState ? (
          <div className="w-full max-w-2xl bg-[#111827] border border-emerald-500/40 rounded-3xl p-10 text-center space-y-6 shadow-2xl">
            <div className="w-20 h-20 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-11 h-11" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold uppercase tracking-widest text-emerald-400">
                Payment Confirmed · Shukriya!
              </p>
              <h2 className="text-4xl font-black tracking-tight text-white">
                Order {poleState.orderNumber || 'Confirmed'}
              </h2>
              {poleState.customerName && (
                <p className="text-lg text-slate-300">Thank you, {poleState.customerName}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4 pt-2">
              <div className="p-5 bg-slate-900/90 border border-slate-800 rounded-2xl">
                <p className="text-xs uppercase tracking-wider text-slate-400">Total Paid</p>
                <p className="text-3xl font-extrabold text-white font-mono-tabular mt-1">
                  {formatPKR(poleState.paidTotalPaisa ?? poleState.totalDigitalPaisa)}
                </p>
              </div>
              <div className="p-5 bg-emerald-950/50 border border-emerald-500/30 rounded-2xl">
                <p className="text-xs uppercase tracking-wider text-emerald-300">Change Due</p>
                <p className="text-3xl font-extrabold text-emerald-400 font-mono-tabular mt-1">
                  {formatPKR(poleState.changeDuePaisa ?? 0)}
                </p>
              </div>
            </div>

            <p className="text-sm text-slate-400">
              Your order has been sent directly to our kitchen stations. Please collect your receipt.
            </p>
          </div>
        ) : mode === 'CART' && poleState && poleState.items.length > 0 ? (
          <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            {/* Left: Live Itemized Bill */}
            <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-2xl p-6 flex flex-col">
              <div className="flex items-center justify-between pb-4 border-b border-slate-800">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Utensils className="w-5 h-5 text-emerald-400" />
                  <span>Your Order ({poleState.items.reduce((s, i) => s + i.qty, 0)} items)</span>
                </h2>
                <span className="text-xs font-mono-tabular text-slate-400">
                  Live Counter Sync
                </span>
              </div>

              <div className="flex-1 divide-y divide-slate-800/80 overflow-y-auto max-h-[58vh] pr-1">
                {poleState.items.map((line) => (
                  <div key={line.lineId} className="py-4 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2.5">
                        <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono-tabular text-sm font-bold">
                          {line.qty}×
                        </span>
                        <p className="text-xl font-bold text-white truncate">{line.name}</p>
                      </div>
                      {line.urduName && (
                        <p className="font-urdu text-base text-emerald-300/90 mt-1">{line.urduName}</p>
                      )}
                      {line.modifiers.length > 0 && (
                        <p className="text-xs text-slate-400 mt-1">
                          + {line.modifiers.join(' · ')}
                        </p>
                      )}
                    </div>
                    <span className="text-xl font-bold font-mono-tabular text-white shrink-0">
                      {formatPKR(line.unitPricePaisa * line.qty)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: Dual-Tax Comparison & Raast QR */}
            <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-2xl p-6 flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="flex justify-between text-base text-slate-300 font-mono-tabular">
                  <span>Subtotal</span>
                  <span>{formatPKR(poleState.subtotalPaisa)}</span>
                </div>
                {poleState.discountPaisa > 0 && (
                  <div className="flex justify-between text-base text-emerald-400 font-mono-tabular">
                    <span>Discount</span>
                    <span>-{formatPKR(poleState.discountPaisa)}</span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <div className="p-4 rounded-xl bg-slate-900 border border-slate-800">
                    <p className="text-xs font-semibold text-slate-400">Cash Total{cashTaxRateLabel ? ` (${cashTaxRateLabel} Tax)` : ''}</p>
                    <p className="text-2xl font-extrabold font-mono-tabular text-slate-200 mt-1">
                      {formatPKR(poleState.totalCashPaisa)}
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                      Tax: {formatPKR(poleState.cashTaxPaisa)}
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-emerald-950/60 border border-emerald-500/50">
                    <p className="text-xs font-semibold text-emerald-300 flex items-center gap-1">
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>Digital / Raast{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''}</span>
                    </p>
                    <p className="text-2xl font-extrabold font-mono-tabular text-emerald-400 mt-1">
                      {formatPKR(poleState.totalDigitalPaisa)}
                    </p>
                    <p className="text-[11px] text-emerald-300/80 font-mono-tabular mt-0.5">
                      Tax: {formatPKR(poleState.digitalTaxPaisa)}
                    </p>
                  </div>
                </div>

                {savingsPaisa > 0 && (
                  <div className="px-4 py-3 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-center">
                    <p className="text-sm font-bold text-emerald-300 font-mono-tabular">
                      Save {formatPKR(savingsPaisa)} Instantly by Paying with Raast, JazzCash, or Card
                    </p>
                  </div>
                )}
              </div>

              {/* Dynamic Raast / Wallet QR */}
              <div className="p-5 bg-slate-900/90 border border-slate-800 rounded-2xl flex items-center gap-5">
                <div className="bg-white p-1.5 rounded-xl shrink-0">
                  <QrCodeCanvas
                    value={`RAAST-CONFIGURE-IN-SETTINGS?amount=${(poleState.totalDigitalPaisa / 100).toFixed(2)}&branch=${encodeURIComponent(branchName)}`}
                    size={92}
                    label="Scan to Pay via Raast"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-base font-bold text-white flex items-center gap-1.5">
                    <QrCode className="w-4 h-4 text-emerald-400" />
                    <span>Scan to Pay via Raast</span>
                  </p>
                  <p className="text-xs text-slate-400">
                    Instant fiscal receipt printed &amp; sent on WhatsApp as soon as payment clears.
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* IDLE Hospitality Promo Screen */
          <div className="w-full max-w-6xl space-y-8">
            <div className="bg-gradient-to-br from-emerald-950/70 via-[#111827] to-[#111827] border border-emerald-500/30 rounded-3xl p-10 flex flex-col lg:flex-row items-center justify-between gap-8">
              <div className="space-y-3 max-w-2xl">
                <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-emerald-400">
                  <Sparkles className="w-4 h-4" />
                  <span>Welcome{branchName ? ` to ${branchName}` : ''}</span>
                </div>
                <h2 className="text-4xl md:text-5xl font-black tracking-tight text-white leading-tight">
                  Fresh off the Tandoor &amp; Charcoal Grill
                </h2>
                <p className="text-lg text-slate-300">
                  {poleTaxConfigured && digitalTaxRateLabel
                    ? `Pay digitally with Raast, JazzCash, EasyPaisa, or Card to unlock reduced ${digitalTaxRateLabel} digital tax automatically at checkout.`
                    : 'Pay digitally with Raast, JazzCash, EasyPaisa, or Card at checkout.'}
                </p>
              </div>
              <div className="p-6 bg-slate-900/90 border border-slate-700 rounded-2xl text-center shrink-0 min-w-[230px]">
                <Monitor className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
                <p className="text-sm font-bold text-white">Ready for Next Guest</p>
                <p className="text-xs text-slate-400 mt-1">
                  Items scanned on Counter Till appear here live
                </p>
              </div>
            </div>

            {featuredItems.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {featuredItems.map((item) => (
                  <div
                    key={item.id}
                    className="bg-[#111827] border border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">
                        {item.category}
                      </p>
                      <h3 className="text-lg font-bold text-white mt-1">{item.name}</h3>
                      {item.urduName && (
                        <p className="font-urdu text-sm text-slate-400 mt-0.5">{item.urduName}</p>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between pt-3 border-t border-slate-800">
                      <span className="text-xs text-slate-400">{item.prepMinutes} min fresh</span>
                      <span className="text-xl font-extrabold font-mono-tabular text-emerald-400">
                        {formatPKR(item.pricePaisa)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="px-8 py-3.5 border-t border-slate-800/80 bg-[#0F172A] flex items-center justify-between text-xs text-slate-400">
        <span>PRA / FBR / ZATCA Compliant Dual-Tax Display</span>
        <span className="font-mono-tabular">Channel: {buildPoleChannelName(tenantId)}</span>
      </footer>
    </div>
  );
};
