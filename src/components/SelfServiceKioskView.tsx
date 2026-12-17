import { sectionTabNames } from '../lib/menu-sections.ts';
import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Minus,
  Plus,
  QrCode,
  ShoppingBag,
  Sparkles,
  Store,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import type {
  CartLineModifier,
  MenuItem,
  OrderItem,
  SystemContextPayload,
} from '../types/rektrs.ts';
import { computeDualTax, formatPKR, isTenantTaxConfigured, taxRatePctLabel } from '../utils/money.ts';
import { playBeep } from '../utils/sound.ts';
import { QrCodeCanvas } from './QrCodeCanvas.tsx';

interface SelfServiceKioskViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}



export const SelfServiceKioskView: React.FC<SelfServiceKioskViewProps> = ({ ctx, onRefresh }) => {
  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY'>('TAKEAWAY');
  const [category, setCategory] = useState<string>('All');
  const [guestName, setGuestName] = useState('');
  const [cart, setCart] = useState<OrderItem[]>([]);
  const [payChoice, setPayChoice] = useState<'DIGITAL_NOW' | 'COUNTER'>('DIGITAL_NOW');
  const [submitting, setSubmitting] = useState(false);
  const [raastQrOpen, setRaastQrOpen] = useState(false);
  const [raastRef, setRaastRef] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [completedOrder, setCompletedOrder] = useState<{
    orderNumber: string;
    totalPaisa: number;
    paid: boolean;
    channel: string;
  } | null>(null);

  // Touch customization drawer state
  const [customItem, setCustomItem] = useState<MenuItem | null>(null);
  const [selectedMods, setSelectedMods] = useState<Record<string, CartLineModifier[]>>({});
  const [comboChoices, setComboChoices] = useState<
    Record<string, { itemId: string; name: string; upchargePaisa: number }>
  >({});

  const taxConfigured = isTenantTaxConfigured(ctx.taxConfig, ctx.enterpriseProfile);
  const dualTaxActive = taxConfigured && ctx.modules.some((m) => ['P-01', 'P-02', 'P-03'].includes(m.id) && m.active);
  const zatcaActive = taxConfigured && ctx.modules.some((m) => m.id === 'P-09' && m.active);
  const cashTaxRateLabel = taxConfigured ? taxRatePctLabel(ctx.taxConfig?.cashTaxBps) : '';
  const digitalTaxRateLabel = taxConfigured ? taxRatePctLabel(ctx.taxConfig?.digitalTaxBps) : '';

  const visibleItems = useMemo(() => {
    return ctx.catalog.filter((it) => {
      if (it.soldOut86) return false;
      if (category !== 'All' && it.category !== category) return false;
      return true;
    });
  }, [ctx.catalog, category]);

  const subtotalPaisa = useMemo(
    () => cart.reduce((s, it) => s + it.unitPricePaisa * it.qty, 0),
    [cart]
  );

  const taxPreview = useMemo(() => {
    const method = payChoice === 'DIGITAL_NOW' ? 'RAAST' : 'CASH';
    return computeDualTax(
      subtotalPaisa,
      [{ method, amountPaisa: subtotalPaisa }],
      dualTaxActive,
      zatcaActive,
      false,
      ctx.taxConfig
    );
  }, [subtotalPaisa, payChoice, dualTaxActive, zatcaActive, ctx.taxConfig]);

  const cashTaxCompare = useMemo(
    () =>
      computeDualTax(
        subtotalPaisa,
        [{ method: 'CASH', amountPaisa: subtotalPaisa }],
        dualTaxActive,
        zatcaActive,
        false,
        ctx.taxConfig
      ).taxPaisa,
    [subtotalPaisa, dualTaxActive, zatcaActive, ctx.taxConfig]
  );

  const digitalSavingsPaisa = Math.max(0, cashTaxCompare - taxPreview.taxPaisa);
  const grandTotalPaisa = subtotalPaisa + taxPreview.taxPaisa;

  const pushToCart = (line: OrderItem) => {
    playBeep(880, 65);
    setCart((prev) => {
      const idx = prev.findIndex(
        (p) =>
          p.itemId === line.itemId &&
          JSON.stringify(p.modifiers) === JSON.stringify(line.modifiers) &&
          JSON.stringify(p.comboChoices) === JSON.stringify(line.comboChoices)
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + line.qty };
        return next;
      }
      return [...prev, line];
    });
  };

  const handleCardTap = (item: MenuItem) => {
    if (item.modifierGroups.length === 0 && !item.isCombo) {
      pushToCart({
        lineId: `kiosk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: item.id,
        name: item.name,
        urduName: item.urduName,
        station: item.station,
        prepMinutes: item.prepMinutes,
        qty: 1,
        unitPricePaisa: item.pricePaisa,
        discountPaisa: 0,
        modifiers: [],
        allergens: item.allergens,
      });
      return;
    }

    const initMods: Record<string, CartLineModifier[]> = {};
    item.modifierGroups.forEach((g) => {
      if (g.minSelect > 0 && g.options[0]) {
        const pick = g.options[1] || g.options[0];
        initMods[g.id] = [
          {
            groupId: g.id,
            optionId: pick.id,
            label: pick.label,
            urduLabel: pick.urduLabel,
            badgeColor: pick.badgeColor,
            pricePaisa: pick.pricePaisa,
          },
        ];
      } else {
        initMods[g.id] = [];
      }
    });
    const initCombo: Record<string, { itemId: string; name: string; upchargePaisa: number }> = {};
    item.comboSlots?.forEach((slot) => {
      if (slot.options[0]) initCombo[slot.id] = slot.options[0];
    });
    setSelectedMods(initMods);
    setComboChoices(initCombo);
    setCustomItem(item);
  };

  const confirmCustomAdd = () => {
    if (!customItem) return;
    const flatMods = Object.values(selectedMods).flat();
    const combos = Object.values(comboChoices);
    const upcharge =
      flatMods.reduce((s, m) => s + m.pricePaisa, 0) +
      combos.reduce((s, c) => s + c.upchargePaisa, 0);

    pushToCart({
      lineId: `kiosk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      itemId: customItem.id,
      name: customItem.name,
      urduName: customItem.urduName,
      station: customItem.station,
      prepMinutes: customItem.prepMinutes,
      qty: 1,
      unitPricePaisa: customItem.pricePaisa + upcharge,
      discountPaisa: 0,
      modifiers: flatMods,
      comboChoices: combos.length > 0 ? combos.map((c) => c.name) : undefined,
      comboItemIds: combos.length > 0 ? combos.map((c) => c.itemId) : undefined,
      allergens: customItem.allergens,
    });
    setCustomItem(null);
  };

  const raastConfigured = Boolean(
    ctx.isSandbox ||
      ctx.branchIntegrations?.some(
        (i) => i.providerId === 'RAAST' && i.enabled && i.status === 'CONFIGURED'
      )
  );

  const placeKioskOrder = async (qrConfirmed = false) => {
    if (cart.length === 0 || submitting) return;
    if (payChoice === 'DIGITAL_NOW' && !raastConfigured) {
      setErrorMsg(
        'Live Raast payment gateway is not configured on this branch. Please select "Pay at Counter" or configure Raast in Live Integrations.'
      );
      return;
    }
    if (payChoice === 'DIGITAL_NOW' && !qrConfirmed) {
      setRaastRef(`RAAST-${Date.now().toString().slice(-6)}`);
      setRaastQrOpen(true);
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      let verifiedRef = raastRef;
      if (payChoice === 'DIGITAL_NOW') {
        const verifyRes = await fetch('/api/v1/plugins/verify-ipn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            moduleId: 'P-06',
            amountPaisa: grandTotalPaisa,
            orderRef: raastRef,
          }),
        });
        const verifyData = await verifyRes.json();
        if (!verifyRes.ok || !verifyData.verified) {
          setErrorMsg(
            verifyData.message ||
              'Raast payment gateway could not confirm payment. Switch to "Pay at Counter" to complete your order.'
          );
          setRaastQrOpen(false);
          setSubmitting(false);
          return;
        }
        verifiedRef = verifyData.orderRef || raastRef;
      }

      const mode = payChoice === 'DIGITAL_NOW' ? 'PAY' : 'FIRE';
      const tenders =
        payChoice === 'DIGITAL_NOW'
          ? [
              {
                id: `kiosk-t-${Date.now()}`,
                method: 'RAAST',
                amountPaisa: grandTotalPaisa,
                reference: verifiedRef,
              },
            ]
          : [];

      const res = await fetch('/api/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: `kiosk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          channel: orderType,
          customerName: guestName.trim() || 'Self-Service Kiosk Guest',
          items: cart,
          discountPaisa: 0,
          deliveryFeePaisa: 0,
          tenders,
          mode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.message || 'Could not place kiosk order. Ensure a POS shift is open.');
        setSubmitting(false);
        return;
      }
      playBeep(1120, 140);
      if (data.context) onRefresh(data.context);
      setRaastQrOpen(false);
      setCompletedOrder({
        orderNumber: data.order.orderNumber,
        totalPaisa: data.order.totalPaisa,
        paid: mode === 'PAY',
        channel: orderType === 'DINE_IN' ? 'Dine-In' : 'Takeaway',
      });
      setCart([]);
      setGuestName('');
    } catch {
      setErrorMsg('Connection interrupted. Please tap again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (completedOrder) {
    return (
      <div className="h-full bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-3xl p-10 text-center space-y-6 shadow-sm">
          <div className="w-20 h-20 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-11 h-11" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">
              {completedOrder.paid ? 'Paid via Raast · Sent to Kitchen' : 'Pay at Counter · Sent to Kitchen'}
            </p>
            <h2 className="text-5xl font-black text-slate-900 font-mono-tabular mt-2">
              {completedOrder.orderNumber}
            </h2>
            <p className="text-base text-slate-600 mt-2">
              {completedOrder.channel} · Total {formatPKR(completedOrder.totalPaisa)}
            </p>
          </div>
          <p className="text-sm text-slate-500">
            Watch the Kitchen Pickup TV or listen for your token number at the counter.
          </p>
          <button
            type="button"
            onClick={() => setCompletedOrder(null)}
            className="w-full min-h-[58px] bg-emerald-600 hover:bg-emerald-700 text-white text-lg font-bold rounded-2xl cursor-pointer transition-colors"
          >
            Start New Order
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col lg:flex-row bg-[#F8FAFC] overflow-hidden">
      {/* Left: Touch-First Menu Kiosk */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Kiosk Hero Header */}
        <div className="px-6 py-4 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Self-Service QSR Kiosk · {ctx.branchName}
            </p>
            <h2 className="text-2xl font-extrabold text-slate-900">Tap to Build Your Meal</h2>
          </div>

          <div className="flex items-center gap-2 bg-slate-100 p-1.5 rounded-xl">
            <button
              type="button"
              onClick={() => setOrderType('TAKEAWAY')}
              className={`min-h-[48px] px-5 rounded-lg text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors ${
                orderType === 'TAKEAWAY'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>Takeaway</span>
            </button>
            <button
              type="button"
              onClick={() => setOrderType('DINE_IN')}
              className={`min-h-[48px] px-5 rounded-lg text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors ${
                orderType === 'DINE_IN'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Utensils className="w-4 h-4" />
              <span>Eat Here (Dine-In)</span>
            </button>
          </div>
        </div>

        {/* Large Touch Category Bar */}
        <div className="px-6 py-3 bg-white border-b border-slate-200 flex items-center gap-2 overflow-x-auto shrink-0">
          {['All',...sectionTabNames(ctx.catalog, ctx.menuSections, { onlyWithItems: true })].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`min-h-[48px] px-5 rounded-xl text-sm font-bold whitespace-nowrap cursor-pointer transition-colors ${
                category === cat
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Touch Item Grid */}
        <div className="flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleCardTap(item)}
                className="text-left bg-white border border-slate-200 hover:border-emerald-500 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-all active:scale-[0.99] cursor-pointer shadow-xs"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      {item.category} · {item.prepMinutes}m
                    </span>
                    {item.isCombo && (
                      <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                        <Sparkles className="w-3 h-3" />
                        Combo Deal
                      </span>
                    )}
                  </div>
                  <h3 className="text-lg font-extrabold text-slate-900 leading-snug">
                    {item.name}
                  </h3>
                  {item.urduName && (
                    <p className="font-urdu text-base text-slate-500">{item.urduName}</p>
                  )}
                  {item.allergens && item.allergens.length > 0 && (
                    <p className="text-[11px] font-semibold text-amber-800">
                      Allergens: {item.allergens.join(' · ')}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                  <span className="text-xl font-black font-mono-tabular text-slate-900">
                    {formatPKR(item.pricePaisa)}
                  </span>
                  <span className="min-h-[40px] px-4 rounded-xl bg-emerald-600 text-white text-sm font-bold inline-flex items-center gap-1.5">
                    <Plus className="w-4 h-4" />
                    <span>{item.modifierGroups.length > 0 || item.isCombo ? 'Customize' : 'Add'}</span>
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Touch Cart & Instant Checkout */}
      <aside className="w-full lg:w-[400px] bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col shrink-0">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">Your Kiosk Tray</h3>
            <p className="text-xs text-slate-500">
              {orderType === 'DINE_IN' ? 'Dine-In Service' : 'Takeaway Counter Pickup'}
            </p>
          </div>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={() => setCart([])}
              className="text-xs font-semibold text-red-600 hover:text-red-700 cursor-pointer"
            >
              Clear Tray
            </button>
          )}
        </div>

        <div className="px-5 py-3 border-b border-slate-100">
          <input
            type="text"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="Your Name (optional for pickup callout)"
            className="w-full h-11 px-3.5 border border-slate-300 rounded-xl text-sm"
          />
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 py-10">
              <ShoppingBag className="w-10 h-10 mb-2 opacity-40" />
              <p className="text-sm font-semibold text-slate-600">Your tray is empty</p>
              <p className="text-xs mt-1">Tap any burger, BBQ platter, or combo on the left</p>
            </div>
          ) : (
            cart.map((line) => (
              <div
                key={line.lineId}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-sm text-slate-900">{line.name}</p>
                    {line.modifiers.length > 0 && (
                      <p className="text-[11px] text-slate-500">
                        {line.modifiers.map((m) => m.label).join(' · ')}
                      </p>
                    )}
                    {line.comboChoices && line.comboChoices.length > 0 && (
                      <p className="text-[11px] text-emerald-700">
                        Combo: {line.comboChoices.join(' + ')}
                      </p>
                    )}
                  </div>
                  <span className="font-mono-tabular font-bold text-sm text-slate-900">
                    {formatPKR(line.unitPricePaisa * line.qty)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) =>
                          prev
                            .map((p) => (p.lineId === line.lineId ? { ...p, qty: p.qty - 1 } : p))
                            .filter((p) => p.qty > 0)
                        )
                      }
                      className="w-9 h-9 rounded-lg bg-white border border-slate-300 flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="font-mono-tabular font-bold text-sm w-6 text-center">
                      {line.qty}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) =>
                          prev.map((p) => (p.lineId === line.lineId ? { ...p, qty: p.qty + 1 } : p))
                        )
                      }
                      className="w-9 h-9 rounded-lg bg-white border border-slate-300 flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCart((prev) => prev.filter((p) => p.lineId !== line.lineId))}
                    className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Payment Choice & Submit */}
        <div className="p-5 border-t border-slate-200 bg-slate-50 space-y-3">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPayChoice('DIGITAL_NOW')}
              className={`min-h-[48px] px-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center cursor-pointer ${
                payChoice === 'DIGITAL_NOW'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              <span className="flex items-center gap-1">
                <CreditCard className="w-3.5 h-3.5" />
                Raast / Card Now
              </span>
              <span className="text-[10px] opacity-85">{digitalTaxRateLabel ? `Lower ${digitalTaxRateLabel} Digital Tax` : 'Pay now'}</span>
            </button>
            <button
              type="button"
              onClick={() => setPayChoice('COUNTER')}
              className={`min-h-[48px] px-3 rounded-xl border text-xs font-bold flex flex-col items-center justify-center cursor-pointer ${
                payChoice === 'COUNTER'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              <span className="flex items-center gap-1">
                <Store className="w-3.5 h-3.5" />
                Pay at Counter
              </span>
              <span className="text-[10px] opacity-85">{cashTaxRateLabel ? `Cash ${cashTaxRateLabel} Standard Tax` : 'Cash at counter'}</span>
            </button>
          </div>

          <div className="space-y-1 text-xs font-mono-tabular">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span>{formatPKR(subtotalPaisa)}</span>
            </div>
            {taxPreview.taxPaisa > 0 && (
            <div className="flex justify-between text-slate-600">
              <span>Tax{taxPreview.taxRateLabel ? ` (${taxPreview.taxRateLabel})` : ''}</span>
              <span>{formatPKR(taxPreview.taxPaisa)}</span>
            </div>
            )}
            {payChoice === 'DIGITAL_NOW' && digitalSavingsPaisa > 0 && (
              <div className="flex justify-between text-emerald-700 font-semibold">
                <span>Digital Tax Savings</span>
                <span>-{formatPKR(digitalSavingsPaisa)}</span>
              </div>
            )}
            <div className="flex justify-between text-lg font-extrabold text-slate-900 pt-1.5 border-t border-slate-200">
              <span>Total</span>
              <span>{formatPKR(grandTotalPaisa)}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={cart.length === 0 || submitting}
            onClick={() => void placeKioskOrder()}
            className="w-full min-h-[56px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-base font-extrabold rounded-2xl cursor-pointer transition-colors"
          >
            {submitting
              ? 'Sending to Kitchen...'
              : payChoice === 'DIGITAL_NOW'
              ? `Pay ${formatPKR(grandTotalPaisa)} & Send to Kitchen`
              : `Confirm Order (${formatPKR(grandTotalPaisa)})`}
          </button>
        </div>
      </aside>

      {/* Touch Modifier / Combo Modal */}
      {customItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-3xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900">{customItem.name}</h3>
                {customItem.urduName && (
                  <p className="font-urdu text-sm text-slate-500">{customItem.urduName}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setCustomItem(null)}
                className="p-2 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {customItem.comboSlots?.map((slot) => (
                <div key={slot.id} className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {slot.title}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {slot.options.map((opt) => {
                      const active = comboChoices[slot.id]?.itemId === opt.itemId;
                      return (
                        <button
                          key={opt.itemId}
                          type="button"
                          onClick={() => setComboChoices((prev) => ({ ...prev, [slot.id]: opt }))}
                          className={`min-h-[50px] px-3 py-2 rounded-xl border text-left text-sm font-semibold cursor-pointer ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div>{opt.name}</div>
                          {opt.upchargePaisa > 0 && (
                            <div className="text-xs opacity-80">+{formatPKR(opt.upchargePaisa)}</div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              {customItem.modifierGroups.map((grp) => (
                <div key={grp.id} className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {grp.name} {grp.minSelect > 0 ? '(Required)' : '(Optional)'}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {grp.options.map((opt) => {
                      const list = selectedMods[grp.id] || [];
                      const isPicked = list.some((m) => m.optionId === opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setSelectedMods((prev) => {
                              const cur = prev[grp.id] || [];
                              const entry: CartLineModifier = {
                                groupId: grp.id,
                                optionId: opt.id,
                                label: opt.label,
                                urduLabel: opt.urduLabel,
                                badgeColor: opt.badgeColor,
                                pricePaisa: opt.pricePaisa,
                              };
                              if (grp.maxSelect === 1) {
                                return { ...prev, [grp.id]: [entry] };
                              }
                              if (isPicked) {
                                return {
                                  ...prev,
                                  [grp.id]: cur.filter((x) => x.optionId !== opt.id),
                                };
                              }
                              if (cur.length >= grp.maxSelect) return prev;
                              return { ...prev, [grp.id]: [...cur, entry] };
                            });
                          }}
                          className={`min-h-[50px] px-3 py-2 rounded-xl border text-left text-sm font-semibold cursor-pointer ${
                            isPicked
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div>{opt.label}</div>
                          {opt.pricePaisa > 0 && (
                            <div className="text-xs opacity-80">+{formatPKR(opt.pricePaisa)}</div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="p-5 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={confirmCustomAdd}
                className="w-full min-h-[54px] bg-emerald-600 hover:bg-emerald-700 text-white text-base font-extrabold rounded-2xl cursor-pointer"
              >
                Add to Kiosk Tray
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Raast Dynamic QR Payment Screen */}
      {raastQrOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 text-center space-y-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 text-left">
              <div className="flex items-center gap-2">
                <QrCode className="w-5 h-5 text-emerald-700" />
                <div>
                  <p className="text-xs font-bold text-emerald-700 uppercase">Instant Raast Dynamic QR</p>
                  <h3 className="text-lg font-extrabold text-slate-900">Scan with Any Banking App</h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRaastQrOpen(false)}
                className="p-2 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="inline-block p-3 bg-white border-2 border-emerald-500/40 rounded-2xl">
              <QrCodeCanvas
                value={`RAAST-CONFIGURE-IN-SETTINGS?amt=${(grandTotalPaisa / 100).toFixed(2)}&curr=${ctx.currency}&ref=${raastRef}`}
                size={196}
                label="Kiosk Raast QR"
              />
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-1">
              <p className="text-xs text-slate-500">Total Amount{digitalTaxRateLabel && taxPreview.taxPaisa > 0 ? ` (${digitalTaxRateLabel} Digital Tax Applied)` : ''}</p>
              <p className="text-3xl font-black text-slate-900 font-mono-tabular">{formatPKR(grandTotalPaisa)}</p>
              {digitalSavingsPaisa > 0 && (
                <p className="text-xs font-bold text-emerald-700">
                  You saved {formatPKR(digitalSavingsPaisa)}{cashTaxRateLabel ? ` vs Cash ${cashTaxRateLabel} rate` : ''}
                </p>
              )}
              <p className="text-[11px] font-mono-tabular text-slate-400">Ref: {raastRef}</p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setRaastQrOpen(false)}
                className="min-h-[52px] border border-slate-200 rounded-xl text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void placeKioskOrder(true)}
                className="min-h-[52px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-extrabold rounded-xl cursor-pointer"
              >
                {submitting ? 'Confirming...' : 'Confirm Raast Paid'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
