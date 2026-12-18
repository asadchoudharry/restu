import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  ExternalLink,
  MapPin,
  Plus,
  QrCode,
  ShoppingBag,
  Sparkles,
  Sun,
  Tv,
  Wallet,
} from 'lucide-react';
import type { MenuItem, OrderItem, SystemContextPayload } from '../types/rektrs.ts';
import { computeDualTax, formatPKR, isTenantTaxConfigured, taxRatePctLabel } from '../utils/money.ts';
import { QrCodeCanvas } from './QrCodeCanvas.tsx';

interface GuestAndDisplayViewsProps {
  mode: 'QR_GUEST' | 'WEBSTORE' | 'MENU_TV' | 'FEEDBACK';
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

function resolveDaypartForClock(date = new Date()): 'BREAKFAST' | 'LUNCH_DEALS' | 'DINNER_BBQ' {
  const hr = date.getHours();
  if (hr >= 6 && hr < 12) return 'BREAKFAST';
  if (hr >= 12 && hr < 17) return 'LUNCH_DEALS';
  return 'DINNER_BBQ';
}

export const GuestAndDisplayViews: React.FC<GuestAndDisplayViewsProps> = ({
  mode,
  ctx,
  onRefresh,
}) => {
  const [guestCart, setGuestCart] = useState<OrderItem[]>([]);
  const [selectedTableId, setSelectedTableId] = useState(ctx.tables[0]?.id || 'tbl-1');
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [unlockingPin, setUnlockingPin] = useState(false);
  const [unlockedTable, setUnlockedTable] = useState<string | null>(null);
  const [qrSeatNo, setQrSeatNo] = useState<number>(1);
  const [qrSplitAtTable, setQrSplitAtTable] = useState(false);
  const [qrSplitWays, setQrSplitWays] = useState(2);
  const [tipPct, setTipPct] = useState(5);
  const [payMethod, setPayMethod] = useState<'RAAST' | 'JAZZCASH' | 'EASYPAISA'>('RAAST');
  const [guestZone, setGuestZone] = useState({ label: '', feePaisa: 0 });
  const [tenantZones, setTenantZones] = useState<Array<{ label: string; feePaisa: number }>>([]);
  useEffect(() => {
    let active = true;
    fetch('/api/v1/pipeline/delivery/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { zones?: Array<{ zoneName?: string; feePaisa?: number; isActive?: boolean }> } | null) => {
        if (!active || !Array.isArray(data?.zones)) return;
        const mapped = data.zones
          .filter((z) => z.isActive !== false && z.zoneName)
          .map((z) => ({ label: String(z.zoneName), feePaisa: Number(z.feePaisa) || 0 }));
        setTenantZones(mapped);
        if (mapped[0]) setGuestZone((prev) => (prev.label ? prev : mapped[0]));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const [webAddrQuery, setWebAddrQuery] = useState('');
  const [webAddrBusy, setWebAddrBusy] = useState(false);
  const [webAddrResults, setWebAddrResults] = useState<
    Array<{
      label: string;
      roadDistanceKm: number;
      etaMinutes: number;
      deliveryFeePaisa: number;
      feeTier: string;
    }>
  >([]);
  const [webCustomerId, setWebCustomerId] = useState<string>(ctx.customers[0]?.id || '');
  const [applyCashback, setApplyCashback] = useState(false);
  const [orderPlacedMsg, setOrderPlacedMsg] = useState<string | null>(null);

  // Menu TV Daypart (with optional Auto Clock schedule)
  const [autoDaypart, setAutoDaypart] = useState<boolean>(true);
  const [daypart, setDaypart] = useState<'BREAKFAST' | 'LUNCH_DEALS' | 'DINNER_BBQ'>(() =>
    resolveDaypartForClock()
  );

  useEffect(() => {
    if (!autoDaypart) return;
    setDaypart(resolveDaypartForClock());
    const id = setInterval(() => {
      setDaypart(resolveDaypartForClock());
    }, 60000);
    return () => clearInterval(id);
  }, [autoDaypart]);

  // Guest feedback / Review Centre
  const [fbName, setFbName] = useState('');
  const [fbOrder, setFbOrder] = useState('');
  const [fbRating, setFbRating] = useState<'HAPPY' | 'NEUTRAL' | 'SAD' | null>(null);
  const [fbComment, setFbComment] = useState('');
  const [fbResult, setFbResult] = useState<{ publicReviewUrl?: string | null } | null>(null);

  const selectedWebCustomer = ctx.customers.find((c) => c.id === webCustomerId) || ctx.customers[0];

  const addGuestItem = (item: MenuItem, seatNumber?: number) => {
    if (item.soldOut86) return;
    setGuestCart((prev) => {
      const idx = prev.findIndex((p) => p.itemId === item.id && p.seatNo === seatNumber);
      if (idx >= 0) {
        const clone = [...prev];
        clone[idx] = { ...clone[idx], qty: clone[idx].qty + 1 };
        return clone;
      }
      return [
        ...prev,
        {
          lineId: `g-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          itemId: item.id,
          name: item.name,
          urduName: item.urduName,
          station: item.station,
          prepMinutes: item.prepMinutes,
          qty: 1,
          unitPricePaisa: item.pricePaisa,
          discountPaisa: 0,
          seatNo: seatNumber,
          modifiers: [],
          allergens: item.allergens,
        },
      ];
    });
  };

  const guestSub = guestCart.reduce((s, i) => s + i.unitPricePaisa * i.qty, 0);
  const loyaltyRedeemPaisa =
    mode === 'WEBSTORE' && applyCashback && selectedWebCustomer
      ? Math.min(selectedWebCustomer.loyaltyCashbackPaisa, guestSub)
      : 0;
  const netGuestSub = Math.max(0, guestSub - loyaltyRedeemPaisa);
  const guestTip = Math.round((netGuestSub * tipPct) / 100);
  const taxConfigured = isTenantTaxConfigured(ctx.taxConfig, ctx.enterpriseProfile);
  const dualTaxOn = taxConfigured && ctx.modules.some((m) => (m.id === 'P-01' || m.id === 'P-02' || m.id === 'P-03') && m.active);
  const zatcaOn = taxConfigured && ctx.modules.some((m) => m.id === 'P-09' && m.active);
  const digitalTaxRateLabel = taxConfigured ? taxRatePctLabel(ctx.taxConfig?.digitalTaxBps) : '';
  const { taxPaisa } = computeDualTax(netGuestSub, [{ method: payMethod, amountPaisa: netGuestSub }], dualTaxOn, zatcaOn, false, ctx.taxConfig);

  const submitGuestCheckout = async (channel: 'QR_GUEST' | 'WEBSTORE') => {
    if (guestCart.length === 0) return;
    const fee = channel === 'WEBSTORE' ? guestZone.feePaisa : 0;
    const total = netGuestSub + taxPaisa + fee + (channel === 'QR_GUEST' ? guestTip : 0);
    const res = await fetch('/api/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: `guest-${Date.now()}`,
        channel,
        tableId: channel === 'QR_GUEST' ? selectedTableId : undefined,
        customerId: channel === 'WEBSTORE' && selectedWebCustomer ? selectedWebCustomer.id : undefined,
        loyaltyRedeemPaisa: channel === 'WEBSTORE' ? loyaltyRedeemPaisa : 0,
        deliveryZone: channel === 'WEBSTORE' ? guestZone.label || undefined : undefined,
        deliveryFeePaisa: fee,
        items: guestCart,
        tipPaisa: channel === 'QR_GUEST' ? guestTip : 0,
        tenders: [{ id: `gt-${Date.now()}`, method: payMethod, amountPaisa: total, reference: `${payMethod}-SELF` }],
        virtualBrand: ctx.enterprise.activeDarkBrand,
        mode: 'PAY',
      }),
    });
    const data = await res.json();
    if (res.ok) {
      onRefresh(data.context);
      setGuestCart([]);
      setApplyCashback(false);
      setOrderPlacedMsg(
        `Order ${data.order.orderNumber} paid via ${payMethod} & fired directly to Kitchen!${
          channel === 'WEBSTORE' && selectedWebCustomer ? ' (+5% Loyalty Cashback credited)' : ''
        }`
      );
      setTimeout(() => setOrderPlacedMsg(null), 5000);
    } else {
      setOrderPlacedMsg(data.message || 'Open a shift on POS Till first.');
    }
  };

  // Screen 16: QR Guest Self-Checkout
  if (mode === 'QR_GUEST') {
    const activeTable = ctx.tables.find((t) => t.id === selectedTableId);
    const isUnlocked = unlockedTable === selectedTableId || (activeTable && !activeTable.qrApprovalPending && activeTable.status !== 'FREE');
    const qrGrandTotal = netGuestSub + taxPaisa + guestTip;

    return (
      <div className="h-full overflow-y-auto bg-slate-100 p-6 flex flex-col items-center">
        <div className="mb-4 flex items-center gap-3 flex-wrap justify-center">
          <span className="text-xs font-semibold text-slate-600">Preview Table QR:</span>
          <select
            value={selectedTableId}
            onChange={(e) => {
              setSelectedTableId(e.target.value);
              setPinInput('');
              setPinError(null);
            }}
            className="h-9 px-3 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
          >
            {ctx.tables.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.zone}) · PIN: {t.tablePin}
              </option>
            ))}
          </select>
        </div>

        {/* 390px Mobile Frame */}
        <div className="w-full max-w-[390px] bg-white border border-slate-300 rounded-3xl overflow-hidden shadow-sm flex flex-col">
          <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
            <div>
              <p className="text-[11px] text-emerald-400 font-semibold">{ctx.branchName}</p>
              <h3 className="text-base font-bold">Table {activeTable?.name} · QR Menu</h3>
            </div>
            <span className="font-mono-tabular text-sm font-bold text-emerald-300">
              {formatPKR(qrGrandTotal)}
            </span>
          </div>

          {ctx.enterprise.kdsQueueThrottled && (
            <div className="px-4 py-2 bg-amber-100 border-b border-amber-200 text-amber-900 text-[11px] font-semibold">
              High Kitchen Volume · Current Prep ETA +12 mins
            </div>
          )}

          {orderPlacedMsg && (
            <div className="p-3 bg-emerald-600 text-white text-xs font-semibold">{orderPlacedMsg}</div>
          )}

          {!isUnlocked ? (
            <div className="p-6 space-y-4 text-center">
              <div className="flex justify-center">
                <QrCodeCanvas
                  value={`https://rektrs.app/table/${encodeURIComponent(activeTable?.id || selectedTableId)}?pin=${encodeURIComponent(activeTable?.tablePin || '')}`}
                  size={104}
                  label={`Table ${activeTable?.name || ''} QR`}
                />
              </div>
              <h4 className="text-base font-bold text-slate-900 flex items-center justify-center gap-1.5">
                <QrCode className="w-4 h-4 text-emerald-600" />
                <span>Unlock Table {activeTable?.name}</span>
              </h4>
              <p className="text-xs text-slate-500">
                Enter 4-digit Table Tent PIN ({activeTable?.tablePin}) or tap Approve Table on the Floor screen.
              </p>
              <input
                type="text"
                placeholder={`Enter PIN (${activeTable?.tablePin})`}
                value={pinInput}
                onChange={(e) => {
                  setPinInput(e.target.value);
                  setPinError(null);
                }}
                className="w-full h-11 px-3 border border-slate-300 rounded-lg text-center font-mono-tabular text-base"
              />
              {pinError && (
                <p className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {pinError}
                </p>
              )}
              <button
                type="button"
                disabled={unlockingPin || !pinInput.trim()}
                onClick={async () => {
                  setUnlockingPin(true);
                  setPinError(null);
                  try {
                    const res = await fetch('/api/v1/guest/unlock-table', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ tableId: selectedTableId, pin: pinInput.trim() }),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                      setPinError(data.message || 'Incorrect Table PIN');
                      return;
                    }
                    setUnlockedTable(selectedTableId);
                    if (data.context) onRefresh(data.context);
                  } finally {
                    setUnlockingPin(false);
                  }
                }}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                {unlockingPin ? 'Verifying Table PIN...' : 'Unlock Collaborative Cart'}
              </button>
            </div>
          ) : (
            <div className="p-4 space-y-4">
              {/* Collaborative Seat Selector */}
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                <span className="text-[11px] font-semibold text-slate-600">Ordering as:</span>
                <div className="flex gap-1">
                  {[1, 2, 3, 4].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setQrSeatNo(s)}
                      className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                        qrSeatNo === s ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
                      }`}
                    >
                      Seat {s}
                    </button>
                  ))}
                </div>
              </div>

              {/* Menu Items */}
              <div className="space-y-2.5 max-h-[250px] overflow-y-auto pr-1">
                {ctx.catalog
                  .filter((c) => !c.soldOut86)
                  .slice(0, 6)
                  .map((item) => (
                    <div key={item.id} className="p-3 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {item.imageUrl && (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-lg object-cover shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">{item.name}</p>
                          <p className="text-xs text-emerald-700 font-mono-tabular font-semibold">
                            {formatPKR(item.pricePaisa)}
                          </p>
                          {item.allergens && item.allergens.length > 0 && (
                            <p className="text-[10px] font-semibold text-amber-800 truncate">
                              Allergens: {item.allergens.join(' · ')}
                            </p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => addGuestItem(item, qrSeatNo)}
                        className="w-9 h-9 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
              </div>

              {/* Collaborative Table Cart Lines */}
              {guestCart.length > 0 && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 text-xs">
                  {guestCart.map((g) => (
                    <div key={g.lineId} className="flex justify-between text-slate-700">
                      <span>
                        {g.qty}x {g.name}{' '}
                        <span className="text-[10px] text-emerald-700 font-semibold">
                          (Added by Seat {g.seatNo || 1})
                        </span>
                      </span>
                      <span className="font-mono-tabular font-semibold">{formatPKR(g.unitPricePaisa * g.qty)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Self-Checkout Controls */}
              {guestCart.length > 0 && (
                <div className="border-t border-slate-200 pt-3 space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <label className="flex items-center gap-1.5 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={qrSplitAtTable}
                        onChange={(e) => setQrSplitAtTable(e.target.checked)}
                        className="accent-emerald-600"
                      />
                      <span>Split Bill at Table</span>
                    </label>
                    {qrSplitAtTable && (
                      <div className="flex items-center gap-1.5">
                        {[2, 3, 4].map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => setQrSplitWays(w)}
                            className={`px-2 py-0.5 rounded border text-[11px] font-bold cursor-pointer ${
                              qrSplitWays === w ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200'
                            }`}
                          >
                            {w}x
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {qrSplitAtTable && (
                    <div className="p-2 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-blue-900 flex justify-between font-mono-tabular">
                      <span>Each Guest Share ({qrSplitWays} ways):</span>
                      <span className="font-bold">{formatPKR(Math.round(qrGrandTotal / qrSplitWays))}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>Waiter Tip:</span>
                    <div className="flex gap-1.5">
                      {[0, 5, 10].map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setTipPct(p)}
                          className={`px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                            tipPct === p ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200'
                          }`}
                        >
                          {p}%
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['RAAST', 'JAZZCASH', 'EASYPAISA'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPayMethod(m)}
                        className={`py-2 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          payMethod === m ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        {m}{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''}
                      </button>
                    ))}
                  </div>
                  {payMethod === 'RAAST' && (
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-3">
                      <QrCodeCanvas
                        value={`RAAST-CONFIGURE-IN-SETTINGS?amount=${(qrGrandTotal / 100).toFixed(2)}&table=${encodeURIComponent(activeTable?.name || '')}`}
                        size={68}
                        label="Raast Table Pay QR"
                      />
                      <div className="min-w-0 text-left">
                        <p className="text-xs font-bold text-slate-900">Instant Raast QR Pay{digitalTaxRateLabel ? ` (${digitalTaxRateLabel} Tax)` : ''}</p>
                        <p className="text-[11px] text-slate-500">
                          Scan with any Pakistani banking app to settle {formatPKR(qrGrandTotal)}.
                        </p>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void submitGuestCheckout('QR_GUEST')}
                    className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl cursor-pointer font-mono-tabular"
                  >
                    Pay {formatPKR(qrGrandTotal)} via {payMethod}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Screen 17: Branded Direct Ordering Storefront (M-11)
  if (mode === 'WEBSTORE') {
    const activeBrand = ctx.enterprise.activeDarkBrand;
    const brandDisplayName =
      activeBrand === 'NASHTA_EXPRESS'
        ? 'Nashta Express'
        : activeBrand === 'BIRYANI_HUB'
        ? 'Biryani Hub'
        : ctx.branchName;
    const brandDomain =
      activeBrand === 'NASHTA_EXPRESS'
        ? 'order.nashta-express.pk'
        : activeBrand === 'BIRYANI_HUB'
        ? 'order.biryani-hub.pk'
        : 'order.rektrs-bistro.pk';
    const deals = ctx.catalog.filter((c) => !c.soldOut86);
    return (
      <div className="h-full overflow-y-auto bg-[#F8FAFC]">
        <div className="bg-slate-900 text-white px-6 py-8">
          <div className="max-w-6xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-emerald-400">
                {brandDomain} · Zero Aggregator Commission
              </p>
              <h1 className="text-2xl font-bold mt-1">{brandDisplayName} — Direct Delivery Storefront</h1>
              <p className="text-sm text-slate-300 mt-1">
                Synced live with kitchen 86 stock · {digitalTaxRateLabel ? `Instant ${digitalTaxRateLabel} Digital Tax checkout &amp; ` : ''}5% Loyalty Cashback
              </p>
            </div>
            <div className="bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 flex items-center gap-3">
              <Wallet className="w-5 h-5 text-emerald-400 shrink-0" />
              <div>
                <select
                  value={selectedWebCustomer?.id || ''}
                  onChange={(e) => setWebCustomerId(e.target.value)}
                  className="bg-slate-900 text-white text-[11px] rounded px-2 py-1 border border-slate-600 mb-1"
                >
                  {ctx.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                    </option>
                  ))}
                </select>
                <p className="text-sm font-bold text-white font-mono-tabular">
                  {formatPKR(selectedWebCustomer?.loyaltyCashbackPaisa || 0)} Cashback Available
                </p>
              </div>
            </div>
          </div>
        </div>

        {ctx.enterprise.kdsQueueThrottled && (
          <div className="max-w-6xl mx-auto mt-4 px-6">
            <div className="p-3 bg-amber-100 border border-amber-300 text-amber-900 rounded-xl text-xs font-semibold">
              High Kitchen Volume Notice: Delivery &amp; Prep ETA currently quoted +12 mins due to active KDS throttling.
            </div>
          </div>
        )}

        {orderPlacedMsg && (
          <div className="max-w-6xl mx-auto mt-4 px-6">
            <div className="p-4 bg-emerald-600 text-white rounded-xl text-sm font-semibold">{orderPlacedMsg}</div>
          </div>
        )}

        <div className="max-w-6xl mx-auto p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {deals.map((item) => (
              <div key={item.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between">
                {item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className="h-40 w-full object-cover"
                  />
                ) : (
                  <div className="h-40 bg-slate-50 border-b border-slate-100 p-4 flex items-end justify-between">
                    <span className="text-xs font-semibold text-slate-500">{item.category}</span>
                    <span className="font-urdu text-2xl font-bold text-slate-700">{item.urduName}</span>
                  </div>
                )}
                <div className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900">{item.name}</h3>
                    <p className="text-sm font-bold text-emerald-700 font-mono-tabular mt-0.5">
                      {formatPKR(item.pricePaisa)}
                    </p>
                    {item.allergens && item.allergens.length > 0 && (
                      <p className="text-[11px] font-semibold text-amber-800 mt-0.5 truncate">
                        Allergens: {item.allergens.join(' · ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => addGuestItem(item)}
                    className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer shrink-0"
                  >
                    Add
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 h-fit space-y-4">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-emerald-700" />
              <span>Your Direct Order</span>
            </h3>
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-600 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                <span>Delivery Area &amp; Road Distance Fee</span>
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={webAddrQuery}
                  onChange={(e) => setWebAddrQuery(e.target.value)}
                  placeholder="Search delivery area..."
                  className="flex-1 h-9 px-2.5 border border-slate-300 rounded-lg text-xs"
                />
                <button
                  type="button"
                  disabled={webAddrBusy || webAddrQuery.trim().length < 2}
                  onClick={async () => {
                    setWebAddrBusy(true);
                    try {
                      const res = await fetch(`/api/v1/open-apis/address-search?q=${encodeURIComponent(webAddrQuery.trim())}`);
                      if (res.ok) {
                        const payload = (await res.json()) as { data?: typeof webAddrResults };
                        const list = payload.data || [];
                        setWebAddrResults(list);
                        if (list[0] && list[0].roadDistanceKm > 0) {
                          setGuestZone({
                            label: `${list[0].label} · ${list[0].roadDistanceKm} km (${list[0].etaMinutes}m)`,
                            feePaisa: list[0].deliveryFeePaisa,
                          });
                        }
                      }
                    } finally {
                      setWebAddrBusy(false);
                    }
                  }}
                  className="h-9 px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {webAddrBusy ? '...' : 'Find'}
                </button>
              </div>
              <select
                value={guestZone.label}
                onChange={(e) => {
                  const dynamic = webAddrResults.map((r) => ({
                    label: `${r.label} · ${r.roadDistanceKm} km (${r.etaMinutes}m)`,
                    feePaisa: r.deliveryFeePaisa,
                  }));
                  const f = [...tenantZones, ...dynamic].find((x) => x.label === e.target.value);
                  if (f) setGuestZone(f);
                }}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs font-semibold"
              >
                {tenantZones.length === 0 && webAddrResults.length === 0 && (
                  <option value="">No delivery zones configured — fee Rs 0</option>
                )}
                {tenantZones.map((z) => (
                  <option key={z.label} value={z.label}>
                    {z.label} ({z.feePaisa === 0 ? 'Free' : formatPKR(z.feePaisa)})
                  </option>
                ))}
                {webAddrResults.map((r) => {
                  const lbl = `${r.label} · ${r.roadDistanceKm} km (${r.etaMinutes}m)`;
                  return (
                    <option key={lbl} value={lbl}>
                      {r.label} · {r.roadDistanceKm} km ({r.deliveryFeePaisa === 0 ? 'Free' : formatPKR(r.deliveryFeePaisa)})
                    </option>
                  );
                })}
              </select>
            </div>

            {tenantZones.length === 0 && (
              <p className="text-[11px] text-amber-700">
                No delivery zones configured for this branch yet — delivery fee is Rs 0. Add routes in Delivery & Riders → Delivery Routes / Zones.
              </p>
            )}

            {selectedWebCustomer && selectedWebCustomer.loyaltyCashbackPaisa > 0 && (
              <label className="flex items-center justify-between p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs cursor-pointer">
                <span className="flex items-center gap-2 font-semibold text-emerald-900">
                  <input
                    type="checkbox"
                    checked={applyCashback}
                    onChange={(e) => setApplyCashback(e.target.checked)}
                    className="accent-emerald-600"
                  />
                  <span>Redeem Cashback Wallet</span>
                </span>
                <span className="font-mono-tabular font-bold text-emerald-700">
                  -{formatPKR(Math.min(selectedWebCustomer.loyaltyCashbackPaisa, guestSub))}
                </span>
              </label>
            )}

            {guestCart.length === 0 ? (
              <p className="text-sm text-slate-400 py-6 text-center">Add items to test direct zero-commission checkout.</p>
            ) : (
              <div className="space-y-2 border-t border-slate-100 pt-3">
                {guestCart.map((g) => (
                  <div key={g.lineId} className="flex justify-between text-sm">
                    <span>{g.qty}x {g.name}</span>
                    <span className="font-mono-tabular font-semibold">{formatPKR(g.unitPricePaisa * g.qty)}</span>
                  </div>
                ))}
                <div className="border-t border-slate-100 pt-2 text-xs space-y-1 text-slate-600">
                  {loyaltyRedeemPaisa > 0 && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>Cashback Redeemed</span>
                      <span className="font-mono-tabular">-{formatPKR(loyaltyRedeemPaisa)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Delivery Fee</span>
                    <span className="font-mono-tabular">{formatPKR(guestZone.feePaisa)}</span>
                  </div>
                  {taxPaisa > 0 && (
                  <div className="flex justify-between">
                    <span>Digital Tax{digitalTaxRateLabel ? ` (${digitalTaxRateLabel})` : ''}</span>
                    <span className="font-mono-tabular">{formatPKR(taxPaisa)}</span>
                  </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void submitGuestCheckout('WEBSTORE')}
                  className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-lg cursor-pointer font-mono-tabular mt-2"
                >
                  Place Direct Order · {formatPKR(netGuestSub + taxPaisa + guestZone.feePaisa)}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Screen 18: Digital Menu Board TV (M-13)
  if (mode === 'MENU_TV') {
    const activeBrand = ctx.enterprise.activeDarkBrand;
    const tvBrandLabel =
      activeBrand === 'NASHTA_EXPRESS'
        ? 'Nashta Express'
        : activeBrand === 'BIRYANI_HUB'
        ? 'Biryani Hub'
        : ctx.branchName;
    const available = ctx.catalog.filter((c) => !c.soldOut86);
    const featured = available[0];
    return (
      <div className="dark h-full overflow-y-auto bg-[#0B1120] text-white p-6">
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <Tv className="w-6 h-6 text-emerald-400" />
              <div>
                <h2 className="text-xl font-bold">
                  {tvBrandLabel} · Digital Menu TV Board (4K Signage Sync)
                </h2>
                <p className="text-xs text-slate-400">
                  86 / Sold-Out items auto-hide in real time · {autoDaypart ? 'Auto-Clock Schedule Active' : 'Manual Daypart Lock'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setAutoDaypart((v) => !v)}
                className={`px-3 py-2 rounded-md text-xs font-semibold cursor-pointer flex items-center gap-1.5 ${
                  autoDaypart ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40' : 'text-slate-400'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Auto Clock</span>
              </button>
              {[
                { id: 'BREAKFAST', label: 'Breakfast 6–12 AM' },
                { id: 'LUNCH_DEALS', label: 'Lunch 12–5 PM' },
                { id: 'DINNER_BBQ', label: 'Dinner BBQ & Karahi' },
              ].map((dp) => (
                <button
                  key={dp.id}
                  type="button"
                  onClick={() => {
                    setAutoDaypart(false);
                    setDaypart(dp.id as typeof daypart);
                  }}
                  className={`px-3.5 py-2 rounded-md text-xs font-semibold cursor-pointer flex items-center gap-1.5 ${
                    daypart === dp.id ? 'bg-emerald-500 text-slate-950' : 'text-slate-300'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>{dp.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Spotlight Column */}
            {featured && (
              <div className="bg-[#111827] border border-emerald-500/40 rounded-2xl overflow-hidden flex flex-col">
                {featured.imageUrl && (
                  <img
                    src={featured.imageUrl}
                    alt={featured.name}
                    referrerPolicy="no-referrer"
                    className="h-64 w-full object-cover"
                  />
                )}
                <div className="p-6 flex-1 flex flex-col justify-between">
                  <div>
                    <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
                      {daypart.replace('_', ' ')} Spotlight
                    </span>
                    <h3 className="text-2xl font-bold mt-1">{featured.name}</h3>
                    {featured.urduName && (
                      <p className="font-urdu text-2xl text-slate-300 mt-1">{featured.urduName}</p>
                    )}
                    {featured.allergens && featured.allergens.length > 0 && (
                      <p className="text-xs font-semibold text-amber-300 mt-2">
                        Allergens: {featured.allergens.join(' · ')}
                      </p>
                    )}
                  </div>
                  <p className="text-3xl font-extrabold text-emerald-400 font-mono-tabular mt-4">
                    {formatPKR(featured.pricePaisa)}
                  </p>
                </div>
              </div>
            )}

            {/* 2 Promotional Menu Columns */}
            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {available.slice(1).map((item) => (
                <div key={item.id} className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-400">{item.category}</p>
                    <h4 className="text-lg font-bold text-white truncate">{item.name}</h4>
                    {item.urduName && <p className="font-urdu text-base text-emerald-300">{item.urduName}</p>}
                    {item.allergens && item.allergens.length > 0 && (
                      <p className="text-[11px] font-semibold text-amber-300 mt-0.5 truncate">
                        Allergens: {item.allergens.join(' · ')}
                      </p>
                    )}
                  </div>
                  <span className="text-xl font-bold text-emerald-400 font-mono-tabular shrink-0">
                    {formatPKR(item.pricePaisa)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Post-meal guest feedback (Review Centre)
  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Interactive Guest WhatsApp / Web Rating Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <p className="text-xs font-semibold text-emerald-700">Guest Feedback</p>
            <h2 className="text-xl font-bold text-slate-900 mt-1">
              Shukriya! Aaj ka khana aur service kaisi rahi?
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Every guest gets the same options: your feedback goes to the manager, and you may
              also leave a public review.
            </p>
          </div>

          <input
            type="text"
            value={fbName}
            onChange={(e) => setFbName(e.target.value)}
            placeholder="Guest Name"
            className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
          />
          <input
            type="text"
            value={fbOrder}
            onChange={(e) => setFbOrder(e.target.value)}
            placeholder="Order Number (optional)"
            className="w-full h-11 px-3 border border-slate-300 rounded-lg text-sm"
          />

          <div className="grid grid-cols-3 gap-3">
            {[
              { id: 'HAPPY' as const, emoji: '😍', label: 'Zabardast' },
              { id: 'NEUTRAL' as const, emoji: '😐', label: 'Theek Tha' },
              { id: 'SAD' as const, emoji: '😞', label: 'Masla Tha' },
            ].map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => {
                  setFbRating(btn.id);
                  setFbResult(null);
                }}
                className={`p-4 rounded-xl border text-center cursor-pointer transition-colors ${
                  fbRating === btn.id
                    ? 'border-emerald-600 bg-emerald-50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-3xl mb-1">{btn.emoji}</div>
                <div className="text-xs font-bold text-slate-900">{btn.label}</div>
              </button>
            ))}
          </div>

          {(fbRating === 'NEUTRAL' || fbRating === 'SAD') && (
            <textarea
              rows={3}
              placeholder="Humein batayein kya behtar kiya ja sakta hai..."
              value={fbComment}
              onChange={(e) => setFbComment(e.target.value)}
              className="w-full p-3 border border-slate-300 rounded-lg text-sm"
            />
          )}

          <button
            type="button"
            disabled={!fbRating}
            onClick={async () => {
              if (!fbRating) return;
              const res = await fetch('/api/v1/feedback/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  customerName: fbName,
                  orderNumber: fbOrder.trim() || undefined,
                  rating: fbRating,
                  comment: fbComment,
                }),
              });
              const data = await res.json();
              if (res.ok) {
                onRefresh(data.context);
                setFbResult({ publicReviewUrl: data.publicReviewUrl || null });
              }
            }}
            className="w-full min-h-[48px] bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-sm font-semibold rounded-lg cursor-pointer"
          >
            Submit Guest Rating
          </button>

          {fbResult && (
            <div className="p-4 rounded-xl border text-sm bg-emerald-50 border-emerald-200 text-emerald-900 space-y-2">
              <p className="font-semibold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                Thank you — your feedback has been recorded for the manager.
              </p>
              {fbResult.publicReviewUrl ? (
                <a
                  href={fbResult.publicReviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold underline"
                >
                  Leave a public review <ExternalLink className="w-4 h-4" />
                </a>
              ) : (
                <p className="text-xs">
                  A public review link has not been set up in Business Settings yet.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Feedback Log */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900">Recent Guest Feedback</h3>
          <div className="space-y-3">
            {ctx.feedbacks.map((f) => (
              <div key={f.id} className="p-4 border border-slate-200 rounded-lg space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-slate-900">
                    {f.customerName}{f.orderNumber ? ` · ${f.orderNumber}` : ''}
                  </span>
                  <span
                    className={`text-xs font-bold ${
                      f.rating === 'HAPPY' ? 'text-emerald-700' : f.rating === 'SAD' ? 'text-red-700' : 'text-amber-700'
                    }`}
                  >
                    {f.rating === 'HAPPY' ? 'Happy' : f.rating === 'SAD' ? 'Needs Attention' : 'Neutral'}
                  </span>
                </div>
                {f.comment && <p className="text-xs text-slate-600">"{f.comment}"</p>}
                {f.voucherIssued && (
                  <p className="text-[11px] font-mono-tabular text-amber-800 flex items-center gap-1">
                    <Check className="w-3 h-3" />
                    Voucher issued earlier: {f.voucherIssued}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
