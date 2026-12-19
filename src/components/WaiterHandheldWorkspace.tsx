import { sectionTabNames } from '../lib/menu-sections.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ChefHat,
  Clock,
  CreditCard,
  Eye,
  Flame,
  MessageSquarePlus,
  Minus,
  Plus,
  Receipt,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Users,
  Utensils,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { FloorTable, MenuItem, OrderItem, SystemContextPayload } from '../types/rektrs.ts';
import { formatMoney } from '../utils/money.ts';
import { playClickTone, playOrderBell, playWaiterReadyAlert, speakAnnouncement } from '../utils/sound.ts';
import { OrderViewModal } from './OrderViewModal.tsx';
import { hardwareHub } from '../lib/hardware-hub.ts';
import {
  connectToRestaurantNetwork,
  EdgeHubError,
  postEdgeOrder,
  pushMenuSnapshotThrottled,
} from '../lib/edge-hub.ts';
import {
  listPendingWaiterOrders,
  notePendingAttempt,
  queuePendingWaiterOrder,
  removePendingWaiterOrder,
} from '../lib/waiter-pending-queue.ts';

interface Props {
  ctx: SystemContextPayload;
  onContextUpdate: (next: SystemContextPayload) => void;
  onHandoffToTill?: (tableId: string, openSplit?: boolean) => void;
  canOpenTill?: boolean;
}

type WaiterTab = 'TABLES' | 'ORDER' | 'READY' | 'BILLS';

const QUICK_NOTES = ['Less Spicy', 'No Onion', 'Extra Crispy', 'Well Done', 'Allergy Alert'];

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
  const [activeSeat, setActiveSeat] = useState<number>(1);
  const [persons, setPersons] = useState<number>(2);
  const [occupiedSeats, setOccupiedSeats] = useState<number[]>([1, 2]);
  const [cart, setCart] = useState<OrderItem[]>([]);
  const [search, setSearch] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('All');
  const [busy, setBusy] = useState(false);
  const sendingRef = useRef(false);
  const submissionRef = useRef<{ signature: string; key: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [orderViewOpen, setOrderViewOpen] = useState(false);
  const [edgeConnectState, setEdgeConnectState] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [editingNoteLineId, setEditingNoteLineId] = useState<string | null>(null);
  // Draft of the already-sent bill while the waiter edits it. Null = no
  // edit in progress; Save Bill posts it back onto the SAME open order.
  const [sentDraft, setSentDraft] = useState<OrderItem[] | null>(null);
  const [sentDraftOrderId, setSentDraftOrderId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [pendingPhoneCount, setPendingPhoneCount] = useState(() => listPendingWaiterOrders().length);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  // While online, keep the Cashier PC Edge Hub's menu/settings snapshot
  // fresh (light + throttled inside) so offline orders price correctly.
  useEffect(() => {
    void pushMenuSnapshotThrottled(ctx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.snapshotVersion]);

  // P08: orders queued on this phone (cloud + hub both unreachable)
  // retry automatically every 30s and when the browser comes back
  // online. Same UUID everywhere — a retry can never duplicate.
  useEffect(() => {
    let cancelled = false;
    const retryPending = async () => {
      for (const pending of listPendingWaiterOrders()) {
        if (cancelled) return;
        notePendingAttempt(pending.uuid);
        try {
          await postEdgeOrder(ctx, {
            uuid: pending.uuid,
            tableId: pending.tableId,
            tableName: pending.tableName,
            items: pending.items as OrderItem[],
            waiterName: pending.waiterName,
            orderType: 'DINE_IN',
          });
          removePendingWaiterOrder(pending.uuid);
          if (!cancelled) {
            setPendingPhoneCount(listPendingWaiterOrders().length);
            showToast(`Queued order for ${pending.tableName} sent to the Cashier PC.`);
          }
        } catch {
          /* hub still unreachable — stays queued on the phone */
        }
      }
      if (!cancelled) setPendingPhoneCount(listPendingWaiterOrders().length);
    };
    void retryPending();
    const timer = window.setInterval(() => void retryPending(), 30000);
    const onOnline = () => void retryPending();
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // User-gesture LAN health call: this is what makes Chrome show the
  // Local Network Access permission prompt before an offline order
  // depends on it.
  const handleConnectRestaurantNetwork = async () => {
    if (edgeConnectState === 'connecting') return;
    setEdgeConnectState('connecting');
    try {
      await connectToRestaurantNetwork(ctx);
      setEdgeConnectState('connected');
      showToast('Connected to the restaurant network — Cashier PC found. Offline orders will work.');
    } catch (err) {
      setEdgeConnectState('error');
      showToast(
        err instanceof EdgeHubError
          ? err.message
          : 'Could not reach the Cashier PC — check the restaurant Wi-Fi.'
      );
    }
  };

  const selectedTable: FloorTable | undefined = useMemo(
    () => ctx.tables.find((t) => t.id === selectedTableId) || ctx.tables[0],
    [ctx.tables, selectedTableId]
  );

  const activeTableSentOrder = useMemo(() => {
    if (!selectedTable) return null;
    if (selectedTable.activeOrderId) {
      return ctx.orders.find((o) => o.id === selectedTable.activeOrderId) || null;
    }
    return (
      ctx.orders.find(
        (o) =>
          o.tableId === selectedTable.id &&
          (o.status === 'FIRED' || o.status === 'HELD')
      ) || null
    );
  }, [ctx.orders, selectedTable]);

  const zones = useMemo(() => {
    const z = Array.from(new Set(ctx.tables.map((t) => t.zone)));
    return ['All', ...z];
  }, [ctx.tables]);

  const categories = useMemo(() => {
    return ['All', ...sectionTabNames(ctx.catalog, ctx.menuSections, { onlyWithItems: true })];
  }, [ctx.catalog, ctx.menuSections]);

  const filteredTables = useMemo(
    () => ctx.tables.filter((t) => selectedZone === 'All' || t.zone === selectedZone),
    [ctx.tables, selectedZone]
  );

  const tableStats = useMemo(() => {
    let free = 0;
    let occupied = 0;
    let ready = 0;
    let billed = 0;
    for (const t of ctx.tables) {
      if (t.status === 'FREE') free += 1;
      else if (t.status === 'FOOD_READY') ready += 1;
      else if (t.status === 'BILLED') billed += 1;
      else occupied += 1;
    }
    return { free, occupied, ready, billed };
  }, [ctx.tables]);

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

  // KDS off = paper KOT kitchen: no Expo, no bump, no ready voice.
  // Waiter checks the sent order on the pad/checks and marks delivered.
  const kdsOff =
    ctx.enterpriseProfile?.kdsDisplayEnabled === false ||
    !ctx.modules.some((m) => m.id === 'M-01' && m.active);
  useEffect(() => {
    if (kdsOff && tab === 'READY') setTab('BILLS');
  }, [kdsOff, tab]);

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
  const announcedReadyIdsRef = useRef<Set<string>>(new Set());

  // Relevant Waiter-Targeted Voice & Sound Announcement when Kitchen bumps an order to Ready
  useEffect(() => {
    if (kdsOff) return;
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
  }, [kdsOff, readyTickets, ctx.tables, ctx.user?.id, ctx.user?.name, voiceAlertsEnabled]);

  const heldCourseTickets = useMemo(
    () => ctx.kdsTickets.filter((t) => t.status === 'HELD_COURSE'),
    [ctx.kdsTickets]
  );

  const activeTablesWithBills = useMemo(
    () => ctx.tables.filter((t) => t.status !== 'FREE'),
    [ctx.tables]
  );

  const cartQtyByItemId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(line.itemId, (map.get(line.itemId) || 0) + line.qty);
    }
    return map;
  }, [cart]);

  const addItemToPad = (item: MenuItem) => {
    if (item.soldOut86) {
      showToast(`${item.name} is 86'd (Sold Out) in kitchen.`);
      return;
    }
    playClickTone();
    const unitPrice = item.branchPrices?.[ctx.branchName] ?? item.pricePaisa;
    setCart((prev) => {
      const existing = prev.find(
        (l) => l.itemId === item.id && (l.courseNo || 1) === activeCourse && (l.seatNo || 1) === activeSeat
      );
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
          seatNo: activeSeat,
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

  const removeLine = (lineId: string) => {
    setCart((prev) => prev.filter((l) => l.lineId !== lineId));
  };

  const sentDraftItems = sentDraft && sentDraftOrderId === activeTableSentOrder?.id
    ? sentDraft
    : activeTableSentOrder?.items || [];
  const sentEditDirty = Boolean(
    sentDraft &&
      sentDraftOrderId === activeTableSentOrder?.id &&
      JSON.stringify(sentDraft.map((l) => `${l.lineId}:${l.qty}`).sort()) !==
        JSON.stringify((activeTableSentOrder?.items || []).map((l) => `${l.lineId}:${l.qty}`).sort())
  );
  const adjustSentQty = (lineId: string, delta: number) => {
    const base = sentDraftItems.map((l) => ({ ...l }));
    setSentDraftOrderId(activeTableSentOrder?.id || null);
    setSentDraft(
      base
        .map((l) => (l.lineId === lineId ? { ...l, qty: Math.round((l.qty + delta) * 100) / 100 } : l))
        .filter((l) => l.qty > 0)
    );
  };
  const removeSentLine = (lineId: string) => {
    setSentDraftOrderId(activeTableSentOrder?.id || null);
    setSentDraft(sentDraftItems.filter((l) => l.lineId !== lineId).map((l) => ({ ...l })));
  };

  // Save the edited open bill: same order, status stays, pay is not
  // forced, KOT only for new/increased items (+ CANCEL lines).
  const saveEditedBill = async () => {
    if (!selectedTable || !activeTableSentOrder || busy) return;
    const items = [...sentDraftItems, ...cart];
    if (items.length === 0) {
      showToast('Bill khali nahi ho sakta — kam az kam ek item rakhein.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: `waiter-edit-${activeTableSentOrder.id}-${items.map((c) => `${c.itemId}:${c.qty}:${c.courseNo || 1}:${c.seatNo || 1}:${c.note || ''}`).sort().join('|')}`,
          heldOrderId: activeTableSentOrder.id,
          channel: 'DINE_IN',
          tableId: selectedTable.id,
          guestsCount: persons,
          occupiedSeatNos: occupiedSeats,
          items,
          mode: 'SAVE',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.message || 'Bill save nahi hua.');
        return;
      }
      onContextUpdate(data.context);
      setSentDraft(null);
      setSentDraftOrderId(null);
      setCart([]);
      setOrderViewOpen(false);
      const kotCount = Array.isArray(data.kotItems) ? data.kotItems.length : 0;
      if (kotCount > 0) {
        const kdsModuleActive = ctx.modules.some((m) => m.id === 'M-01' && m.active);
        void hardwareHub.printOrderKots(
          {
            orderNumber: data.order.orderNumber,
            channel: data.order.channel,
            tableName: data.order.tableName || selectedTable.name,
            waiterOrCashier: ctx.user?.name || 'Waiter',
            items: data.kotItems,
            orderNote: data.order.orderNote,
          },
          ctx.branchName,
          ctx.enterpriseProfile?.kitchens,
          kdsModuleActive,
          Boolean(ctx.enterpriseProfile?.printStationEnabled)
        );
      }
      showToast(
        kotCount > 0
          ? `Bill ${data.order.orderNumber} save ho gaya — KOT sirf naye/changed items ka gaya.`
          : `Bill ${data.order.orderNumber} save ho gaya.`
      );
    } catch {
      showToast('Bill save nahi hua — internet check karke dobara Save dabayein.');
    } finally {
      setBusy(false);
    }
  };

  const saveLineNote = (lineId: string, note: string) => {
    setCart((prev) =>
      prev.map((l) => (l.lineId === lineId ? { ...l, note: note.trim() || undefined } : l))
    );
    setEditingNoteLineId(null);
    setNoteDraft('');
  };

  const cartTotalPaisa = useMemo(
    () => cart.reduce((sum, l) => sum + l.unitPricePaisa * l.qty, 0),
    [cart]
  );

  const unsentCount = useMemo(() => cart.reduce((s, c) => s + c.qty, 0), [cart]);
  const sentCount = useMemo(
    () => (activeTableSentOrder?.items || []).reduce((s, c) => s + c.qty, 0),
    [activeTableSentOrder]
  );
  const totalOrderViewCount = unsentCount + sentCount;
  const isWithoutTaxBusiness =
    ctx.enterpriseProfile?.taxMode === 'NONE' || ctx.enterpriseProfile?.taxRegistered === false;

  const sendOrderAndStay = async () => {
    if (!selectedTable) {
      showToast('Select a table first.');
      return;
    }
    if (cart.length === 0) {
      showToast('Tap menu items to add to order.');
      return;
    }
    if (sendingRef.current) return;
    sendingRef.current = true;
    const signature = `${selectedTable.id}|${cart.map((c) => `${c.itemId}:${c.qty}:${c.courseNo || 1}:${c.seatNo || 1}:${c.note || ''}`).sort().join('|')}`;
    if (submissionRef.current?.signature !== signature) {
      // One UUID for both routes: cloud idempotency key AND Edge Hub
      // uuid — the same order can never land twice after sync.
      const uuid =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `waiter-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      submissionRef.current = { signature, key: uuid };
    }
    const orderUuid = submissionRef.current.key;
    setBusy(true);

    // Internet down / cloud unreachable: the order goes over the router
    // LAN to the Cashier PC Edge Hub instead of dying on the phone.
    const sendViaEdgeHub = async (): Promise<boolean> => {
      try {
        const edge = await postEdgeOrder(ctx, {
          uuid: orderUuid,
          tableId: selectedTable.id,
          tableName: selectedTable.name,
          items: cart,
          waiterName: ctx.user?.name || 'Waiter',
          orderType: 'DINE_IN',
        });
        playOrderBell();
        submissionRef.current = null;
        setCart([]);
        setActiveCourse(1);
        setOrderViewOpen(false);
        showToast(
          edge.offNumber
            ? `Sent to the Cashier PC (offline) · ${edge.offNumber}`
            : 'Sent to the Cashier PC (offline)'
        );
        return true;
      } catch (err) {
        // P08: cloud AND hub unreachable — save the order on this phone
        // with the same UUID. It retries automatically and can never
        // duplicate. The pad clears so the waiter can keep working.
        queuePendingWaiterOrder({
          uuid: orderUuid,
          tableId: selectedTable.id,
          tableName: selectedTable.name,
          items: cart,
          waiterName: ctx.user?.name || 'Waiter',
        });
        setPendingPhoneCount(listPendingWaiterOrders().length);
        submissionRef.current = null;
        setCart([]);
        setActiveCourse(1);
        setOrderViewOpen(false);
        showToast(
          'Cashier PC unreachable — order saved on this phone and will send automatically when the Cashier PC or internet is back. Do not re-enter it.'
        );
        void err;
        return true;
      }
    };

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await sendViaEdgeHub();
        return;
      }
      // Hard timeout: internet down but router LAN up leaves a plain
      // fetch hanging — the waiter must reach the Edge Hub fallback.
      const abort = new AbortController();
      const abortTimer = window.setTimeout(() => abort.abort(), 12000);
      let res: Response;
      try {
        res = await fetch('/api/v1/orders', {
          method: 'POST',
          signal: abort.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            idempotencyKey: orderUuid,
            // Add-on items merge into the table's existing open order.
            heldOrderId: activeTableSentOrder?.id || undefined,
            appendItems: Boolean(activeTableSentOrder),
            channel: 'DINE_IN',
            tableId: selectedTable.id,
            guestsCount: persons,
            occupiedSeatNos: occupiedSeats,
            items: cart,
            mode: 'FIRE',
          }),
        });
      } catch {
        await sendViaEdgeHub();
        return;
      } finally {
        window.clearTimeout(abortTimer);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 502) {
          await sendViaEdgeHub();
          return;
        }
        showToast(data.message || 'Could not send order to kitchen.');
        return;
      }
      playOrderBell();
      submissionRef.current = null;
      onContextUpdate(data.context);
      if (data.duplicate || data.idempotentHit) {
        setCart([]);
        showToast('Order already sent — duplicate blocked, KOT not printed again.');
        return;
      }
      // No KDS screen = paper KOT kitchen: auto-print the KOT for this order.
      const kdsModuleActive = ctx.modules.some((m) => m.id === 'M-01' && m.active);
      {
        void hardwareHub.printOrderKots(
          {
            orderNumber: data.order.orderNumber,
            channel: data.order.channel,
            tableName: data.order.tableName || selectedTable.name,
            waiterOrCashier: ctx.user?.name || 'Waiter',
            items: Array.isArray(data.kotItems) && data.kotItems.length > 0 ? data.kotItems : data.order.items,
            orderNote: data.order.orderNote,
          },
          ctx.branchName,
          ctx.enterpriseProfile?.kitchens,
          kdsModuleActive,
          Boolean(ctx.enterpriseProfile?.printStationEnabled)
        );
      }
      const heldCourses = Array.from(new Set(cart.filter((c) => (c.courseNo || 1) > 1).map((c) => c.courseNo)));
      setCart([]);
      setActiveCourse(1);
      setOrderViewOpen(false);
      showToast(
        heldCourses.length > 0
          ? `Sent to ${selectedTable.name}! Course 1 fired · Course ${heldCourses.join(', ')} held${kdsOff ? '' : ' on KDS'}.`
          : `Fired ${data.order.orderNumber} to kitchen for ${selectedTable.name}.`
      );
    } finally {
      sendingRef.current = false;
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
        showToast(`Fired Course ${courseNo} (${data.firedCount} ticket(s) sent to kitchen).`);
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

  const markOrderDelivered = async (orderId: string, tableId?: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/waiter/mark-served', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, tableId }),
      });
      if (res.ok) {
        onContextUpdate((await res.json()) as SystemContextPayload);
        playClickTone();
        showToast('Check marked delivered ✓');
      }
    } finally {
      setBusy(false);
    }
  };

  const statusAccentBar = (status: FloorTable['status']) => {
    switch (status) {
      case 'FOOD_READY':
        return 'bg-amber-500';
      case 'OCCUPIED':
        return 'bg-emerald-500';
      case 'BILLED':
        return 'bg-sky-500';
      default:
        return 'bg-slate-300';
    }
  };

  const statusPill = (status: FloorTable['status']) => {
    switch (status) {
      case 'FOOD_READY':
        return 'bg-amber-100 text-amber-900 ring-1 ring-amber-300';
      case 'OCCUPIED':
        return 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300';
      case 'BILLED':
        return 'bg-sky-100 text-sky-900 ring-1 ring-sky-300';
      default:
        return 'bg-slate-100 text-slate-600';
    }
  };

  const stationDot = (station: string) => {
    const s = station.toLowerCase();
    if (s.includes('grill') || s.includes('bbq')) return 'bg-orange-500';
    if (s.includes('karahi') || s.includes('wok')) return 'bg-rose-500';
    if (s.includes('tandoor')) return 'bg-amber-500';
    if (s.includes('bar') || s.includes('drink')) return 'bg-sky-500';
    return 'bg-emerald-500';
  };

  return (
    <div className="flex h-full w-full flex-col bg-[#F1F5F9] text-slate-900">
      {/* Toast Go 2 / Oracle MICROS Simphony Precision Command Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 bg-slate-950 px-4 py-2.5 text-white shadow-md">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-md ring-1 ring-emerald-400/30 shrink-0">
            <Utensils className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-sm font-extrabold tracking-tight text-white sm:text-base truncate">
                Zill Bill Waiter Pro
              </h1>
              <span className="hidden sm:inline-block rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                {ctx.branchName}
              </span>
              {!kdsOff && readyTickets.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTab('READY')}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-300 ring-1 ring-amber-400/50 animate-pulse cursor-pointer"
                >
                  <Bell className="h-3 w-3" /> {readyTickets.length} Ready at Expo
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {ctx.user?.name ? `${ctx.user.name} · ` : ''}
              {selectedTable ? (
                <span className="text-emerald-300 font-semibold">
                  {selectedTable.name} ({selectedTable.zone})
                </span>
              ) : (
                'Tap a table to start service'
              )}
            </p>
          </div>
        </div>

        {/* Right Controls: Dedicated Order View Button + Voice Toggle + Desktop Tabs */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void handleConnectRestaurantNetwork()}
            disabled={edgeConnectState === 'connecting'}
            className={`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-extrabold transition cursor-pointer shadow-sm disabled:opacity-60 ${
              edgeConnectState === 'connected'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                : edgeConnectState === 'error'
                  ? 'bg-red-500/15 text-red-300 border border-red-500/40'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700'
            }`}
            title="Connect to the Cashier PC on the restaurant LAN — Chrome will ask for Local Network permission"
          >
            {edgeConnectState === 'connecting'
              ? 'Connecting…'
              : edgeConnectState === 'connected'
                ? 'Restaurant Network: Connected'
                : 'Connect to Restaurant Network'}
          </button>
          {pendingPhoneCount > 0 && (
            <span className="flex min-h-[38px] items-center rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-extrabold text-amber-300">
              {pendingPhoneCount} order{pendingPhoneCount === 1 ? '' : 's'} queued on this phone
            </span>
          )}
          <button
            type="button"
            onClick={() => setOrderViewOpen(true)}
            className={`flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-extrabold transition cursor-pointer shadow-sm ${
              totalOrderViewCount > 0
                ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400 ring-2 ring-emerald-300/40'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>Order View</span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[10px] font-mono tabular-nums ${
                totalOrderViewCount > 0 ? 'bg-slate-950 text-emerald-300' : 'bg-slate-700 text-slate-300'
              }`}
            >
              {totalOrderViewCount}
            </span>
          </button>

          {!kdsOff && (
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
            className={`flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
              voiceAlertsEnabled
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                : 'border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700'
            }`}
            title="Toggle Waiter Expo Ready Voice & Chime Alerts"
          >
            {voiceAlertsEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">{voiceAlertsEnabled ? 'Ready Voice: ON' : 'Voice: OFF'}</span>
          </button>
          )}

          {/* Desktop quick tab switcher */}
          <div className="hidden items-center gap-1 rounded-xl bg-slate-900 p-1 border border-slate-800 lg:flex">
            {(
              [
                { id: 'TABLES', label: 'Floor', count: ctx.tables.filter((t) => t.status !== 'FREE').length },
                { id: 'ORDER', label: 'Order Pad', count: unsentCount },
                ...(kdsOff ? [] : [{ id: 'READY' as const, label: 'Expo Ready', count: readyTickets.length + heldCourseTickets.length }]),
                { id: 'BILLS', label: 'Checks', count: activeTablesWithBills.length },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  tab === t.id ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <span>{t.label}</span>
                {t.count > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-mono tabular-nums ${
                      tab === t.id ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-emerald-300'
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Live Toast */}
      {toast && (
        <div className="bg-emerald-600 px-4 py-2 text-center text-xs font-bold text-white shadow-sm">
          {toast}
        </div>
      )}

      {/* Main Content Scroll Area */}
      <div className="flex-1 overflow-y-auto p-3 pb-36 sm:p-5 sm:pb-24 lg:pb-6">
        {/* TAB 1: LIGHTSPEED / CLOVER FLOOR & TABLES */}
        {tab === 'TABLES' && (
          <div className="mx-auto max-w-6xl space-y-4">
            {/* Live Floor KPI Strip */}
            <div className="grid grid-cols-4 gap-2 sm:gap-3">
              <div className="rounded-2xl bg-white border border-slate-200 px-3 py-2.5 flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500">Free</span>
                <span className="text-base font-black text-slate-800 font-mono">{tableStats.free}</span>
              </div>
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 flex items-center justify-between">
                <span className="text-[11px] font-bold text-emerald-800">Occupied</span>
                <span className="text-base font-black text-emerald-900 font-mono">{tableStats.occupied}</span>
              </div>
              <div className="rounded-2xl bg-amber-50 border border-amber-200 px-3 py-2.5 flex items-center justify-between">
                <span className="text-[11px] font-bold text-amber-800">Food Ready</span>
                <span className="text-base font-black text-amber-900 font-mono">{tableStats.ready}</span>
              </div>
              <div className="rounded-2xl bg-sky-50 border border-sky-200 px-3 py-2.5 flex items-center justify-between">
                <span className="text-[11px] font-bold text-sky-800">Billed</span>
                <span className="text-base font-black text-sky-900 font-mono">{tableStats.billed}</span>
              </div>
            </div>

            {/* Zone Filter Pills */}
            <div className="flex flex-wrap items-center gap-2">
              {zones.map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setSelectedZone(z)}
                  className={`min-h-[38px] rounded-xl px-4 text-xs font-bold transition cursor-pointer ${
                    selectedZone === z
                      ? 'bg-slate-950 text-white shadow-sm'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {z}
                </button>
              ))}
            </div>

            {/* Table Cards */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredTables.map((tbl) => {
                const tableOrder = tbl.activeOrderId
                  ? ctx.orders.find((o) => o.id === tbl.activeOrderId)
                  : ctx.orders.find((o) => o.tableId === tbl.id && (o.status === 'FIRED' || o.status === 'HELD'));
                const tableHeld = heldCourseTickets.filter((t) => t.tableName === tbl.name);
                const isSelected = selectedTable?.id === tbl.id;

                return (
                  <div
                    key={tbl.id}
                    className={`relative flex overflow-hidden rounded-2xl bg-white border transition shadow-xs hover:shadow-md ${
                      isSelected ? 'border-emerald-500 ring-2 ring-emerald-500/20' : 'border-slate-200'
                    }`}
                  >
                    <div className={`w-2 shrink-0 ${statusAccentBar(tbl.status)}`} />
                    <div className="flex-1 p-4 flex flex-col justify-between gap-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-display text-lg font-extrabold text-slate-950">{tbl.name}</span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${statusPill(tbl.status)}`}>
                              {tbl.status.replace('_', ' ')}
                            </span>
                          </div>
                          <p className="text-[11px] font-medium text-slate-500 mt-0.5 flex items-center gap-2">
                            <span>{tbl.zone}</span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-0.5">
                              <Users className="w-3 h-3" /> {tbl.seats}
                            </span>
                            {tbl.assignedWaiterName && (
                              <>
                                <span>·</span>
                                <span className="text-slate-700 font-semibold">{tbl.assignedWaiterName}</span>
                              </>
                            )}
                          </p>
                        </div>
                        {tableOrder && (
                          <div className="text-right">
                            <p className="font-mono text-sm font-black text-slate-950 tabular-nums">
                              {formatMoney(tableOrder.totalPaisa)}
                            </p>
                            <p className="text-[10px] font-semibold text-slate-500">
                              {tableOrder.items.reduce((s, i) => s + i.qty, 0)} items
                            </p>
                          </div>
                        )}
                      </div>

                      {tableHeld.length > 0 && (
                        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-1.5 text-[11px] font-bold text-amber-900 flex items-center justify-between">
                          <span>Held on KDS: Course {tableHeld[0].courseNo || 2}</span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void fireCourseForTable(tbl.id, (tableHeld[0].courseNo as 2 | 3) || 2)}
                            className="px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-extrabold cursor-pointer"
                          >
                            Fire C{tableHeld[0].courseNo || 2}
                          </button>
                        </div>
                      )}

                      {tbl.qrApprovalPending && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTableAction(tbl.id, 'APPROVE_QR')}
                          className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer"
                        >
                          Approve Guest QR Order Session
                        </button>
                      )}

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTableId(tbl.id);
                            setTab('ORDER');
                          }}
                          className="min-h-[40px] rounded-xl bg-slate-950 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Take Order</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTableId(tbl.id);
                            setOrderViewOpen(true);
                          }}
                          className="min-h-[40px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Order View</span>
                        </button>

                        {tbl.status !== 'FREE' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleTableAction(tbl.id, 'MARK_BILLED')}
                            className="min-h-[36px] rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            <span>Request Bill</span>
                          </button>
                        )}

                        {tbl.status === 'BILLED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleTableAction(tbl.id, 'CLEAR_FREE')}
                            className="min-h-[36px] rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Clear Table</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: TOAST GO 2 / ORACLE SIMPHONY PRO ORDER PAD */}
        {tab === 'ORDER' && (
          <div className="mx-auto max-w-7xl grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Menu & Controls Column */}
            <div className="lg:col-span-8 space-y-3.5">
              {/* Active Table + Course + Seat Control Bar */}
              <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <select
                      value={selectedTable?.id || ''}
                      onChange={(e) => { setSelectedTableId(e.target.value); const t = ctx.tables.find((x) => x.id === e.target.value); const g = Math.min(t?.guestsCount || 2, t?.seats || 2); setPersons(g); setOccupiedSeats(t?.occupiedSeatNos?.length ? t.occupiedSeatNos : Array.from({length:g},(_,i)=>i+1)); setActiveSeat(1); }}
                      className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-extrabold text-slate-900"
                    >
                      {ctx.tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.zone}) · {t.status}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setOrderViewOpen(true)}
                      className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View Full Order ({totalOrderViewCount})
                    </button>
                  </div>

                  {/* Persons + occupied seats */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold uppercase text-slate-400">Persons:</span>
                    <button type="button" onClick={() => { const n=Math.max(1,persons-1); setPersons(n); setOccupiedSeats(Array.from({length:n},(_,i)=>i+1)); }} className="w-7 h-7 rounded-lg bg-slate-100 font-extrabold cursor-pointer">-</button>
                    <span className="font-mono font-black text-sm w-6 text-center">{persons}</span>
                    <button type="button" onClick={() => { const cap=selectedTable?.seats||persons; const n=Math.min(cap,persons+1); setPersons(n); setOccupiedSeats(Array.from({length:n},(_,i)=>i+1)); }} className="w-7 h-7 rounded-lg bg-slate-100 font-extrabold cursor-pointer">+</button>
                    <span className="text-[10px] font-bold uppercase text-slate-400 ml-2">Seats ({occupiedSeats.length}/{selectedTable?.seats || 0} occupied):</span>
                    {Array.from({length: selectedTable?.seats || 6},(_,i)=>i+1).map((seat) => {
                      const occupied = occupiedSeats.includes(seat);
                      return (
                        <button key={seat} type="button" title={occupied ? 'Occupied - tap to set active / tap again to free' : 'Free seat'}
                          onClick={() => {
                            if (!occupied) { const next=[...occupiedSeats,seat].sort((a,b)=>a-b); setOccupiedSeats(next); setPersons(next.length); setActiveSeat(seat); }
                            else if (activeSeat === seat && occupiedSeats.length > 1) { const next=occupiedSeats.filter((x)=>x!==seat); setOccupiedSeats(next); setPersons(next.length); setActiveSeat(next[0]); }
                            else setActiveSeat(seat);
                          }}
                          className={`w-7 h-7 rounded-lg text-[11px] font-extrabold cursor-pointer ${activeSeat===seat ? 'bg-slate-950 text-white' : occupied ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}>S{seat}</button>
                      );
                    })}
                    {cartTotalPaisa > 0 && persons > 0 && <span className="text-[11px] font-bold text-slate-600">Per head: {formatMoney(Math.round(cartTotalPaisa/persons))}</span>}
                  </div>
                </div>

                {/* Course Bar */}
                <div className="grid grid-cols-3 gap-2">
                  {([1, 2, 3] as const).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setActiveCourse(c)}
                      className={`py-2 px-2.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                        activeCourse === c
                          ? c === 1
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-amber-500 text-slate-950 border-amber-500 shadow-xs'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {c === 1 ? 'C1 · Fire Now' : c === 2 ? 'C2 · Hold Mains' : 'C3 · Hold Dessert'}
                    </button>
                  ))}
                </div>

                {/* Search + Category Pills */}
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search dish in English or Urdu..."
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 py-2.5 text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCat(cat)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                        selectedCat === cat
                          ? 'bg-slate-950 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tactile Toast / Clover Menu Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {filteredCatalog.map((item) => {
                  const unitPrice = item.branchPrices?.[ctx.branchName] ?? item.pricePaisa;
                  const inCartQty = cartQtyByItemId.get(item.id) || 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={item.soldOut86}
                      onClick={() => addItemToPad(item)}
                      className={`relative text-left rounded-2xl border p-3.5 transition flex flex-col justify-between min-h-[108px] cursor-pointer active:scale-[0.98] ${
                        item.soldOut86
                          ? 'bg-slate-100 border-slate-200 opacity-60 cursor-not-allowed'
                          : inCartQty > 0
                            ? 'bg-emerald-50/70 border-emerald-500 ring-2 ring-emerald-500/20 shadow-sm'
                            : 'bg-white border-slate-200 hover:border-slate-400 shadow-xs'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${stationDot(item.station)}`} />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug line-clamp-2">
                            {item.name}
                          </p>
                          {item.urduName && (
                            <p className="text-[11px] text-slate-500 mt-0.5 truncate">{item.urduName}</p>
                          )}
                        </div>
                        {inCartQty > 0 && (
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white font-mono text-xs font-black shadow-xs">
                            {inCartQty}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-2.5 mt-1 border-t border-slate-100">
                        <span className="font-mono text-xs sm:text-sm font-black text-slate-950 tabular-nums">
                          {formatMoney(unitPrice)}
                        </span>
                        {item.soldOut86 ? (
                          <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-black uppercase">
                            86 SOLD OUT
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold text-slate-400 inline-flex items-center gap-0.5">
                            <Clock className="w-3 h-3" /> {item.prepMinutes}m
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Live Order Ticket Panel (Desktop / Tablet Landscape) */}
            <div className="lg:col-span-4 rounded-2xl bg-white border border-slate-200 shadow-sm flex flex-col overflow-hidden lg:sticky lg:top-0 lg:max-h-[calc(100vh-140px)]">
              <div className="bg-slate-950 text-white px-4 py-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-extrabold">{selectedTable?.name || 'No Table'} · Active Pad</p>
                  <p className="text-[11px] text-slate-400">
                    {unsentCount} new · {sentCount} already in kitchen
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setOrderViewOpen(true)}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3 h-3" /> Order View
                  </button>
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCart([])}
                      className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-200 text-[11px] font-bold cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {cart.length === 0 ? (
                  <div className="py-10 text-center space-y-1.5">
                    <ShoppingBag className="w-7 h-7 text-slate-300 mx-auto" />
                    <p className="text-xs font-bold text-slate-600">No new items added yet</p>
                    <p className="text-[11px] text-slate-400">
                      {sentCount > 0
                        ? `${sentCount} item(s) already sent to kitchen — tap Order View to inspect.`
                        : 'Tap dishes on the left to build this table check.'}
                    </p>
                  </div>
                ) : (
                  ([1, 2, 3] as const).map((courseNum) => {
                    const group = cart.filter((l) => (l.courseNo || 1) === courseNum);
                    if (group.length === 0) return null;
                    return (
                      <div key={courseNum} className="rounded-xl border border-slate-200 overflow-hidden">
                        <div className="bg-slate-50 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-600 border-b border-slate-200">
                          Course {courseNum} · {courseNum === 1 ? 'Fire Immediately' : 'Hold on KDS'}
                        </div>
                        <div className="divide-y divide-slate-100">
                          {group.map((line) => (
                            <div key={line.lineId} className="p-2.5 space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-slate-900 truncate">
                                    {line.name}{' '}
                                    {line.seatNo && (
                                      <span className="ml-1 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[9px]">
                                        S{line.seatNo}
                                      </span>
                                    )}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-500">
                                    {formatMoney(line.unitPricePaisa * line.qty)}
                                  </p>
                                  {line.note && (
                                    <p className="text-[10px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded mt-1 inline-block">
                                      {line.note}
                                    </p>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingNoteLineId(editingNoteLineId === line.lineId ? null : line.lineId);
                                      setNoteDraft(line.note || '');
                                    }}
                                    className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-600 flex items-center justify-center cursor-pointer"
                                    title="Add Kitchen Note"
                                  >
                                    <MessageSquarePlus className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => adjustQty(line.lineId, line.qty > 1 ? -1 : -0.5)}
                                    className="w-7 h-7 rounded-lg border border-slate-200 flex items-center justify-center cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <input key={line.qty} type="number" inputMode="decimal" step="0.5" min="0" defaultValue={line.qty} title="Quantity — type 0.5 for half" aria-label="Quantity" onBlur={(e) => { const v = Math.round((parseFloat(e.target.value) || 0) * 100) / 100; setCart((prev) => prev.map((l) => (l.lineId === line.lineId ? { ...l, qty: v } : l)).filter((l) => l.qty > 0)); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} className="w-14 h-7 text-center font-mono text-xs font-black border border-slate-200 rounded-lg bg-white" />
                                  <button type="button" title="Half portion (0.5)" onClick={() => setCart((prev) => prev.map((l) => (l.lineId === line.lineId ? { ...l, qty: 0.5 } : l)))} className="h-7 px-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 text-[10px] font-black cursor-pointer">½</button>
                                  <button
                                    type="button"
                                    onClick={() => adjustQty(line.lineId, 1)}
                                    className="w-7 h-7 rounded-lg border border-slate-200 flex items-center justify-center cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>

                              {editingNoteLineId === line.lineId && (
                                <div className="bg-slate-50 p-2 rounded-lg border border-slate-200 space-y-1.5">
                                  <div className="flex flex-wrap gap-1">
                                    {QUICK_NOTES.map((qn) => (
                                      <button
                                        key={qn}
                                        type="button"
                                        onClick={() => saveLineNote(line.lineId, qn)}
                                        className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-semibold text-slate-700 hover:bg-emerald-50 cursor-pointer"
                                      >
                                        {qn}
                                      </button>
                                    ))}
                                  </div>
                                  <div className="flex gap-1">
                                    <input
                                      value={noteDraft}
                                      onChange={(e) => setNoteDraft(e.target.value)}
                                      placeholder="Custom kitchen note..."
                                      className="flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => saveLineNote(line.lineId, noteDraft)}
                                      className="px-2.5 py-1 rounded-md bg-slate-900 text-white text-[10px] font-bold cursor-pointer"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="p-3.5 border-t border-slate-200 bg-slate-50 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-600">New Items Subtotal</span>
                  <span className="font-mono text-sm font-black text-slate-950">
                    {formatMoney(cartTotalPaisa)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={busy || cart.length === 0}
                  onClick={() => void sendOrderAndStay()}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>Fire Order to Kitchen ({unsentCount})</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: EXPO READY & HELD COURSES */}
        {tab === 'READY' && !kdsOff && (
          <div className="mx-auto max-w-5xl space-y-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <Bell className="w-4 h-4 text-amber-600" />
                  Ready at Kitchen Expo ({readyTickets.length})
                </h2>
              </div>
              {readyTickets.length === 0 ? (
                <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center">
                  <ChefHat className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-bold text-slate-700">No orders waiting at Expo</p>
                  <p className="text-xs text-slate-500">When the kitchen bumps an order, your device will chime and announce it here.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {readyTickets.map((t) => (
                    <div key={t.id} className="rounded-2xl bg-white border-2 border-amber-400 p-4 shadow-sm space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-xs font-black px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                            {t.tableName || t.channel}
                          </span>
                          <h3 className="text-base font-extrabold text-slate-950 mt-1">{t.orderNumber}</h3>
                        </div>
                        <span className="text-xs font-bold text-slate-500">{t.items[0]?.station || 'Kitchen'}</span>
                      </div>
                      <ul className="text-xs text-slate-700 space-y-1 border-y border-slate-100 py-2">
                        {t.items.map((it) => (
                          <li key={it.lineId} className="font-semibold">
                            {it.qty}× {it.name}
                          </li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void markTicketServed(t.id)}
                        className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Pick Up &amp; Mark Served
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {heldCourseTickets.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <Flame className="w-4 h-4 text-orange-500" />
                  Held Courses Waiting to Fire ({heldCourseTickets.length})
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {heldCourseTickets.map((t) => {
                    const tbl = ctx.tables.find((x) => x.name === t.tableName);
                    return (
                      <div key={t.id} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-sm text-slate-900">
                            {t.tableName} · Course {t.courseNo || 2}
                          </span>
                          <span className="text-xs font-mono text-slate-500">{t.orderNumber}</span>
                        </div>
                        {tbl && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void fireCourseForTable(tbl.id, (t.courseNo as 2 | 3) || 2)}
                            className="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold cursor-pointer"
                          >
                            Fire Course {t.courseNo || 2} Now
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: ACTIVE CHECKS & BILLS */}
        {tab === 'BILLS' && (
          <div className="mx-auto max-w-5xl space-y-3">
            <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-600" />
              Active Table Checks ({activeTablesWithBills.length})
            </h2>
            {activeTablesWithBills.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-xs text-slate-500">
                No active occupied tables right now.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {activeTablesWithBills.map((tbl) => {
                  const ord = tbl.activeOrderId
                    ? ctx.orders.find((o) => o.id === tbl.activeOrderId)
                    : ctx.orders.find((o) => o.tableId === tbl.id && (o.status === 'FIRED' || o.status === 'HELD'));
                  return (
                    <div key={tbl.id} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3 shadow-xs">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-display text-base font-extrabold text-slate-950">{tbl.name}</p>
                          <p className="text-[11px] text-slate-500">{tbl.zone} · {tbl.status}</p>
                        </div>
                        <p className="font-mono text-base font-black text-slate-950">
                          {ord ? formatMoney(ord.totalPaisa) : formatMoney(0)}
                        </p>
                      </div>
                      {kdsOff && ord && (
                        <div className="space-y-1.5 border-y border-slate-100 py-2">
                          {ord.items.map((it) => (
                            <p key={it.lineId} className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                              <span className={ord.deliveredAt ? 'text-emerald-600' : 'text-slate-300'}>✓</span>
                              {it.qty}× {it.name}
                            </p>
                          ))}
                          {ord.deliveredAt ? (
                            <p className="text-xs font-extrabold text-emerald-700">
                              Delivered ✓{ord.deliveredBy ? ` by ${ord.deliveredBy}` : ''} · {new Date(ord.deliveredAt).toLocaleTimeString()}
                            </p>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void markOrderDelivered(ord.id, tbl.id)}
                              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 className="w-4 h-4" /> Mark Delivered
                            </button>
                          )}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTableId(tbl.id);
                            setOrderViewOpen(true);
                          }}
                          className="flex-1 py-2 px-3 rounded-xl border border-slate-300 bg-white text-xs font-extrabold text-slate-800 inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-emerald-600" /> Order View
                        </button>
                        {ord && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTableId(tbl.id);
                              setSentDraft(null);
                              setSentDraftOrderId(null);
                              setOrderViewOpen(true);
                            }}
                            className="flex-1 py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            Edit Bill
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTableAction(tbl.id, 'MARK_BILLED')}
                          className="flex-1 py-2 px-3 rounded-xl bg-slate-950 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Receipt className="w-3.5 h-3.5" /> Request Bill
                        </button>
                        {canOpenTill && onHandoffToTill && (
                          <button
                            type="button"
                            onClick={() => onHandoffToTill(tbl.id, false)}
                            className="w-full py-2 px-3 rounded-xl bg-emerald-600 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <CreditCard className="w-3.5 h-3.5" /> Settle / Split Check at Till
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Toast Go 2 Signature Sticky Mobile/Tablet Bottom Action Dock */}
      {(tab === 'ORDER' || totalOrderViewCount > 0) && (
        <div className="fixed bottom-16 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md px-3 py-2.5 shadow-lg lg:hidden">
          <div className="mx-auto max-w-3xl flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setOrderViewOpen(true)}
              className="flex-1 py-2.5 px-3 rounded-xl bg-slate-100 border border-slate-300 text-left flex items-center justify-between cursor-pointer"
            >
              <div>
                <p className="text-[10px] font-extrabold uppercase text-slate-500">
                  {selectedTable?.name || 'Table'} · Order View
                </p>
                <p className="text-xs font-black text-slate-950">
                  {unsentCount} new + {sentCount} sent · {formatMoney(cartTotalPaisa + (activeTableSentOrder?.totalPaisa || 0))}
                </p>
              </div>
              <Eye className="w-4 h-4 text-emerald-600 shrink-0" />
            </button>
            <button
              type="button"
              disabled={busy || cart.length === 0}
              onClick={() => void sendOrderAndStay()}
              className="py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Fire ({unsentCount})
            </button>
          </div>
        </div>
      )}

      {/* Mobile Bottom Thumb Navigation */}
      <nav className={`fixed bottom-0 left-0 right-0 z-30 grid ${kdsOff ? 'grid-cols-3' : 'grid-cols-4'} border-t border-slate-800 bg-slate-950 text-slate-400 lg:hidden`}>
        {(
          [
            { id: 'TABLES', label: 'Floor', icon: Utensils, badge: 0 },
            { id: 'ORDER', label: 'Order Pad', icon: ShoppingBag, badge: unsentCount },
            ...(kdsOff ? [] : [{ id: 'READY' as const, label: 'Expo', icon: Bell, badge: readyTickets.length }]),
            { id: 'BILLS', label: 'Checks', icon: Receipt, badge: activeTablesWithBills.length },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`relative flex flex-col items-center justify-center py-2.5 text-[10px] font-bold transition cursor-pointer ${
                active ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" />
              <span>{item.label}</span>
              {item.badge > 0 && (
                <span className="absolute top-1.5 right-4 rounded-full bg-emerald-500 text-slate-950 px-1.5 text-[9px] font-black font-mono">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Full International Order View Modal (Sent vs Unsent Breakdown) */}
      <OrderViewModal
        open={orderViewOpen}
        onClose={() => setOrderViewOpen(false)}
        title={`${selectedTable?.name || 'Table'} · Full Order View`}
        subtitle={`${selectedTable?.zone || 'Dine-In'} · Server: ${ctx.user?.name || 'Waiter'}`}
        currency={ctx.currency}
        unsentItems={cart}
        sentOrder={activeTableSentOrder ? { ...activeTableSentOrder, items: sentDraftItems } : null}
        guestsCount={persons}
        isWithoutTax={isWithoutTaxBusiness}
        estimatedTaxPaisa={0}
        busy={busy}
        onAdjustQty={adjustQty}
        onRemoveLine={removeLine}
        onAdjustSentQty={activeTableSentOrder ? adjustSentQty : undefined}
        onRemoveSentLine={activeTableSentOrder ? removeSentLine : undefined}
        onSaveSentEdits={activeTableSentOrder ? () => void saveEditedBill() : undefined}
        sentEditDirty={sentEditDirty || cart.length > 0}
        onFireToKitchen={cart.length > 0 ? () => void sendOrderAndStay() : undefined}
        onProceedToPay={
          selectedTable && (cart.length > 0 || activeTableSentOrder)
            ? () => {
                setOrderViewOpen(false);
                if (canOpenTill && onHandoffToTill) {
                  onHandoffToTill(selectedTable.id, false);
                } else {
                  void handleTableAction(selectedTable.id, 'MARK_BILLED');
                }
              }
            : undefined
        }
        payButtonLabel={canOpenTill && onHandoffToTill ? 'Send to Till / Pay' : 'Request Bill'}
      />
    </div>
  );
};
