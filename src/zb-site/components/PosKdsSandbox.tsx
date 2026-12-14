import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChefHat,
  Clock,
  Copy,
  Flame,
  Minus,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import {
  MARKET_LIST,
  MARKET_PRESETS,
  SANDBOX_MENU,
  formatMoney,
  scaleMenuPrice,
  type KitchenStation,
  type MarketCode,
  type MenuCategory,
  type SandboxMenuItem,
} from '@zb/data/markets';

type OrderChannel = 'Dine-In' | 'Takeaway' | 'Delivery';
type TicketStatus = 'new' | 'preparing' | 'ready';

interface CartLine {
  lineId: string;
  item: SandboxMenuItem;
  qty: number;
  modifiers: string[];
}

interface KdsTicket {
  ticketId: string;
  orderNumber: string;
  channel: OrderChannel;
  tableLabel: string;
  createdAtMs: number;
  status: TicketStatus;
  lines: Array<{
    name: string;
    qty: number;
    station: KitchenStation;
    modifiers: string[];
  }>;
}

interface ReceiptSnapshot {
  invoiceRef: string;
  orderNumber: string;
  issuedAt: string;
  channel: OrderChannel;
  tableLabel: string;
  tender: string;
  marketCode: MarketCode;
  subtotal: number;
  discountPct: number;
  discountAmount: number;
  taxAmount: number;
  total: number;
  lines: Array<{
    name: string;
    qty: number;
    modifiers: string[];
    lineTotal: number;
  }>;
}

const CATEGORIES: Array<'All' | MenuCategory> = [
  'All',
  'Signatures',
  'BBQ & Tandoor',
  'Sides & Breads',
  'Beverages',
];

const STATIONS: Array<'All' | KitchenStation> = [
  'All',
  'Grill',
  'Tandoor',
  'Fryer & Pass',
  'Bar',
];

const TABLES = ['T-01', 'T-02', 'T-04', 'T-06', 'T-09', 'VIP-1'];

function createInitialTickets(): KdsTicket[] {
  const now = Date.now();
  return [
    {
      ticketId: 'kds-init-1',
      orderNumber: '#ZB-401',
      channel: 'Dine-In',
      tableLabel: 'Table T-04',
      createdAtMs: now - 142_000,
      status: 'preparing',
      lines: [
        {
          name: 'Shinwari Chicken Karahi (Half)',
          qty: 1,
          station: 'Grill',
          modifiers: ['Medium Spice', 'Extra Ginger'],
        },
        {
          name: 'Roghni Garlic Naan',
          qty: 3,
          station: 'Tandoor',
          modifiers: ['Extra Butter'],
        },
      ],
    },
    {
      ticketId: 'kds-init-2',
      orderNumber: '#ZB-402',
      channel: 'Delivery',
      tableLabel: 'Rider Dispatch #18',
      createdAtMs: now - 54_000,
      status: 'new',
      lines: [
        {
          name: 'Double Truffle Smash Burger',
          qty: 2,
          station: 'Fryer & Pass',
          modifiers: ['Extra Cheddar'],
        },
        {
          name: 'Fresh Mint Margarita',
          qty: 2,
          station: 'Bar',
          modifiers: ['Less Sugar'],
        },
      ],
    },
  ];
}

function formatElapsed(elapsedSec: number): string {
  const clamped = Math.max(0, elapsedSec);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** Deterministic SVG QR matrix representing the fiscal invoice reference */
function FiscalQrGraphic({ seed }: { seed: string }) {
  const size = 15;
  const cells = useMemo(() => {
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const grid: boolean[][] = [];
    for (let r = 0; r < size; r += 1) {
      const row: boolean[] = [];
      for (let c = 0; c < size; c += 1) {
        const isFinder =
          (r < 5 && c < 5) || (r < 5 && c >= size - 5) || (r >= size - 5 && c < 5);
        if (isFinder) {
          const lr = r >= size - 5 ? r - (size - 5) : r;
          const lc = c >= size - 5 ? c - (size - 5) : c;
          const border = lr === 0 || lr === 4 || lc === 0 || lc === 4;
          const center = lr === 2 && lc === 2;
          row.push(border || center);
        } else {
          hash ^= (r * 31 + c * 17) & 0xff;
          hash = Math.imul(hash, 16777619);
          row.push(((hash >>> 24) & 1) === 1);
        }
      }
      grid.push(row);
    }
    return grid;
  }, [seed]);

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      width={96}
      height={96}
      role="img"
      aria-label={`Fiscal QR verification code ${seed}`}
      className="mx-auto bg-white p-1.5 border border-[#101820]/15 rounded-md"
    >
      {cells.map((row, r) =>
        row.map((filled, c) =>
          filled ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#101820" /> : null
        )
      )}
    </svg>
  );
}

export function PosKdsSandbox({ compact = false }: { compact?: boolean }) {
  const [marketCode, setMarketCode] = useState<MarketCode>('PK');
  const [mobilePane, setMobilePane] = useState<'pos' | 'kds'>('pos');
  const [channel, setChannel] = useState<OrderChannel>('Dine-In');
  const [table, setTable] = useState<string>('T-02');
  const [activeCategory, setActiveCategory] = useState<'All' | MenuCategory>('All');
  const [activeStation, setActiveStation] = useState<'All' | KitchenStation>('All');
  const [discountPct, setDiscountPct] = useState<number>(0);
  const [selectedTender, setSelectedTender] = useState<string>(MARKET_PRESETS.PK.tenders[0]);
  const [orderCounter, setOrderCounter] = useState<number>(403);
  const [modifierDraft, setModifierDraft] = useState<{
    item: SandboxMenuItem;
    selected: string[];
  } | null>(null);

  const [cart, setCart] = useState<CartLine[]>([
    {
      lineId: 'seed-1',
      item: SANDBOX_MENU[0],
      qty: 1,
      modifiers: ['Medium Spice'],
    },
    {
      lineId: 'seed-2',
      item: SANDBOX_MENU[5],
      qty: 2,
      modifiers: ['Extra Butter'],
    },
  ]);

  const [tickets, setTickets] = useState<KdsTicket[]>(() => createInitialTickets());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [receipt, setReceipt] = useState<ReceiptSnapshot | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  const market = MARKET_PRESETS[marketCode];

  useEffect(() => {
    setSelectedTender(market.tenders[0]);
  }, [market]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!feedbackBanner) return;
    const t = window.setTimeout(() => setFeedbackBanner(null), 3200);
    return () => window.clearTimeout(t);
  }, [feedbackBanner]);

  const visibleMenu = useMemo(() => {
    if (activeCategory === 'All') return SANDBOX_MENU;
    return SANDBOX_MENU.filter((m) => m.category === activeCategory);
  }, [activeCategory]);

  const addItemToCart = (item: SandboxMenuItem, modifiers: string[]) => {
    const modKey = [...modifiers].sort().join('|');
    const lineId = `${item.id}::${modKey}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.lineId === lineId);
      if (existing) {
        return prev.map((l) => (l.lineId === lineId ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...prev, { lineId, item, qty: 1, modifiers }];
    });
  };

  const updateLineQty = (lineId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.lineId === lineId ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0)
    );
  };

  const totals = useMemo(() => {
    const subtotal = cart.reduce(
      (sum, line) => sum + scaleMenuPrice(line.item.basePkrPrice, market) * line.qty,
      0
    );
    const discountAmount = subtotal * (discountPct / 100);
    const taxable = Math.max(0, subtotal - discountAmount);
    const taxAmount = taxable * market.taxRate;
    const total = taxable + taxAmount;
    return { subtotal, discountAmount, taxAmount, total };
  }, [cart, discountPct, market]);

  const activeTableLabel =
    channel === 'Dine-In'
      ? `Table ${table}`
      : channel === 'Takeaway'
      ? `Counter Token #${orderCounter}`
      : `Rider Dispatch #${orderCounter}`;

  const fireOrderToKds = () => {
    if (cart.length === 0) return;
    const orderNum = `#ZB-${orderCounter}`;
    const newTicket: KdsTicket = {
      ticketId: `kds-${Date.now()}`,
      orderNumber: orderNum,
      channel,
      tableLabel: activeTableLabel,
      createdAtMs: Date.now(),
      status: 'new',
      lines: cart.map((l) => ({
        name: l.item.name,
        qty: l.qty,
        station: l.item.station,
        modifiers: l.modifiers,
      })),
    };
    setTickets((prev) => [newTicket, ...prev]);
    setOrderCounter((n) => n + 1);
    setFeedbackBanner(`Order ${orderNum} fired to Kitchen Display (${cart.length} item groups routed).`);
    setMobilePane('kds');
  };

  const settleAndPreviewReceipt = () => {
    if (cart.length === 0) return;
    const orderNum = `#ZB-${orderCounter}`;
    const invoiceRef = `${market.fiscalPrefix}-${String(orderCounter).padStart(4, '0')}`;

    const newTicket: KdsTicket = {
      ticketId: `kds-settle-${Date.now()}`,
      orderNumber: orderNum,
      channel,
      tableLabel: activeTableLabel,
      createdAtMs: Date.now(),
      status: 'new',
      lines: cart.map((l) => ({
        name: l.item.name,
        qty: l.qty,
        station: l.item.station,
        modifiers: l.modifiers,
      })),
    };
    setTickets((prev) => [newTicket, ...prev]);

    setReceipt({
      invoiceRef,
      orderNumber: orderNum,
      issuedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      channel,
      tableLabel: activeTableLabel,
      tender: selectedTender,
      marketCode,
      subtotal: totals.subtotal,
      discountPct,
      discountAmount: totals.discountAmount,
      taxAmount: totals.taxAmount,
      total: totals.total,
      lines: cart.map((l) => ({
        name: l.item.name,
        qty: l.qty,
        modifiers: l.modifiers,
        lineTotal: scaleMenuPrice(l.item.basePkrPrice, market) * l.qty,
      })),
    });

    setOrderCounter((n) => n + 1);
    setCart([]);
    setDiscountPct(0);
    setCopiedReceipt(false);
  };

  const advanceTicketStatus = (ticketId: string) => {
    setTickets((prev) =>
      prev.map((t) => {
        if (t.ticketId !== ticketId) return t;
        const next: TicketStatus =
          t.status === 'new' ? 'preparing' : t.status === 'preparing' ? 'ready' : 'preparing';
        return { ...t, status: next };
      })
    );
  };

  const dismissReadyTicket = (ticketId: string) => {
    setTickets((prev) => prev.filter((t) => t.ticketId !== ticketId));
  };

  const loadSampleRush = () => {
    const now = Date.now();
    setTickets([
      {
        ticketId: `rush-1-${now}`,
        orderNumber: `#ZB-${orderCounter}`,
        channel: 'Dine-In',
        tableLabel: 'Table VIP-1',
        createdAtMs: now - 15_000,
        status: 'new',
        lines: [
          { name: 'Makhni Mutton Handi', qty: 1, station: 'Grill', modifiers: ['Extra Cream', 'Green Chili'] },
          { name: 'Charcoal Seekh Kebab Platter', qty: 2, station: 'Grill', modifiers: ['Well Charred'] },
          { name: 'Roghni Garlic Naan', qty: 4, station: 'Tandoor', modifiers: ['Extra Butter'] },
        ],
      },
      {
        ticketId: `rush-2-${now}`,
        orderNumber: `#ZB-${orderCounter + 1}`,
        channel: 'Takeaway',
        tableLabel: 'Counter Token #88',
        createdAtMs: now - 95_000,
        status: 'preparing',
        lines: [
          { name: 'Double Truffle Smash Burger', qty: 2, station: 'Fryer & Pass', modifiers: ['Extra Cheddar'] },
          { name: 'Peri-Peri Loaded Fries', qty: 1, station: 'Fryer & Pass', modifiers: ['Crispy'] },
          { name: 'Iced Spanish Latte', qty: 2, station: 'Bar', modifiers: ['Double Shot'] },
        ],
      },
    ]);
    setOrderCounter((n) => n + 2);
    setFeedbackBanner('Peak-hour sample tickets loaded onto Kitchen Display.');
  };

  const resetSandbox = () => {
    setCart([]);
    setDiscountPct(0);
    setTickets(createInitialTickets());
    setReceipt(null);
    setFeedbackBanner('Sandbox reset to clean shift state.');
  };

  const filteredTickets = useMemo(() => {
    if (activeStation === 'All') return tickets;
    return tickets
      .map((t) => ({
        ...t,
        lines: t.lines.filter((l) => l.station === activeStation),
      }))
      .filter((t) => t.lines.length > 0);
  }, [tickets, activeStation]);

  const allDayCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of filteredTickets) {
      if (t.status === 'ready') continue;
      for (const l of t.lines) {
        map.set(l.name, (map.get(l.name) || 0) + l.qty);
      }
    }
    return Array.from(map.entries()).slice(0, 4);
  }, [filteredTickets]);

  const handleCopyReceipt = async () => {
    if (!receipt) return;
    const rMarket = MARKET_PRESETS[receipt.marketCode];
    const summary = [
      `${rMarket.venueName} (${rMarket.fiscalAuthority})`,
      `Invoice: ${receipt.invoiceRef} · Order: ${receipt.orderNumber}`,
      `${receipt.channel} · ${receipt.tableLabel} · Tender: ${receipt.tender}`,
      ...receipt.lines.map((l) => `${l.qty}x ${l.name} — ${formatMoney(l.lineTotal, rMarket)}`),
      `Tax (${rMarket.taxName}): ${formatMoney(receipt.taxAmount, rMarket)}`,
      `TOTAL: ${formatMoney(receipt.total, rMarket)}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedReceipt(true);
    } catch {
      setCopiedReceipt(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Regional & Utility Control Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl bg-white border border-[#101820]/12 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#64748B] mr-1">Market preset:</span>
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F7F8F3] border border-[#101820]/10">
            {MARKET_LIST.map((preset) => (
              <button
                key={preset.code}
                type="button"
                onClick={() => setMarketCode(preset.code)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  marketCode === preset.code
                    ? 'bg-[#101820] text-[#C8F546]'
                    : 'text-[#475569] hover:text-[#101820]'
                }`}
              >
                {preset.shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2">
          {/* Mobile Pane Switcher */}
          <div className="inline-flex lg:hidden items-center gap-1 p-1 rounded-lg bg-[#F7F8F3] border border-[#101820]/10">
            <button
              type="button"
              onClick={() => setMobilePane('pos')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                mobilePane === 'pos' ? 'bg-[#101820] text-white' : 'text-[#475569]'
              }`}
            >
              Counter POS ({cart.reduce((s, l) => s + l.qty, 0)})
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('kds')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap cursor-pointer ${
                mobilePane === 'kds' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569]'
              }`}
            >
              Kitchen KDS ({tickets.length})
            </button>
          </div>

          <button
            type="button"
            onClick={loadSampleRush}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] border border-[#101820]/12 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Flame className="w-3.5 h-3.5 text-[#D97706]" aria-hidden="true" />
            <span>Load Sample Rush</span>
          </button>
          <button
            type="button"
            onClick={resetSandbox}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#101820] border border-[#101820]/12 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {feedbackBanner && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-[#101820] text-white px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-3"
        >
          <span>{feedbackBanner}</span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            aria-label="Dismiss message"
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Dual-Pane Live Operating Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* LEFT PANE: Daylight Counter POS Terminal */}
        <section
          aria-label="Zill Bill Counter POS Terminal"
          className={`lg:col-span-7 rounded-2xl bg-white border border-[#101820]/12 overflow-hidden flex flex-col ${
            mobilePane === 'kds' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* POS Header */}
          <div className="px-5 py-3.5 bg-[#F7F8F3] border-b border-[#101820]/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Utensils className="w-4 h-4 text-[#101820]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-bold text-[#101820]">Zill Bill POS · Counter Till 01</h2>
                <p className="text-[11px] text-[#64748B]">
                  {market.venueName} · {market.fiscalAuthority}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-white border border-[#101820]/10">
              {(['Dine-In', 'Takeaway', 'Delivery'] as OrderChannel[]).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    channel === ch ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>

          {/* Dine-In Table Selector */}
          {channel === 'Dine-In' && (
            <div className="px-5 py-2.5 border-b border-[#101820]/8 flex items-center gap-2 overflow-x-auto">
              <span className="text-[11px] font-medium text-[#64748B] shrink-0">Active table:</span>
              {TABLES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTable(t)}
                  className={`px-2.5 py-1 text-xs font-mono-tabular font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    table === t
                      ? 'bg-[#C8F546] text-[#101820] border-[#101820]/20'
                      : 'bg-[#F7F8F3] text-[#475569] border-[#101820]/10 hover:text-[#101820]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          )}

          {/* Menu + Cart Split Inside POS */}
          <div className="grid grid-cols-1 md:grid-cols-12 flex-1 divide-y md:divide-y-0 md:divide-x divide-[#101820]/10">
            {/* Menu Catalog */}
            <div className="md:col-span-7 p-4 flex flex-col gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeCategory === cat
                        ? 'bg-[#101820] text-white'
                        : 'bg-[#F7F8F3] text-[#475569] hover:text-[#101820]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className={`grid grid-cols-1 sm:grid-cols-2 gap-2.5 ${compact ? 'max-h-[340px]' : 'max-h-[430px]'} overflow-y-auto pr-1`}>
                {visibleMenu.map((item) => {
                  const unitPrice = scaleMenuPrice(item.basePkrPrice, market);
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[#101820]/10 bg-[#F7F8F3]/70 hover:bg-[#F7F8F3] hover:border-[#101820]/25 p-3 flex flex-col justify-between gap-2.5 transition-colors"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-xs font-bold text-[#101820] leading-snug">{item.name}</h3>
                          <span className="text-xs font-bold font-mono-tabular text-[#101820] shrink-0">
                            {formatMoney(unitPrice, market)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#64748B] mt-1">
                          {item.station} · {item.prepMinutes} min
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => addItemToCart(item, [])}
                          className="flex-1 py-1.5 px-2.5 text-xs font-semibold rounded-lg bg-[#101820] text-white hover:bg-[#1e2c3a] transition-colors cursor-pointer"
                        >
                          + Add
                        </button>
                        <button
                          type="button"
                          onClick={() => setModifierDraft({ item, selected: [item.modifiers[0]] })}
                          className="py-1.5 px-2.5 text-xs font-medium rounded-lg bg-white text-[#101820] border border-[#101820]/15 hover:bg-[#EAECE3] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Modifiers
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Inline Modifier Picker Strip */}
              {modifierDraft && (
                <div className="rounded-xl bg-[#101820] text-white p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold truncate">
                      Customize: {modifierDraft.item.name}
                    </div>
                    <button
                      type="button"
                      onClick={() => setModifierDraft(null)}
                      aria-label="Cancel modifier selection"
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {modifierDraft.item.modifiers.map((mod) => {
                      const active = modifierDraft.selected.includes(mod);
                      return (
                        <button
                          key={mod}
                          type="button"
                          onClick={() =>
                            setModifierDraft((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    selected: active
                                      ? prev.selected.filter((m) => m !== mod)
                                      : [...prev.selected, mod],
                                  }
                                : null
                            )
                          }
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#C8F546] text-[#101820] border-[#C8F546]'
                              : 'bg-white/10 text-slate-200 border-white/15 hover:bg-white/15'
                          }`}
                        >
                          {mod}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      addItemToCart(modifierDraft.item, modifierDraft.selected);
                      setModifierDraft(null);
                    }}
                    className="w-full py-2 text-xs font-semibold rounded-lg bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63] transition-colors cursor-pointer"
                  >
                    Add Customized Item to Ticket
                  </button>
                </div>
              )}
            </div>

            {/* Active Ticket Cart & Checkout */}
            <div className="md:col-span-5 p-4 flex flex-col justify-between gap-4 bg-[#FAFBFA]">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#101820]">
                      Order #ZB-{orderCounter}
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {channel} · {activeTableLabel}
                    </div>
                  </div>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCart([])}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748B] hover:text-[#DC2626] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>

                {cart.length === 0 ? (
                  <div className="py-10 px-4 text-center rounded-xl border border-dashed border-[#101820]/15 bg-white">
                    <p className="text-xs font-semibold text-[#101820]">Ticket is empty</p>
                    <p className="text-[11px] text-[#64748B] mt-1">
                      Tap any menu item on the left to build a live order.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-[#101820]/8 max-h-[210px] overflow-y-auto pr-1">
                    {cart.map((line) => {
                      const linePrice = scaleMenuPrice(line.item.basePkrPrice, market) * line.qty;
                      return (
                        <li key={line.lineId} className="py-2.5 flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#101820] leading-snug">
                              {line.item.name}
                            </div>
                            {line.modifiers.length > 0 && (
                              <div className="text-[11px] text-[#64748B] mt-0.5">
                                {line.modifiers.join(' · ')}
                              </div>
                            )}
                            <div className="mt-1.5 inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label={`Decrease quantity of ${line.item.name}`}
                                onClick={() => updateLineQty(line.lineId, -1)}
                                className="w-6 h-6 rounded border border-[#101820]/15 bg-white flex items-center justify-center text-[#101820] hover:bg-[#F7F8F3] cursor-pointer"
                              >
                                <Minus className="w-3 h-3" aria-hidden="true" />
                              </button>
                              <span className="text-xs font-mono-tabular font-semibold w-5 text-center">
                                {line.qty}
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase quantity of ${line.item.name}`}
                                onClick={() => updateLineQty(line.lineId, 1)}
                                className="w-6 h-6 rounded border border-[#101820]/15 bg-white flex items-center justify-center text-[#101820] hover:bg-[#F7F8F3] cursor-pointer"
                              >
                                <Plus className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                          <span className="text-xs font-bold font-mono-tabular text-[#101820] shrink-0">
                            {formatMoney(linePrice, market)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Discount, Tender & Totals */}
              <div className="space-y-3 pt-3 border-t border-[#101820]/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#64748B]">Promo discount</span>
                  <div className="flex items-center gap-1">
                    {[0, 5, 10, 15].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setDiscountPct(pct)}
                        className={`px-2 py-0.5 text-[11px] font-mono-tabular font-semibold rounded border cursor-pointer ${
                          discountPct === pct
                            ? 'bg-[#101820] text-[#C8F546] border-[#101820]'
                            : 'bg-white text-[#475569] border-[#101820]/12'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-[#475569]">
                    <span>Subtotal</span>
                    <span className="font-mono-tabular">{formatMoney(totals.subtotal, market)}</span>
                  </div>
                  {totals.discountAmount > 0 && (
                    <div className="flex justify-between text-[#059669]">
                      <span>Discount ({discountPct}%)</span>
                      <span className="font-mono-tabular">-{formatMoney(totals.discountAmount, market)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-[#475569]">
                    <span>{market.taxName}</span>
                    <span className="font-mono-tabular">{formatMoney(totals.taxAmount, market)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-[#101820] pt-1.5 border-t border-[#101820]/10">
                    <span>Grand Total</span>
                    <span className="font-mono-tabular">{formatMoney(totals.total, market)}</span>
                  </div>
                </div>

                {/* Regional Payment Tenders */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-[#64748B]">Payment tender</span>
                  <div className="flex flex-wrap gap-1.5">
                    {market.tenders.map((tender) => (
                      <button
                        key={tender}
                        type="button"
                        onClick={() => setSelectedTender(tender)}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          selectedTender === tender
                            ? 'bg-[#101820] text-white border-[#101820]'
                            : 'bg-white text-[#475569] border-[#101820]/15 hover:text-[#101820]'
                        }`}
                      >
                        {tender}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Primary POS Actions */}
                <div className="grid grid-cols-1 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={fireOrderToKds}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#101820] text-white hover:bg-[#1e2c3a] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <ChefHat className="w-4 h-4 text-[#C8F546]" aria-hidden="true" />
                    <span>Fire Order to Kitchen (KDS)</span>
                  </button>
                  <button
                    type="button"
                    disabled={cart.length === 0}
                    onClick={settleAndPreviewReceipt}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63] border border-[#101820]/15 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Receipt className="w-4 h-4" aria-hidden="true" />
                    <span>Settle ({selectedTender}) & Print 80mm Receipt</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT PANE: Dark-Mode Kitchen Display System (KDS) */}
        <section
          aria-label="Zill Bill Kitchen Display System"
          className={`lg:col-span-5 dark-surface rounded-2xl bg-[#0B1120] text-white border border-white/10 overflow-hidden flex flex-col ${
            mobilePane === 'pos' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="px-5 py-3.5 bg-[#101820] border-b border-white/10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ChefHat className="w-4 h-4 text-[#C8F546]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-bold text-white">Zill Bill Kitchen · Live KDS</h2>
                <p className="text-[11px] text-slate-400">
                  Station-routed pass · {tickets.length} active ticket{tickets.length === 1 ? '' : 's'}
                </p>
              </div>
            </div>
            <span className="text-xs font-mono-tabular text-[#C8F546]">
              {new Date(nowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          </div>

          {/* Station Filter Bar */}
          <div className="px-4 py-2.5 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto">
            {STATIONS.map((station) => (
              <button
                key={station}
                type="button"
                onClick={() => setActiveStation(station)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeStation === station
                    ? 'bg-[#C8F546] text-[#101820]'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {station}
              </button>
            ))}
          </div>

          {/* All-Day Production Summary */}
          {allDayCounts.length > 0 && (
            <div className="px-4 py-2 bg-[#101820]/70 border-b border-white/10 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
              <span className="font-semibold text-[#C8F546]">All-Day Queue:</span>
              {allDayCounts.map(([name, count]) => (
                <span key={name} className="font-mono-tabular">
                  {count}× {name.split(' ').slice(0, 2).join(' ')}
                </span>
              ))}
            </div>
          )}

          {/* KDS Ticket Grid */}
          <div className={`p-4 space-y-3 flex-1 overflow-y-auto ${compact ? 'max-h-[420px]' : 'max-h-[540px]'}`}>
            {filteredTickets.length === 0 ? (
              <div className="py-12 px-4 text-center rounded-xl border border-dashed border-white/15">
                <p className="text-sm font-semibold text-white">Pass is clear</p>
                <p className="text-xs text-slate-400 mt-1">
                  Fire an order from the POS counter or load a sample rush to see live routing.
                </p>
              </div>
            ) : (
              filteredTickets.map((ticket) => {
                const elapsedSec = Math.floor((nowMs - ticket.createdAtMs) / 1000);
                const statusLabel =
                  ticket.status === 'ready'
                    ? 'Ready at Expo'
                    : ticket.status === 'preparing'
                    ? 'In Prep'
                    : 'New Ticket';
                const statusHeaderBg =
                  ticket.status === 'ready'
                    ? 'bg-[#059669]/25 border-[#059669]/50 text-emerald-200'
                    : ticket.status === 'preparing'
                    ? 'bg-[#D97706]/25 border-[#D97706]/50 text-amber-200'
                    : 'bg-white/10 border-white/15 text-slate-200';

                return (
                  <article
                    key={ticket.ticketId}
                    className="rounded-xl bg-[#131C2B] border border-white/12 overflow-hidden"
                  >
                    <div className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 ${statusHeaderBg}`}>
                      <div className="text-xs font-bold">
                        {ticket.orderNumber} · {ticket.tableLabel}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-semibold">
                        <span>{statusLabel}</span>
                        <span className="inline-flex items-center gap-1 font-mono-tabular">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {formatElapsed(elapsedSec)}
                        </span>
                      </div>
                    </div>

                    <div className="p-3.5 space-y-2.5">
                      <ul className="space-y-2">
                        {ticket.lines.map((line, idx) => (
                          <li key={`${ticket.ticketId}-${idx}`} className="flex items-start justify-between gap-2 text-xs">
                            <div>
                              <span className="font-mono-tabular font-bold text-[#C8F546] mr-1.5">
                                {line.qty}×
                              </span>
                              <span className="font-semibold text-white">{line.name}</span>
                              {line.modifiers.length > 0 && (
                                <div className="text-[11px] text-amber-300 mt-0.5 pl-5">
                                  {line.modifiers.join(' · ')}
                                </div>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400 shrink-0">{line.station}</span>
                          </li>
                        ))}
                      </ul>

                      <div className="pt-2.5 border-t border-white/10 flex items-center gap-2">
                        {ticket.status !== 'ready' ? (
                          <button
                            type="button"
                            onClick={() => advanceTicketStatus(ticket.ticketId)}
                            className={`flex-1 py-2 px-3 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                              ticket.status === 'new'
                                ? 'bg-white/10 hover:bg-white/20 text-white'
                                : 'bg-[#C8F546] hover:bg-[#D4FA63] text-[#101820]'
                            }`}
                          >
                            {ticket.status === 'new' ? 'Start Prep' : 'Bump Ready'}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => advanceTicketStatus(ticket.ticketId)}
                              className="py-2 px-3 text-xs font-medium rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                            >
                              Recall
                            </button>
                            <button
                              type="button"
                              onClick={() => dismissReadyTicket(ticket.ticketId)}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-[#059669] hover:bg-[#047857] text-white cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Hand Off & Clear</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* 80mm Fiscal Thermal Receipt Modal */}
      {receipt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="80mm Fiscal Thermal Receipt Preview"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4"
          onClick={() => setReceipt(null)}
        >
          <div
            className="w-full max-w-[380px] rounded-2xl bg-white text-[#101820] border border-[#101820]/15 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-[#101820] text-white flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Receipt className="w-4 h-4 text-[#C8F546]" aria-hidden="true" />
                <span>80mm Thermal Fiscal Receipt</span>
              </div>
              <button
                type="button"
                onClick={() => setReceipt(null)}
                aria-label="Close receipt preview"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {(() => {
              const rMarket = MARKET_PRESETS[receipt.marketCode];
              return (
                <div className="p-6 font-mono text-xs space-y-4 max-h-[75vh] overflow-y-auto">
                  <div className="text-center space-y-1 border-b border-dashed border-[#101820]/25 pb-3">
                    <div className="text-sm font-bold tracking-tight uppercase">{rMarket.venueName}</div>
                    <div className="text-[11px] text-[#475569]">{rMarket.venueAddress}</div>
                    <div className="text-[11px] font-semibold text-[#101820]">{rMarket.fiscalAuthority}</div>
                  </div>

                  <div className="space-y-1 text-[11px] border-b border-dashed border-[#101820]/25 pb-3">
                    <div className="flex justify-between">
                      <span>Order: {receipt.orderNumber}</span>
                      <span>{receipt.issuedAt}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>{receipt.channel}</span>
                      <span>{receipt.tableLabel}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Fiscal Ref:</span>
                      <span className="font-semibold">{receipt.invoiceRef}</span>
                    </div>
                  </div>

                  <div className="space-y-2 border-b border-dashed border-[#101820]/25 pb-3">
                    {receipt.lines.map((line, i) => (
                      <div key={i} className="space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span>
                            {line.qty}× {line.name}
                          </span>
                          <span className="tabular-nums shrink-0">{formatMoney(line.lineTotal, rMarket)}</span>
                        </div>
                        {line.modifiers.length > 0 && (
                          <div className="text-[10px] text-[#64748B] pl-4">
                            {line.modifiers.join(', ')}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1 border-b border-dashed border-[#101820]/25 pb-3">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span className="tabular-nums">{formatMoney(receipt.subtotal, rMarket)}</span>
                    </div>
                    {receipt.discountAmount > 0 && (
                      <div className="flex justify-between">
                        <span>Discount ({receipt.discountPct}%)</span>
                        <span className="tabular-nums">-{formatMoney(receipt.discountAmount, rMarket)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>{rMarket.taxName}</span>
                      <span className="tabular-nums">{formatMoney(receipt.taxAmount, rMarket)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-bold pt-1">
                      <span>TOTAL PAID ({receipt.tender})</span>
                      <span className="tabular-nums">{formatMoney(receipt.total, rMarket)}</span>
                    </div>
                  </div>

                  <div className="text-center space-y-2 pt-1">
                    <FiscalQrGraphic seed={receipt.invoiceRef} />
                    <p className="text-[10px] text-[#64748B]">
                      Powered by Zill Bill · Every Order. One System.
                    </p>
                  </div>
                </div>
              );
            })()}

            <div className="px-5 py-3.5 bg-[#F7F8F3] border-t border-[#101820]/10 flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-semibold rounded-lg bg-[#101820] text-white hover:bg-[#1e2c3a] cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Print</span>
              </button>
              <button
                type="button"
                onClick={handleCopyReceipt}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-semibold rounded-lg bg-white text-[#101820] border border-[#101820]/15 hover:bg-[#EAECE3] cursor-pointer"
              >
                {copiedReceipt ? <Check className="w-3.5 h-3.5 text-[#059669]" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                <span>{copiedReceipt ? 'Copied' : 'Copy Text'}</span>
              </button>
              <button
                type="button"
                onClick={() => setReceipt(null)}
                className="py-2.5 px-3.5 text-xs font-semibold rounded-lg bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63] cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
