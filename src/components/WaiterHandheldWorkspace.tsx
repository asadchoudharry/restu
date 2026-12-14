import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ChefHat,
  CreditCard,
  Flame,
  Minus,
  Plus,
  Receipt,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Utensils,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { FloorTable, MenuItem, OrderItem, SystemContextPayload } from '../types/rektrs.ts';
import { formatMoney } from '../utils/money.ts';
import { playClickTone, playOrderBell, playWaiterReadyAlert, speakAnnouncement } from '../utils/sound.ts';

interface Props {
  ctx: SystemContextPayload;
  onContextUpdate: (next: SystemContextPayload) => void;
  onHandoffToTill?: (tableId: string, openSplit?: boolean) => void;
  canOpenTill?: boolean;
}

type WaiterTab = 'TABLES' | 'ORDER' | 'READY' | 'BILLS';

export const WaiterHandheldWorkspace: React.FC<Props> = ({
  ctx,
  onContextUpdate,
  onHandoffToTill,
  canOpenTill = false,
}) => {
  const [tab, setTab] = useState<WaiterTab>('TABLES');
  const [selectedZone, setSelectedZone] = useState<string>('All');
  const [selectedTableId, setSelectedTableId] = useState<string>(ctx.tables[0]?.id || '');
  const [activeCourse, setActiveCourse] = useState<1 | 2 | 3>(1);
  const [cart, setCart] = useState<OrderItem[]>([]);
  const [search, setSearch] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('All');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const selectedTable: FloorTable | undefined = useMemo(
    () => ctx.tables.find((t) => t.id === selectedTableId) || ctx.tables[0],
    [ctx.tables, selectedTableId]
  );

  const zones = useMemo(() => {
    const z = Array.from(new Set(ctx.tables.map((t) => t.zone)));
    return ['All', ...z];
  }, [ctx.tables]);

  const categories = useMemo(() => {
    const cats = Array.from(new Set(ctx.catalog.map((c) => c.category)));
    return ['All', ...cats];
  }, [ctx.catalog]);

  const filteredTables = useMemo(
    () => ctx.tables.filter((t) => selectedZone === 'All' || t.zone === selectedZone),
    [ctx.tables, selectedZone]
  );

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ctx.catalog.filter((item) => {
      if (selectedCat !== 'All' && item.category !== selectedCat) return false;
      if (q && !item.name.toLowerCase().includes(q) && !(item.urduName || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [ctx.catalog, selectedCat, search]);

  const readyTickets = useMemo(
    () =>
      ctx.kdsTickets.filter(
        (t) => t.status === 'BUMPED' && !t.servedByWaiter && (t.channel === 'DINE_IN' || Boolean(t.tableName))
      ),
    [ctx.kdsTickets]
  );

  const [voiceAlertsEnabled, setVoiceAlertsEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('rektrs_waiter_voice_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const announcedReadyIdsRef = useRef<Set<string>>(new Set(readyTickets.map((t) => t.id)));

  // Relevant Waiter-Targeted Voice & Sound Announcement when Kitchen bumps an order to Ready
  useEffect(() => {
    const currentUserId = ctx.user?.id;
    const currentUserName = (ctx.user?.name || '').trim().toLowerCase();
    const newlyReady = readyTickets.filter((t) => !announcedReadyIdsRef.current.has(t.id));
    if (newlyReady.length === 0) return;

    for (const t of newlyReady) {
      announcedReadyIdsRef.current.add(t.id);
      const tbl = t.tableName ? ctx.tables.find((x) => x.name === t.tableName) : undefined;
      const isRelevantToWaiter =
        !tbl?.assignedWaiterId && !tbl?.assignedWaiterName
          ? true
          : (currentUserId && tbl.assignedWaiterId === currentUserId) ||
            (Boolean(currentUserName) && (tbl.assignedWaiterName || '').trim().toLowerCase() === currentUserName);

      if (isRelevantToWaiter) {
        if (voiceAlertsEnabled) {
          playWaiterReadyAlert();
          speakAnnouncement(
            `Order ${t.orderNumber} for ${t.tableName ? `Table ${t.tableName}` : 'Dine In'} is ready at Expo`
          );
        }
        showToast(`Order ${t.orderNumber} (${t.tableName || 'Expo'}) is READY to serve!`);
      }
    }
  }, [readyTickets, ctx.tables, ctx.user?.id, ctx.user?.name, voiceAlertsEnabled]);

  const heldCourseTickets = useMemo(
    () => ctx.kdsTickets.filter((t) => t.status === 'HELD_COURSE'),
    [ctx.kdsTickets]
  );

  const activeTablesWithBills = useMemo(
    () => ctx.tables.filter((t) => t.status !== 'FREE'),
    [ctx.tables]
  );

  const addItemToPad = (item: MenuItem) => {
    if (item.soldOut86) {
      showToast(`${item.name} is 86'd (Sold Out) in kitchen.`);
      return;
    }
    playClickTone();
    const unitPrice = item.branchPrices?.[ctx.branchName] ?? item.pricePaisa;
    setCart((prev) => {
      const existing = prev.find((l) => l.itemId === item.id && (l.courseNo || 1) === activeCourse);
      if (existing) {
        return prev.map((l) => (l.lineId === existing.lineId ? { ...l, qty: l.qty + 1 } : l));
      }
      return [
        ...prev,
        {
          lineId: `wl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          itemId: item.id,
          name: item.name,
          urduName: item.urduName,
          station: item.station,
          prepMinutes: item.prepMinutes,
          qty: 1,
          unitPricePaisa: unitPrice,
          discountPaisa: 0,
          modifiers: [],
          courseNo: activeCourse,
          allergens: item.allergens,
        },
      ];
    });
  };

  const adjustQty = (lineId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.lineId === lineId ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0)
    );
  };

  const cartTotalPaisa = useMemo(
    () => cart.reduce((sum, l) => sum + l.unitPricePaisa * l.qty, 0),
    [cart]
  );

  const sendOrderAndStay = async () => {
    if (!selectedTable) {
      showToast('Select a table first.');
      return;
    }
    if (cart.length === 0) {
      showToast('Tap menu items to add to order.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'DINE_IN',
          tableId: selectedTable.id,
          items: cart,
          mode: 'FIRE',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.message || 'Could not send order to kitchen.');
        return;
      }
      playOrderBell();
      onContextUpdate(data.context);
      const heldCourses = Array.from(new Set(cart.filter((c) => (c.courseNo || 1) > 1).map((c) => c.courseNo)));
      setCart([]);
      setActiveCourse(1);
      showToast(
        heldCourses.length > 0
          ? `Sent to ${selectedTable.name}! Course 1 fired · Course ${heldCourses.join(', ')} held on KDS.`
          : `Fired ${data.order.orderNumber} to kitchen for ${selectedTable.name}.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTableAction = async (
    tableId: string,
    action: 'APPROVE_QR' | 'FIRE_NEXT_COURSE' | 'MARK_BILLED' | 'CLEAR_FREE'
  ) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/floor/tables/${tableId}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        const next = (await res.json()) as SystemContextPayload;
        onContextUpdate(next);
        playClickTone();
        showToast(
          action === 'APPROVE_QR'
            ? 'Guest QR session approved!'
            : action === 'FIRE_NEXT_COURSE'
              ? 'Next course fired to kitchen stations!'
              : action === 'MARK_BILLED'
                ? 'Check printed & table marked Billed.'
                : 'Table cleared & ready for next guests.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const fireCourseForTable = async (tableId: string, courseNo: 2 | 3) => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/waiter/fire-course', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tableId, courseNo }),
      });
      if (res.ok) {
        const data = await res.json();
        onContextUpdate(data.context);
        playOrderBell();
        showToast(`Fired Course ${courseNo} (${data.firedCount} ticket(s) sent to KDS).`);
      }
    } finally {
      setBusy(false);
    }
  };

  const markTicketServed = async (ticketId: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/waiter/mark-served', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId }),
      });
      if (res.ok) {
        const next = (await res.json()) as SystemContextPayload;
        onContextUpdate(next);
        playClickTone();
        showToast('Marked served at table.');
      }
    } finally {
      setBusy(false);
    }
  };

  const statusTone = (status: FloorTable['status']) => {
    switch (status) {
      case 'FOOD_READY':
        return 'border-amber-400 bg-amber-50 text-amber-900';
      case 'OCCUPIED':
        return 'border-emerald-300 bg-emerald-50/70 text-emerald-950';
      case 'BILLED':
        return 'border-sky-300 bg-sky-50 text-sky-950';
      default:
        return 'border-slate-200 bg-white text-slate-800';
    }
  };

  return (
    <div className="flex h-full w-full flex-col bg-[#F8FAFC] text-slate-900">
      {/* Branded Zill Bill Waiter Handheld Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950 px-4 py-3 text-white shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-md ring-1 ring-emerald-400/30">
            <Utensils className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display text-sm font-extrabold tracking-tight text-white sm:text-base">
                Zill Bill Waiter · {ctx.branchName}
              </h1>
              {readyTickets.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300 ring-1 ring-amber-400/40">
                  <Bell className="h-3 w-3" /> {readyTickets.length} Ready
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              {ctx.user?.name ? `${ctx.user.name} · ` : ''}
              {selectedTable ? `Active Table: ${selectedTable.name} (${selectedTable.zone})` : 'Select a table to start'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            const next = !voiceAlertsEnabled;
            setVoiceAlertsEnabled(next);
            try {
              localStorage.setItem('rektrs_waiter_voice_v1', String(next));
            } catch {
              // ignore storage quota
            }
            if (next) {
              playWaiterReadyAlert();
              speakAnnouncement('Waiter ready order alerts enabled');
            }
          }}
          className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
            voiceAlertsEnabled
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
              : 'border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700'
          }`}
          title="Toggle Waiter Expo Ready Voice & Chime Alerts"
        >
          {voiceAlertsEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          <span>{voiceAlertsEnabled ? 'Ready Voice: ON' : 'Voice: OFF'}</span>
        </button>

        {/* Desktop quick tab switcher (hidden on small mobile where bottom thumb nav takes over) */}
        <div className="hidden items-center gap-1 rounded-xl bg-slate-100 p-1 sm:flex">
          {(
            [
              { id: 'TABLES', label: 'Tables', count: ctx.tables.filter((t) => t.status !== 'FREE').length },
              { id: 'ORDER', label: 'Order Pad', count: cart.reduce((s, c) => s + c.qty, 0) },
              { id: 'READY', label: 'Expo Ready', count: readyTickets.length + heldCourseTickets.length },
              { id: 'BILLS', label: 'Bills', count: activeTablesWithBills.length },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                tab === t.id ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-white'
              }`}
            >
              <span>{t.label}</span>
              {t.count > 0 && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-mono tabular-nums ${
                    tab === t.id ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Live Toast */}
      {toast && (
        <div className="bg-emerald-600 px-4 py-2 text-center text-xs font-bold text-white shadow-sm">
          {toast}
        </div>
      )}

      {/* Main Content Scroll Area */}
      <div className="flex-1 overflow-y-auto p-3 pb-24 sm:p-5 sm:pb-6">
        {/* TAB 1: TABLES */}
        {tab === 'TABLES' && (
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {zones.map((z) => (
                <button
                  key={z}
                  onClick={() => setSelectedZone(z)}
                  className={`min-h-[40px] rounded-xl px-4 text-xs font-bold transition ${
                    selectedZone === z
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {z}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredTables.map((tbl) => {
                const tableHeld = heldCourseTickets.filter((k) => k.tableName === tbl.name);
                return (
                  <div
                    key={tbl.id}
                    className={`rounded-2xl border p-4 shadow-xs transition ${statusTone(tbl.status)} ${
                      selectedTable?.id === tbl.id ? 'ring-2 ring-emerald-500' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-display text-lg font-extrabold">{tbl.name}</span>
                          <span className="text-[11px] font-semibold opacity-75">· {tbl.seats} seats</span>
                        </div>
                        <div className="text-[11px] font-medium opacity-75">
                          {tbl.zone} · PIN <span className="font-mono font-bold">{tbl.tablePin}</span>
                        </div>
                      </div>
                      <span className="rounded-lg bg-white/85 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-800 shadow-2xs">
                        {tbl.status.replace('_', ' ')}
                      </span>
                    </div>

                    {tbl.billPaisa ? (
                      <div className="mt-3 flex items-center justify-between rounded-xl bg-white/80 px-3 py-2 text-xs">
                        <span className="font-semibold text-slate-600">
                          Running Check {tbl.courseFired ? `· Course ${tbl.courseFired}` : ''}
                        </span>
                        <span className="font-mono font-extrabold tabular-nums text-slate-900">
                          {formatMoney(tbl.billPaisa)}
                        </span>
                      </div>
                    ) : (
                      <div className="mt-3 text-xs font-medium text-slate-500">Available for seating</div>
                    )}

                    {/* Action Row - Large ≥44px Thumb Targets */}
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        disabled={busy}
                        onClick={() => {
                          setSelectedTableId(tbl.id);
                          setTab('ORDER');
                        }}
                        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 active:scale-[0.98]"
                      >
                        <Plus className="h-4 w-4" />
                        <span>Take Order</span>
                      </button>

                      {tbl.qrApprovalPending ? (
                        <button
                          disabled={busy}
                          onClick={() => void handleTableAction(tbl.id, 'APPROVE_QR')}
                          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-bold text-white hover:bg-amber-600"
                        >
                          <Sparkles className="h-4 w-4" />
                          <span>Approve QR</span>
                        </button>
                      ) : tableHeld.length > 0 ? (
                        <button
                          disabled={busy}
                          onClick={() =>
                            void fireCourseForTable(tbl.id, (tableHeld[0].courseNo as 2 | 3) || 2)
                          }
                          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-3 text-xs font-bold text-white hover:bg-orange-700"
                        >
                          <Flame className="h-4 w-4" />
                          <span>Fire C{tableHeld[0].courseNo || 2}</span>
                        </button>
                      ) : tbl.status !== 'FREE' ? (
                        <button
                          disabled={busy}
                          onClick={() => void handleTableAction(tbl.id, 'FIRE_NEXT_COURSE')}
                          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
                        >
                          <Flame className="h-4 w-4 text-orange-500" />
                          <span>Fire Next</span>
                        </button>
                      ) : (
                        <button
                          disabled={busy}
                          onClick={() => {
                            setSelectedTableId(tbl.id);
                            setTab('ORDER');
                          }}
                          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          <span>Seat Party</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: ORDER PAD WITH COURSE 1 / 2 / 3 HOLD & FIRE */}
        {tab === 'ORDER' && (
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Menu Selector */}
            <div className="space-y-3 lg:col-span-7">
              <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-500">Table:</span>
                    <select
                      value={selectedTable?.id || ''}
                      onChange={(e) => setSelectedTableId(e.target.value)}
                      className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-900"
                    >
                      {ctx.tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.zone})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Course 1 / 2 / 3 Segmented Selector */}
                  <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
                    {([1, 2, 3] as const).map((c) => (
                      <button
                        key={c}
                        onClick={() => setActiveCourse(c)}
                        className={`min-h-[36px] rounded-lg px-3 text-[11px] font-extrabold transition ${
                          activeCourse === c
                            ? c === 1
                              ? 'bg-emerald-600 text-white'
                              : 'bg-orange-500 text-white'
                            : 'text-slate-600 hover:bg-white'
                        }`}
                      >
                        {c === 1 ? 'C1 · Fire Now' : c === 2 ? 'C2 · Hold Mains' : 'C3 · Hold Dessert'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Search + Categories */}
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search burgers, karahi, BBQ..."
                      className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs font-medium outline-none focus:border-emerald-500 focus:bg-white"
                    />
                  </div>
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        onClick={() => setSelectedCat(cat)}
                        className={`min-h-[42px] shrink-0 rounded-xl px-3 text-xs font-bold transition ${
                          selectedCat === cat ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {filteredCatalog.map((item) => {
                  const price = item.branchPrices?.[ctx.branchName] ?? item.pricePaisa;
                  return (
                    <button
                      key={item.id}
                      onClick={() => addItemToPad(item)}
                      disabled={item.soldOut86}
                      className={`flex min-h-[96px] flex-col justify-between rounded-2xl border p-3 text-left transition active:scale-[0.98] ${
                        item.soldOut86
                          ? 'cursor-not-allowed border-slate-200 bg-slate-100 opacity-50'
                          : 'border-slate-200 bg-white hover:border-emerald-400 hover:shadow-xs'
                      }`}
                    >
                      <div>
                        <div className="line-clamp-2 text-xs font-extrabold text-slate-900">{item.name}</div>
                        {item.urduName && (
                          <div className="font-urdu mt-0.5 text-[11px] text-slate-500">{item.urduName}</div>
                        )}
                        {item.allergens && item.allergens.length > 0 && (
                          <div className="mt-0.5 truncate text-[10px] font-semibold text-amber-700">
                            {item.allergens.join(' · ')}
                          </div>
                        )}
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="font-mono text-xs font-extrabold tabular-nums text-emerald-700">
                          {formatMoney(price)}
                        </span>
                        <span className="text-[10px] font-bold text-slate-400">{item.station}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Course Ticket Cart */}
            <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="font-display text-sm font-extrabold text-slate-900">
                    {selectedTable?.name || 'No Table'} · Order Pad
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Course 1 fires immediately; Courses 2–3 hold on KDS until fired.
                  </p>
                </div>
                {cart.length > 0 && (
                  <button
                    onClick={() => setCart([])}
                    className="text-xs font-bold text-rose-600 hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="my-3 flex-1 space-y-2.5">
                {cart.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 py-10 text-center">
                    <ShoppingBag className="h-7 w-7 text-slate-300" />
                    <p className="mt-2 text-xs font-semibold text-slate-500">Tap menu items to build course tickets</p>
                  </div>
                ) : (
                  ([1, 2, 3] as const).map((courseNum) => {
                    const lines = cart.filter((l) => (l.courseNo || 1) === courseNum);
                    if (lines.length === 0) return null;
                    return (
                      <div key={courseNum} className="rounded-xl border border-slate-200 bg-slate-50/80 p-2.5">
                        <div className="mb-2 flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wider">
                          <span className={courseNum === 1 ? 'text-emerald-700' : 'text-orange-600'}>
                            Course {courseNum} · {courseNum === 1 ? 'Fire Immediately' : 'Hold on KDS'}
                          </span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {lines.reduce((s, l) => s + l.qty, 0)} items
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {lines.map((line) => (
                            <div
                              key={line.lineId}
                              className="flex items-center justify-between rounded-lg bg-white px-2.5 py-2 text-xs shadow-2xs"
                            >
                              <div className="min-w-0 pr-2">
                                <div className="truncate font-bold text-slate-900">{line.name}</div>
                                <div className="font-mono text-[11px] tabular-nums text-slate-500">
                                  {formatMoney(line.unitPricePaisa * line.qty)}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => adjustQty(line.lineId, -1)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>
                                <span className="w-5 text-center font-mono font-extrabold tabular-nums">
                                  {line.qty}
                                </span>
                                <button
                                  onClick={() => adjustQty(line.lineId, 1)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="border-t border-slate-100 pt-3">
                <div className="mb-3 flex items-center justify-between text-sm font-extrabold">
                  <span>Pad Subtotal</span>
                  <span className="font-mono tabular-nums text-slate-900">{formatMoney(cartTotalPaisa)}</span>
                </div>
                <button
                  disabled={busy || cart.length === 0 || !ctx.shift}
                  onClick={() => void sendOrderAndStay()}
                  className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  <span>{ctx.shift ? 'Send to Kitchen & Stay' : 'Open Shift on Till First'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: EXPO FOOD READY + HELD COURSES */}
        {tab === 'READY' && (
          <div className="mx-auto max-w-4xl space-y-5">
            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Bell className="h-4.5 w-4.5 text-amber-500" />
                <h2 className="font-display text-sm font-extrabold uppercase tracking-wider text-slate-800">
                  Expo Food Ready for Pickup ({readyTickets.length})
                </h2>
              </div>
              {readyTickets.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
                  No bumped food waiting at the kitchen pass right now.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {readyTickets.map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-col justify-between rounded-2xl border border-amber-300 bg-amber-50/70 p-4 shadow-2xs"
                    >
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="font-display text-base font-extrabold text-amber-950">
                            {t.tableName || t.orderNumber}
                          </span>
                          <span className="font-mono text-xs font-bold text-amber-800">{t.orderNumber}</span>
                        </div>
                        <ul className="mt-2 space-y-1 text-xs font-semibold text-slate-800">
                          {t.items.map((it) => (
                            <li key={it.lineId}>
                              {it.qty}× {it.name}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <button
                        disabled={busy}
                        onClick={() => void markTicketServed(t.id)}
                        className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-extrabold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Picked Up & Served</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <ChefHat className="h-4.5 w-4.5 text-orange-600" />
                <h2 className="font-display text-sm font-extrabold uppercase tracking-wider text-slate-800">
                  Held Courses Waiting to Fire ({heldCourseTickets.length})
                </h2>
              </div>
              {heldCourseTickets.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
                  No courses currently held. Add Course 2 or Course 3 items in the Order Pad to stage multi-course dining.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {heldCourseTickets.map((t) => {
                    const matchedTbl = ctx.tables.find((tb) => tb.name === t.tableName);
                    return (
                      <div
                        key={t.id}
                        className="flex flex-col justify-between rounded-2xl border border-orange-200 bg-white p-4 shadow-2xs"
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-display text-base font-extrabold text-slate-900">
                              {t.tableName || 'Dine-In'} · Course {t.courseNo || 2}
                            </span>
                            <span className="rounded-md bg-orange-100 px-2 py-0.5 text-[10px] font-extrabold text-orange-800">
                              HELD
                            </span>
                          </div>
                          <ul className="mt-2 space-y-1 text-xs font-semibold text-slate-700">
                            {t.items.map((it) => (
                              <li key={it.lineId}>
                                {it.qty}× {it.name}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <button
                          disabled={busy}
                          onClick={async () => {
                            if (matchedTbl) {
                              await fireCourseForTable(matchedTbl.id, (t.courseNo as 2 | 3) || 2);
                            } else {
                              const res = await fetch(`/api/v1/kds/tickets/${t.id}/fire`, { method: 'POST' });
                              if (res.ok) onContextUpdate(await res.json());
                            }
                          }}
                          className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-xl bg-orange-600 text-xs font-extrabold text-white hover:bg-orange-700"
                        >
                          <Flame className="h-4 w-4" />
                          <span>Fire Course {t.courseNo || 2} to Kitchen</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: OPEN TABLE BILLS */}
        {tab === 'BILLS' && (
          <div className="mx-auto max-w-4xl space-y-3">
            {activeTablesWithBills.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                All tables are currently free.
              </div>
            ) : (
              activeTablesWithBills.map((tbl) => (
                <div
                  key={tbl.id}
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display text-base font-extrabold text-slate-900">{tbl.name}</span>
                      <span className="text-xs font-semibold text-slate-500">{tbl.zone}</span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-extrabold tabular-nums text-emerald-700">
                      Running Bill: {formatMoney(tbl.billPaisa || 0)}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      disabled={busy}
                      onClick={() => void handleTableAction(tbl.id, 'MARK_BILLED')}
                      className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                    >
                      <Receipt className="h-4 w-4" />
                      <span>Print Check</span>
                    </button>
                    {canOpenTill && onHandoffToTill && (
                      <button
                        onClick={() => onHandoffToTill(tbl.id, false)}
                        className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800"
                      >
                        <CreditCard className="h-4 w-4" />
                        <span>Settle on Till</span>
                      </button>
                    )}
                    <button
                      disabled={busy}
                      onClick={() => void handleTableAction(tbl.id, 'CLEAR_FREE')}
                      className="min-h-[44px] rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                    >
                      Clear Table
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Mobile Bottom Thumb-Zone Navigation Bar (visible on mobile screens <640px) */}
      <nav className="fixed right-0 bottom-0 left-0 z-30 grid grid-cols-4 border-t border-slate-200 bg-white px-2 py-1.5 shadow-lg sm:hidden">
        {(
          [
            { id: 'TABLES', label: 'Tables', icon: Utensils, badge: 0 },
            { id: 'ORDER', label: 'Order', icon: Plus, badge: cart.reduce((s, c) => s + c.qty, 0) },
            { id: 'READY', label: 'Ready', icon: Bell, badge: readyTickets.length + heldCourseTickets.length },
            { id: 'BILLS', label: 'Bills', icon: Receipt, badge: activeTablesWithBills.length },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`relative flex min-h-[48px] flex-col items-center justify-center rounded-xl text-[11px] font-bold transition ${
                active ? 'bg-emerald-50 text-emerald-700' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4.5 w-4.5" />
              <span className="mt-0.5">{item.label}</span>
              {item.badge > 0 && (
                <span className="absolute top-1 right-3 rounded-full bg-orange-500 px-1.5 text-[9px] font-extrabold text-white">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
};
