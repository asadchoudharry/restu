import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Bell,
  Bluetooth,
  CheckCircle2,
  ChefHat,
  Layers,
  RotateCcw,
  Scale,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
  BookOpen,
  AlertTriangle,
  Printer,
  Maximize2,
  Minimize2,
  Mic,
  Radio,
  Send,
} from 'lucide-react';
import type { KdsTicket, MenuItem, SystemContextPayload } from '../types/rektrs.ts';
import { getVoicePackPreference, playKdsBumpBeep, playKdsChime, playKdsRecallBeep, setVoicePackPreference, speakAnnouncement, speakLocalizedAnnouncement, VOICE_PACKS, type VoicePackId } from '../utils/sound.ts';
import { hardwareHub, resolveKitchens, useHardwareHub } from '../lib/hardware-hub.ts';
import {
  formatKeyCodeLabel,
  KdsBluetoothPedalModal,
  loadPedalConfig,
  savePedalConfig,
  type KdsPedalConfig,
  type WebHidDeviceLike,
  type WebHidInputReportEvent,
} from './KdsBluetoothPedalModal.tsx';

interface KdsWorkspaceProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

const STATIONS = ['All', 'Grill', 'Karahi', 'Tandoor', 'Fryer', 'Drinks'] as const;

export const KdsWorkspace: React.FC<KdsWorkspaceProps> = ({ ctx, onRefresh }) => {
  const [station, setStation] = useState<(typeof STATIONS)[number]>('All');
  // Two-kitchen routing: each KDS screen can lock to one kitchen's tickets.
  const kdsKitchens = resolveKitchens(ctx.enterpriseProfile?.kitchens).filter(
    (k) => k.enabled && k.output !== 'KOT'
  );
  const [kitchenId, setKitchenId] = useState<string>(() => {
    try {
      return localStorage.getItem('rektrs_kds_kitchen_id') || 'ALL';
    } catch {
      return 'ALL';
    }
  });
  const activeKitchen = kdsKitchens.find((k) => k.id === kitchenId) || null;
  const selectKitchen = (id: string) => {
    setKitchenId(id);
    try {
      localStorage.setItem('rektrs_kds_kitchen_id', id);
    } catch {
      // ignore
    }
  };
  const [batchMode, setBatchMode] = useState(false);
  const [tickNow, setTickNow] = useState(0);
  const [pingNotice, setPingNotice] = useState<string | null>(null);
  const [undoTicket, setUndoTicket] = useState<{ id: string; orderNumber: string } | null>(null);
  const [bagModalTicket, setBagModalTicket] = useState<KdsTicket | null>(null);
  const [bagChecks, setBagChecks] = useState({ drinks: false, dips: false, cutlery: false });
  const [hygieneModalOpen, setHygieneModalOpen] = useState(false);
  const [hygieneChecks, setHygieneChecks] = useState({
    fryer: true,
    chiller: true,
    gas: true,
    hood: true,
  });
  const [chefPin, setChefPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [platingItem, setPlatingItem] = useState<MenuItem | null>(null);
  const [bagStickerTicket, setBagStickerTicket] = useState<KdsTicket | null>(null);
  const [kotModalTicket, setKotModalTicket] = useState<KdsTicket | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voicePack, setVoicePack] = useState<VoicePackId>(() => getVoicePackPreference());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [voiceHeard, setVoiceHeard] = useState<string | null>(null);
  const [intercomTarget, setIntercomTarget] = useState<string>('Tandoor');
  const [intercomDraft, setIntercomDraft] = useState<string>('');
  const [intercomBusy, setIntercomBusy] = useState(false);
  const [bumpingIds, setBumpingIds] = useState<Record<string, boolean>>({});
  const [recalledId, setRecalledId] = useState<string | null>(null);
  const [boardBumpFlash, setBoardBumpFlash] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('rektrs_kds_voice_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('rektrs_kds_sound_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [pedalModalOpen, setPedalModalOpen] = useState(false);
  const [pedalConfig, setPedalConfig] = useState<KdsPedalConfig>(() => loadPedalConfig());
  const [liveHidDevice, setLiveHidDevice] = useState<WebHidDeviceLike | null>(null);
  const lastPedalTriggerRef = useRef<number>(0);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    try {
      localStorage.setItem('rektrs_kds_sound_v1', String(soundEnabled));
    } catch {
      // ignore storage errors
    }
  }, [soundEnabled]);

  useEffect(() => {
    savePedalConfig(pedalConfig);
  }, [pedalConfig]);

  const scaleActive = ctx.modules.some((m) => m.id === 'E-06' && m.active);
  const darkKitchenActive = ctx.modules.some((m) => m.id === 'E-04' && m.active);
  const hwHub = useHardwareHub();
  const liveScaleGrams =
    hwHub.scaleTransport === 'SERIAL' && hwHub.scaleConnected
      ? Math.max(0, Math.round(hwHub.scaleRawGrams - hwHub.scaleTareOffsetGrams))
      : ctx.enterprise.scaleLiveGrams;

  const seenPingIdsRef = useRef<Set<string>>(new Set((ctx.intercomPings || []).map((p) => p.id)));
  const seenTicketIdsRef = useRef<Set<string>>(new Set(ctx.kdsTickets.map((t) => t.id)));

  useEffect(() => {
    const pings = (ctx.intercomPings || []).filter((p) => !p.acknowledged);
    let hasNewPing = false;
    let latestMsg = '';
    for (const p of pings) {
      if (!seenPingIdsRef.current.has(p.id)) {
        seenPingIdsRef.current.add(p.id);
        hasNewPing = true;
        latestMsg = `${p.fromStation} → ${p.toStation}: ${p.message}`;
      }
    }
    if (hasNewPing) {
      if (soundEnabled) playKdsChime('rush');
      setPingNotice(latestMsg);
      setTimeout(() => setPingNotice(null), 4000);
    }

    const newActiveTickets: KdsTicket[] = [];
    for (const t of ctx.kdsTickets) {
      if (!seenTicketIdsRef.current.has(t.id)) {
        seenTicketIdsRef.current.add(t.id);
        if (t.status !== 'BUMPED') newActiveTickets.push(t);
      }
    }
    if (newActiveTickets.length > 0) {
      if (soundEnabled) playKdsChime('new');
      if (voiceEnabled) {
        const latest = newActiveTickets[0];
        const totalItems = latest.items.reduce((sum, item) => sum + item.qty, 0);
        const dest = latest.tableName ? `Table ${latest.tableName}` : latest.channel.replace('_', ' ');
        const prefix = latest.priority === 'RUSH' ? 'Rush order' : 'New order';
        if (voicePack === 'ENGLISH_NATURAL') {
          speakAnnouncement(`${prefix} ${latest.orderNumber} for ${dest}, ${totalItems} item${totalItems === 1 ? '' : 's'}`, { pack: voicePack });
        } else {
          speakLocalizedAnnouncement(latest.priority === 'RUSH' ? 'RUSH_ORDER' : 'NEW_ORDER', { orderNumber: latest.orderNumber, destination: dest, itemCount: totalItems, pack: voicePack });
        }
      }
    }
  }, [ctx.intercomPings, ctx.kdsTickets, soundEnabled, voiceEnabled]);

  useEffect(() => {
    const id = setInterval(() => setTickNow((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const activeTickets = useMemo(() => {
    return ctx.kdsTickets.filter((t) => {
      if (t.status === 'BUMPED') return false;
      if (activeKitchen) {
        // Server-split tickets carry the kitchen name; legacy tickets fall
        // back to station matching so nothing disappears.
        const belongs =
          t.stationFilter === activeKitchen.name ||
          (t.stationFilter === 'All' &&
            t.items.some((i) => activeKitchen.stations.includes(i.station)));
        if (!belongs) return false;
      }
      if (station === 'All') return true;
      return t.items.some((i) => i.station === station);
    });
  }, [ctx.kdsTickets, station, activeKitchen]);

  // All-Day Production Counter
  const allDayCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const t of activeTickets) {
      for (const item of t.items) {
        if (station !== 'All' && item.station !== station) continue;
        if (activeKitchen && !activeKitchen.stations.includes(item.station)) continue;
        map[item.name] = (map[item.name] || 0) + item.qty;
      }
    }
    return Object.entries(map);
  }, [activeTickets, station]);

  const formatTimer = (createdAt: string, offsetSec: number) => {
    const secs = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 1000) + offsetSec + tickNow * 0);
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    return { label: `${mm}:${ss}`, mins: secs / 60 };
  };

  const triggerPing = (label: string, chime: 'new' | 'rush') => {
    if (soundEnabled) playKdsChime(chime);
    setPingNotice(label);
    setTimeout(() => setPingNotice(null), 4000);
  };

  const sendIntercomPing = async (
    toStation: string,
    message: string,
    priority: 'NORMAL' | 'URGENT' = 'URGENT'
  ) => {
    const clean = message.trim();
    if (!clean || intercomBusy) return;
    setIntercomBusy(true);
    try {
      const res = await fetch('/api/v1/kds/intercom', { credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromStation: station === 'All' ? 'Expo' : station,
          toStation,
          message: clean,
          priority,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        onRefresh(data.context || data);
        setIntercomDraft('');
        triggerPing(`Intercom → ${toStation}: ${clean}`, priority === 'URGENT' ? 'rush' : 'new');
      }
    } finally {
      setIntercomBusy(false);
    }
  };

  const ackIntercomPing = async (id: string) => {
    const res = await fetch(`/api/v1/kds/intercom/${id}/ack`, { method: 'POST', credentials: 'include' });
    if (res.ok) {
      if (soundEnabled) playKdsBumpBeep();
      const data = await res.json();
      onRefresh(data.context || data);
    }
  };

  const openIntercomPings = useMemo(
    () => (ctx.intercomPings || []).filter((p) => !p.acknowledged),
    [ctx.intercomPings]
  );

  const [riderAlertBanner, setRiderAlertBanner] = useState<{
    platform: string;
    shortPickupCode: string;
    orderNumber: string;
    event: string;
    urgent: boolean;
  } | null>(null);

  useEffect(() => {
    const onRiderAlert = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        platform?: string;
        shortPickupCode?: string;
        orderNumber?: string;
        event?: string;
        urgent?: boolean;
      }>).detail;
      if (!detail) return;
      setRiderAlertBanner({
        platform: detail.platform || 'FOODPANDA',
        shortPickupCode: detail.shortPickupCode || '',
        orderNumber: detail.orderNumber || '',
        event: detail.event || 'COURIER_ARRIVED_AT_VENDOR',
        urgent: Boolean(detail.urgent),
      });
      if (soundEnabled) {
        playKdsChime('rush');
      }
    };
    window.addEventListener('rektrs:aggregator-rider-alert', onRiderAlert);
    return () => window.removeEventListener('rektrs:aggregator-rider-alert', onRiderAlert);
  }, [soundEnabled]);

  const startAggregatorCooking = async (orderId: string, pickupCode: string) => {
    const res = await fetch(`/api/v1/aggregators/orders/${orderId}/start-cooking`, { credentials: 'include', method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      if (data.context) onRefresh(data.context);
      triggerPing(`Cooking started for ${pickupCode} — post-cook compensation protection active.`, 'rush');
    }
  };

  const sendAggregatorPrepDelay = async (orderId: string, pickupCode: string, extraMinutes = 10) => {
    const res = await fetch(`/api/v1/aggregators/orders/${orderId}/prep-delay`, { credentials: 'include', method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extraMinutes }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.context) onRefresh(data.context);
      triggerPing(`Sent +${extraMinutes}m prep adjustment callback for ${pickupCode}.`, 'new');
    }
  };

  const bumpTicket = async (ticket: KdsTicket, bagVerified = false) => {
    if (bumpingIds[ticket.id]) return;

    // Screen 09: Expo Bagging Checklist for Delivery / Takeaway / 3rd-Party Aggregators before orderPreparedUrl
    if (
      !bagVerified &&
      (ticket.channel === 'DELIVERY' ||
        ticket.channel === 'TAKEAWAY' ||
        ticket.channel === 'FOODPANDA' ||
        ticket.channel === 'YANGO_FOOD' ||
        ticket.channel === 'KRAVE_MART' ||
        Boolean(ticket.aggregatorMeta))
    ) {
      setBagChecks({ drinks: false, dips: false, cutlery: false });
      setBagModalTicket(ticket);
      return;
    }

    const res = await fetch(`/api/v1/kds/tickets/${ticket.id}/bump`, { credentials: 'include', method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bagVerified }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (soundEnabled) playKdsChime('void');
      setErrorMsg(data.message || 'Cannot bump ticket');
      setTimeout(() => setErrorMsg(null), 3500);
      return;
    }

    if (soundEnabled) {
      playKdsBumpBeep();
    }
    setBagModalTicket(null);

    // Beat 1: Immediate emerald confirmation flash on the bumped ticket & KDS board rail
    setBumpingIds((prev) => ({ ...prev, [ticket.id]: true }));
    setBoardBumpFlash(true);
    setTimeout(() => setBoardBumpFlash(false), 320);

    // Beat 2: Trigger smooth slide-out exit via AnimatePresence after peak flash
    const flashDelayMs = prefersReducedMotion ? 40 : 170;
    setTimeout(() => {
      onRefresh(data);
      setBumpingIds((prev) => {
        const next = { ...prev };
        delete next[ticket.id];
        return next;
      });
      if (bagVerified) {
        setBagStickerTicket(ticket);
      }
      setUndoTicket({ id: ticket.id, orderNumber: ticket.orderNumber });
      setTimeout(() => {
        setUndoTicket((curr) => (curr?.id === ticket.id ? null : curr));
      }, 5500);
    }, flashDelayMs);
  };

  const recallLast = async () => {
    if (!undoTicket) return;
    const targetId = undoTicket.id;
    const res = await fetch(`/api/v1/kds/tickets/${targetId}/recall`, { credentials: 'include', method: 'POST' });
    if (res.ok) {
      if (soundEnabled) playKdsRecallBeep();
      onRefresh(await res.json());
      setUndoTicket(null);
      setRecalledId(targetId);
      setTimeout(() => {
        setRecalledId((cur) => (cur === targetId ? null : cur));
      }, 900);
    }
  };

  const ackDiff = async (ticketId: string) => {
    if (soundEnabled) playKdsChime('diff');
    const res = await fetch(`/api/v1/kds/tickets/${ticketId}/ack-diff`, { method: 'POST', credentials: 'include' });
    if (res.ok) onRefresh(await res.json());
  };

  const toggleTicketPriority = async (ticket: KdsTicket) => {
    const nextPriority = ticket.priority === 'RUSH' ? 'NORMAL' : 'RUSH';
    const res = await fetch(`/api/v1/kds/tickets/${ticket.id}/priority`, { credentials: 'include', method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        priority: nextPriority,
        reason: nextPriority === 'RUSH' ? 'Expedited by KDS Expo' : undefined,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.context) onRefresh(data.context);
      triggerPing(
        nextPriority === 'RUSH'
          ? `RUSH Priority enabled on ${ticket.orderNumber}!`
          : `Normal priority restored on ${ticket.orderNumber}.`,
        'rush'
      );
    }
  };

  const holdActiveTicket = async (ticket: KdsTicket) => {
    const res = await fetch(`/api/v1/kds/tickets/${ticket.id}/hold`, { credentials: 'include', method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Held by Kitchen Expo' }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.context) onRefresh(data.context);
      triggerPing(`Ticket ${ticket.orderNumber} placed on HOLD.`, 'new');
    }
  };

  const fireHeldTicket = async (ticket: KdsTicket) => {
    const res = await fetch(`/api/v1/kds/tickets/${ticket.id}/fire`, { credentials: 'include', method: 'POST' });
    if (res.ok) {
      onRefresh(await res.json());
      triggerPing(
        ticket.status === 'HELD_COURSE'
          ? `Course ${ticket.courseNo || 2} Fired: ${ticket.orderNumber} active on stations!`
          : `Rider Arrived: Fired ${ticket.orderNumber} to active stations!`,
        'rush'
      );
    }
  };

  // Configurable Bluetooth HID / USB Foot-Pedal listener with anti-double-bump debounce
  useEffect(() => {
    if (!pedalConfig.enabled) return;

    const withinDebounce = () => {
      const now = Date.now();
      if (now - lastPedalTriggerRef.current < pedalConfig.debounceMs) return true;
      lastPedalTriggerRef.current = now;
      return false;
    };

    const runAction = (action: 'bumpOldest' | 'recallLast' | 'fireHeld' | 'cycleStation') => {
      if (withinDebounce()) return;
      if (action === 'bumpOldest') {
        const nextActive = activeTickets.find((t) => t.status === 'ACTIVE');
        if (nextActive) {
          const isAgg =
            Boolean(nextActive.aggregatorMeta) ||
            nextActive.channel === 'FOODPANDA' ||
            nextActive.channel === 'YANGO_FOOD' ||
            nextActive.channel === 'KRAVE_MART';
          void bumpTicket(nextActive, !isAgg && pedalConfig.rushBypassBagModal);
        }
      } else if (action === 'recallLast' && undoTicket) {
        void recallLast();
      } else if (action === 'fireHeld') {
        const nextHeld = activeTickets.find(
          (t) => t.status === 'HOLD_FOR_RIDER' || t.status === 'HELD_COURSE'
        );
        if (nextHeld) {
          void fireHeldTicket(nextHeld);
        }
      } else if (action === 'cycleStation') {
        setStation((curr) => {
          const idx = STATIONS.indexOf(curr);
          return STATIONS[(idx + 1) % STATIONS.length];
        });
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (bagModalTicket || hygieneModalOpen || pedalModalOpen) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const code = e.code || e.key;
      const { bindings } = pedalConfig;

      if (code === bindings.bumpOldest || (bindings.bumpOldest === 'F8' && code === 'Space')) {
        const nextActive = activeTickets.find((t) => t.status === 'ACTIVE');
        if (nextActive) {
          e.preventDefault();
          runAction('bumpOldest');
        }
      } else if (code === bindings.recallLast && undoTicket) {
        e.preventDefault();
        runAction('recallLast');
      } else if (code === bindings.fireHeld) {
        const nextHeld = activeTickets.find(
          (t) => t.status === 'HOLD_FOR_RIDER' || t.status === 'HELD_COURSE'
        );
        if (nextHeld) {
          e.preventDefault();
          runAction('fireHeld');
        }
      } else if (code === bindings.cycleStation) {
        e.preventDefault();
        runAction('cycleStation');
      }
    };

    const onHidReport = (ev: WebHidInputReportEvent) => {
      if (pedalModalOpen || bagModalTicket || hygieneModalOpen) return;
      if (!ev.data || ev.data.byteLength === 0) return;
      const byte0 = ev.data.getUint8(0);
      const byte1 = ev.data.byteLength > 1 ? ev.data.getUint8(1) : 0;
      const mask = byte0 || byte1;
      if (mask === 0) return; // pedal release report
      if (mask & 0x01) runAction('bumpOldest');
      else if (mask & 0x02) runAction('recallLast');
      else if (mask & 0x04) runAction('fireHeld');
      else runAction('bumpOldest');
    };

    window.addEventListener('keydown', onKey);
    if (liveHidDevice) {
      liveHidDevice.addEventListener('inputreport', onHidReport);
    }
    return () => {
      window.removeEventListener('keydown', onKey);
      if (liveHidDevice) {
        liveHidDevice.removeEventListener('inputreport', onHidReport);
      }
    };
  }, [
    activeTickets,
    bagModalTicket,
    hygieneModalOpen,
    pedalModalOpen,
    undoTicket,
    pedalConfig,
    liveHidDevice,
  ]);

  // Hands-Free Web Speech API Voice Bump ("Bump 104", "Bump next", "Recall")
  useEffect(() => {
    if (!voiceActive) return;
    type SpeechRecCtor = new () => {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: ((ev: { error: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const w = window as unknown as { SpeechRecognition?: SpeechRecCtor; webkitSpeechRecognition?: SpeechRecCtor };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorMsg('Browser SpeechRecognition is unavailable on this device. Use Space / F8 foot-pedal instead.');
      setVoiceActive(false);
      return;
    }

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = 'en-US';

    rec.onresult = (event) => {
      const lastIdx = event.results.length - 1;
      const transcript = (event.results[lastIdx]?.[0]?.transcript || '').trim().toLowerCase();
      if (!transcript) return;
      setVoiceHeard(transcript);
      setTimeout(() => setVoiceHeard((cur) => (cur === transcript ? null : cur)), 3000);

      if (transcript.includes('recall') || transcript.includes('undo')) {
        void recallLast();
        return;
      }
      if (transcript.includes('bump')) {
        const numMatch = transcript.match(/\d+/);
        if (numMatch) {
          const target = activeTickets.find(
            (t) => t.status === 'ACTIVE' && t.orderNumber.includes(numMatch[0])
          );
          if (target) {
            void bumpTicket(target);
            return;
          }
        }
        const oldest = activeTickets.find((t) => t.status === 'ACTIVE');
        if (oldest) {
          void bumpTicket(oldest);
        }
      }
    };

    rec.onerror = () => {
      setVoiceActive(false);
    };

    try {
      rec.start();
    } catch {
      setVoiceActive(false);
    }
    return () => {
      try {
        rec.stop();
      } catch {
        // ignore stop errors
      }
    };
  }, [voiceActive, activeTickets, undoTicket]);

  return (
    <div className="dark h-full bg-[#0B1120] text-[#F9FAFB] flex flex-col overflow-hidden relative">
      {/* Subtle Peripheral Kitchen Bump Flash Pulse */}
      <AnimatePresence>
        {boardBumpFlash && !prefersReducedMotion && (
          <motion.div
            key="kds-board-flash"
            initial={{ opacity: 0.45 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none absolute inset-x-0 top-0 h-1.5 bg-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.85)] z-40"
          />
        )}
      </AnimatePresence>

      {/* Top KDS Control Header */}
      <div className="px-5 py-3.5 border-b border-slate-800 bg-[#111827] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto">
          {kdsKitchens.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => selectKitchen('ALL')}
                className={`min-h-[44px] px-4 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer ${
                  !activeKitchen ? 'bg-white text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                Expo (All Kitchens)
              </button>
              {kdsKitchens.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => selectKitchen(k.id)}
                  className={`min-h-[44px] px-4 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer ${
                    activeKitchen?.id === k.id
                      ? 'bg-white text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {k.name}
                </button>
              ))}
              <span className="w-px h-8 bg-slate-700 shrink-0" />
            </>
          )}
          {STATIONS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStation(st)}
              className={`min-h-[44px] px-4 rounded-lg text-sm font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                station === st
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {st === 'All' ? `Expo (All · ${ctx.kdsTickets.filter((k) => k.status !== 'BUMPED').length})` : st}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => void sendIntercomPing('Tandoor', 'Need 8 Garlic Naan on the fly!', 'URGENT')}
            className="min-h-[42px] px-3.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Need Naan!</span>
          </button>
          <button
            type="button"
            onClick={() => void sendIntercomPing('Expo', 'Runner needed at pass window!', 'NORMAL')}
            className="min-h-[42px] px-3.5 rounded-lg bg-blue-500/20 border border-blue-500/40 text-blue-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Runner @ Expo!</span>
          </button>
          <button
            type="button"
            onClick={() => setBatchMode((b) => !b)}
            className={`min-h-[42px] px-3.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              batchMode
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Batch Mode: {batchMode ? 'ON' : 'OFF'}</span>
          </button>
          <button
            type="button"
            onClick={() => setHygieneModalOpen(true)}
            className="min-h-[42px] px-3.5 rounded-lg bg-slate-800 border border-slate-700 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>{ctx.shift?.hygieneChecklistDone ? 'Hygiene Signed ✓' : 'Close SOP'}</span>
          </button>
          <button
            type="button"
            onClick={() => setVoiceActive((v) => !v)}
            title="Hands-Free Voice Bump: Say 'Bump 104', 'Bump next', or 'Recall'"
            className={`min-h-[42px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              voiceActive
                ? 'bg-emerald-500 text-slate-950 border-emerald-400 animate-pulse'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            <span>{voiceActive ? (voiceHeard ? `Heard: "${voiceHeard}"` : 'Listening ("Bump #")') : 'Voice Bump'}</span>
          </button>
          <button
            type="button"
            onClick={() => setPedalModalOpen(true)}
            title="Pair Bluetooth HID / USB foot pedals and customize hands-free bump bindings"
            className={`min-h-[42px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
              pedalConfig.pairedDevice
                ? 'bg-blue-500/20 border-blue-400/60 text-blue-200 hover:bg-blue-500/30'
                : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Bluetooth className="w-3.5 h-3.5 text-blue-400" />
            <span>
              {pedalConfig.pairedDevice
                ? `Pedal Paired · ${formatKeyCodeLabel(pedalConfig.bindings.bumpOldest)}`
                : `BT Pedal (${formatKeyCodeLabel(pedalConfig.bindings.bumpOldest)})`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (next) playKdsBumpBeep();
            }}
            title={soundEnabled ? 'Mute KDS Web Audio bump beeps' : 'Enable KDS Web Audio bump beeps'}
            className={`min-h-[42px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
              soundEnabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{soundEnabled ? 'Bump Beep: ON' : 'Muted'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              try {
                localStorage.setItem('rektrs_kds_voice_v1', String(next));
              } catch {
                // ignore storage quota errors
              }
              if (next) speakLocalizedAnnouncement('VOICE_ENABLED', { pack: voicePack });
            }}
            title={voiceEnabled ? 'Mute Kitchen Voice Announcements' : 'Enable Kitchen Voice Announcements'}
            className={`min-h-[42px] px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
              voiceEnabled
                ? 'bg-sky-500/15 border-sky-400/50 text-sky-200 hover:bg-sky-500/25'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700'
            }`}
          >
            {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{voiceEnabled ? 'Voice: ON' : 'Voice: OFF'}</span>
          </button>
          <select
            aria-label="KDS Voice Pack"
            value={voicePack}
            onChange={(e) => {
              const nextPack = setVoicePackPreference(e.target.value as VoicePackId);
              setVoicePack(nextPack);
              if (voiceEnabled) {
                speakLocalizedAnnouncement('VOICE_ENABLED', { pack: nextPack });
              }
            }}
            className="min-h-[42px] px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
          >
            {VOICE_PACKS.map((vp) => (
              <option key={vp.id} value={vp.id}>{vp.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setKotModalTicket(activeTickets[0] || ctx.kdsTickets[0] || null)}
            className="min-h-[42px] px-3 rounded-lg bg-slate-900 border border-emerald-500/30 hover:border-emerald-400 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Printer: Online (KOT)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!document.fullscreenElement) {
                void document.documentElement.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
              } else {
                void document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
              }
            }}
            title={isFullscreen ? 'Exit Fullscreen' : 'Enter KDS Fullscreen'}
            className="min-h-[42px] px-3 rounded-lg bg-slate-800 border border-slate-700 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
          </button>
        </div>
      </div>

      {/* All-Day Production Counter + Optional IoT Scale Gauge (E-06) */}
      <div className="px-5 py-2.5 border-b border-slate-800 bg-[#0F172A] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 overflow-x-auto text-xs">
          <span className="font-bold text-slate-400 uppercase tracking-wider shrink-0">All-Day Prep:</span>
          {allDayCounts.length === 0 ? (
            <span className="text-slate-500">All stations clear</span>
          ) : (
            allDayCounts.map(([name, count]) => (
              <span key={name} className="font-semibold text-slate-200 whitespace-nowrap font-mono-tabular">
                {name}: <span className="text-emerald-400">{count}</span>
              </span>
            ))
          )}
        </div>

        {scaleActive && (
          <div className="flex items-center gap-3 bg-slate-900 border border-slate-700 px-3 py-1.5 rounded-lg">
            <Scale className="w-4 h-4 text-emerald-400" />
            <span className="text-xs text-slate-300">
              {hwHub.scaleTransport === 'SERIAL' ? 'Live RS-232 Scale' : 'Portion Scale'} (180g ±5g):
            </span>
            <input
              type="range"
              min={150}
              max={225}
              value={Math.min(225, Math.max(150, liveScaleGrams))}
              onChange={async (e) => {
                const res = await fetch('/api/v1/enterprise/action', { credentials: 'include', method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ type: 'SIMULATE_SCALE', payload: { grams: Number(e.target.value) } }),
                });
                if (res.ok) onRefresh(await res.json());
              }}
              className="w-24 accent-emerald-500"
            />
            <span
              className={`font-mono-tabular text-xs font-bold px-2 py-0.5 rounded ${
                Math.abs(liveScaleGrams - 180) <= 5
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-red-500/20 text-red-300'
              }`}
            >
              {liveScaleGrams}g
            </span>
          </div>
        )}
      </div>

      {/* Real-Time Multi-Device Station Intercom Bar (M-01) */}
      <div className="px-5 py-2 border-b border-slate-800 bg-[#0B1120] flex flex-wrap items-center gap-2 text-xs">
        <span className="font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5 shrink-0">
          <Radio className="w-3.5 h-3.5" />
          <span>Station Intercom</span>
        </span>
        <select
          aria-label="Target Kitchen Station"
          value={intercomTarget}
          onChange={(e) => setIntercomTarget(e.target.value)}
          className="h-8 px-2 rounded-md bg-slate-900 border border-slate-700 text-slate-200 text-xs font-semibold"
        >
          <option value="All Stations">All Stations</option>
          <option value="Tandoor">Tandoor</option>
          <option value="Grill">Grill</option>
          <option value="Karahi">Karahi</option>
          <option value="Fryer">Fryer</option>
          <option value="Drinks">Drinks</option>
          <option value="Expo">Expo / Waiters</option>
        </select>
        <input
          type="text"
          value={intercomDraft}
          onChange={(e) => setIntercomDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && intercomDraft.trim()) {
              void sendIntercomPing(intercomTarget, intercomDraft, 'URGENT');
            }
          }}
          placeholder="Broadcast live station callout (e.g. Hold T4 mains 5 min)..."
          className="flex-1 min-w-[200px] h-8 px-3 rounded-md bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 text-xs focus:outline-none focus:border-emerald-500"
        />
        <button
          type="button"
          disabled={!intercomDraft.trim() || intercomBusy}
          onClick={() => void sendIntercomPing(intercomTarget, intercomDraft, 'URGENT')}
          className="h-8 px-3 rounded-md bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold flex items-center gap-1 cursor-pointer"
        >
          <Send className="w-3 h-3" />
          <span>Ping</span>
        </button>
        <div className="hidden xl:flex items-center gap-1.5">
          {[
            { label: 'VIP Rush', to: 'All Stations', msg: 'Table VIP Rush — Prioritize Next Fire!' },
            { label: 'Hold Rider', to: 'Expo', msg: 'Hold Packaging — Rider 4 Mins Out' },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => void sendIntercomPing(preset.to, preset.msg, 'URGENT')}
              className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Unacknowledged Intercom Alert Strip */}
      {openIntercomPings.length > 0 && (
        <div className="px-5 py-2 bg-amber-950/90 border-b border-amber-500/40 space-y-1.5">
          {openIntercomPings.slice(0, 3).map((ping) => (
            <div key={ping.id} className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-black uppercase text-[10px] shrink-0">
                  {ping.fromStation} → {ping.toStation}
                </span>
                <span className="font-bold text-amber-100 truncate">{ping.message}</span>
                <span className="text-amber-300/70 font-mono-tabular shrink-0">
                  · {ping.senderName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void ackIntercomPing(ping.id)}
                className="px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] shrink-0 cursor-pointer"
              >
                ACK ✓
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Live Aggregator Rider At Door / Waiting Alert Strip */}
      {riderAlertBanner && (
        <div
          className={`px-5 py-3 font-bold text-sm flex items-center justify-between border-b ${
            riderAlertBanner.urgent
              ? 'bg-red-600 text-white border-red-400 animate-pulse'
              : 'bg-[#D70F64] text-white border-pink-400'
          }`}
        >
          <div className="flex items-center gap-3">
            <span className="px-2 py-0.5 rounded bg-black/30 font-mono-tabular text-xs uppercase">
              {riderAlertBanner.platform.replace('_', ' ')}
            </span>
            <span>
              {riderAlertBanner.event === 'SHOW_RIDER_WAITING_WARNING'
                ? `URGENT — RIDER WAITING AT DOOR FOR PICKUP ${riderAlertBanner.shortPickupCode} (${riderAlertBanner.orderNumber})`
                : `RIDER AT DOOR — HANDOVER PICKUP ${riderAlertBanner.shortPickupCode} (${riderAlertBanner.orderNumber})`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRiderAlertBanner(null)}
            className="px-3 py-1 rounded bg-black/25 hover:bg-black/40 text-xs font-bold cursor-pointer"
          >
            DISMISS
          </button>
        </div>
      )}

      {/* Banners (Ping, Error, 5s Bump Undo) */}
      {pingNotice && (
        <div className="px-5 py-2.5 bg-amber-500 text-slate-950 font-bold text-sm flex items-center justify-between">
          <span>{pingNotice}</span>
          <button type="button" onClick={() => setPingNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-5 py-2.5 bg-red-600 text-white font-semibold text-sm">{errorMsg}</div>
      )}

      {scaleActive && ctx.enterprise.kdsQueueThrottled && (
        <div className="px-5 py-2 bg-amber-950/80 border-b border-amber-500/40 text-amber-200 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>E-06 Dynamic Queue Throttling Active: QR & Webstore customer pickup/delivery quotes automatically padded +12 mins.</span>
        </div>
      )}

      <AnimatePresence>
        {undoTicket && (
          <motion.div
            key={`undo-${undoTicket.id}`}
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="px-5 py-2.5 bg-emerald-600 text-white text-sm font-semibold flex items-center justify-between"
          >
            <span>Bumped Ticket {undoTicket.orderNumber} (Foot-Pedal / Tap)</span>
            <button
              type="button"
              onClick={() => void recallLast()}
              className="px-3 py-1 bg-slate-950/30 hover:bg-slate-950/50 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Undo Recall (5s)</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Station Kanban Ticket Grid (AUD-UX-002: responsive grid prevents right-edge clipping at 1366x768) */}
      <h1 className="sr-only">Kitchen Display System (KDS)</h1>
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4 items-start">
          <AnimatePresence mode="popLayout" initial={false}>
            {activeTickets.length === 0 ? (
              <motion.div
                key="kds-empty-queue"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="w-full h-full flex flex-col items-center justify-center text-slate-400"
              >
                <ChefHat className="w-12 h-12 mb-3 text-slate-600" />
                <p className="text-lg font-semibold text-slate-300">Kitchen Queue Clear</p>
                <p className="text-sm text-slate-500 mt-1">New orders from POS Till, QR Tables &amp; Foodpanda appear here automatically.</p>
              </motion.div>
            ) : (
            [...new Map(activeTickets.map((t) => [t.id, t])).values()].map((ticket) => {
              const { label, mins } = formatTimer(ticket.createdAt, ticket.elapsedSecondsOffset);
              const isBumping = Boolean(bumpingIds[ticket.id]);
              const isRecalled = recalledId === ticket.id;
              const ageColor = isBumping
                ? 'border-emerald-400 bg-emerald-500/30 text-emerald-200'
                : mins >= 15
                ? 'border-red-500 bg-red-950/30 text-red-400'
                : mins >= 8
                ? 'border-amber-500 bg-amber-950/30 text-amber-400'
                : 'border-emerald-500 bg-emerald-950/30 text-emerald-400';

              const maxPrep = Math.max(...ticket.items.map((i) => i.prepMinutes), 5);

              return (
                <motion.div
                  key={ticket.id}
                  layout="position"
                  initial={
                    prefersReducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, y: -22, scale: 0.96 }
                  }
                  animate={
                    isBumping
                      ? prefersReducedMotion
                        ? { opacity: 0.85 }
                        : { opacity: 1, y: -6, scale: 1.015 }
                      : { opacity: 1, y: 0, scale: 1 }
                  }
                  exit={
                    prefersReducedMotion
                      ? { opacity: 0, transition: { duration: 0.14 } }
                      : {
                          opacity: 0,
                          y: -44,
                          scale: 0.92,
                          transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] },
                        }
                  }
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className={`relative w-[min(330px,100%)] min-w-[min(280px,100%)] max-w-[360px] flex-1 bg-[#111827] border rounded-xl flex flex-col overflow-hidden transition-colors duration-150 ${
                    isBumping
                      ? 'border-emerald-400 ring-2 ring-emerald-400/70 shadow-[0_0_28px_rgba(16,185,129,0.35)]'
                      : isRecalled
                      ? 'border-amber-400 ring-2 ring-amber-400/60'
                      : 'border-slate-700'
                  }`}
                >
                  {/* Emerald Bump Confirmation Flash Wash */}
                  <AnimatePresence>
                    {isBumping && (
                      <motion.div
                        key={`flash-${ticket.id}`}
                        initial={{ opacity: 0.7 }}
                        animate={{ opacity: 0.18 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="pointer-events-none absolute inset-0 z-20 bg-emerald-400/35"
                      />
                    )}
                  </AnimatePresence>

                  {/* Ticket Card Header — Dedicated Aggregator Brand Header vs Standard Header */}
                  {ticket.aggregatorMeta ? (
                    (() => {
                      const agg = ticket.aggregatorMeta;
                      const isFoodpanda = agg.platform === 'FOODPANDA';
                      const isYango = agg.platform === 'YANGO_FOOD';
                      const brandBarClass = isFoodpanda
                        ? 'bg-[#D70F64] text-white'
                        : isYango
                        ? 'bg-[#FACC15] text-slate-950'
                        : 'bg-[#7C3AED] text-white';
                      const brandLabel = isFoodpanda ? 'FOODPANDA' : isYango ? 'YANGO FOOD' : 'KRAVE MART';
                      const riderAtDoor =
                        agg.riderState === 'COURIER_ARRIVED_AT_VENDOR' ||
                        agg.riderState === 'RIDER_WAITING_WARNING';

                      return (
                        <div className="border-b border-slate-700">
                          <div className={`px-4 py-2 flex items-center justify-between ${brandBarClass}`}>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-black tracking-wider uppercase">
                                {brandLabel}
                              </span>
                              <span className="text-[10px] font-bold opacity-90">
                                {agg.externalRiderOnly ? 'EXT RIDER' : 'PICKUP'}
                              </span>
                            </div>
                            <span className="font-mono-tabular text-base font-black tracking-tight">
                              {agg.shortPickupCode}
                            </span>
                          </div>

                          <div className={`px-4 py-2.5 flex items-center justify-between ${ageColor}`}>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold text-white font-mono-tabular">
                                  {ticket.orderNumber}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wide ${
                                    agg.riderState === 'RIDER_WAITING_WARNING'
                                      ? 'bg-red-600 text-white animate-pulse'
                                      : agg.riderState === 'COURIER_ARRIVED_AT_VENDOR'
                                      ? 'bg-red-500 text-white'
                                      : agg.riderState === 'RIDER_ARRIVING'
                                      ? 'bg-amber-400 text-slate-950'
                                      : 'bg-slate-800 text-slate-200'
                                  }`}
                                >
                                  {agg.riderState === 'RIDER_WAITING_WARNING'
                                    ? 'RIDER WAITING!'
                                    : agg.riderState === 'COURIER_ARRIVED_AT_VENDOR'
                                    ? 'RIDER AT DOOR'
                                    : agg.riderState === 'RIDER_ARRIVING'
                                    ? 'Rider Arriving'
                                    : 'Rider Assigned'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 mt-1.5">
                                {!agg.cookingStartedAt ? (
                                  <button
                                    type="button"
                                    onClick={() => void startAggregatorCooking(ticket.orderId, agg.shortPickupCode)}
                                    className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-200 text-[10px] font-bold cursor-pointer"
                                  >
                                    Start Cooking
                                  </button>
                                ) : (
                                  <span className="text-[10px] font-bold text-emerald-300 uppercase">
                                    Cooking Active · Claim Protected
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void sendAggregatorPrepDelay(ticket.orderId, agg.shortPickupCode, 10)}
                                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-[10px] font-bold cursor-pointer"
                                >
                                  +10m Delay
                                </button>
                              </div>
                            </div>
                            <div className="text-right">
                              <span className="text-base font-bold font-mono-tabular">{label}</span>
                              <p className="text-[10px] uppercase tracking-wide font-bold">
                                {riderAtDoor ? 'HANDOVER NOW' : `${agg.prepMinutes}m PREP`}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <div className={`px-4 py-3 border-b flex items-center justify-between ${ageColor}`}>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-lg font-bold text-white font-mono-tabular">
                            {ticket.orderNumber}
                          </span>
                          <span className="text-xs font-semibold text-slate-200">
                            {ticket.tableName ? `${ticket.tableName} · Dine-In` : ticket.channel}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          <span className="text-xs text-slate-300">{ticket.waiterOrCashier}</span>
                          {darkKitchenActive && (
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${
                                ticket.virtualBrand === 'NASHTA_EXPRESS'
                                  ? 'bg-amber-500 text-slate-950'
                                  : ticket.virtualBrand === 'BIRYANI_HUB'
                                  ? 'bg-purple-500 text-white'
                                  : 'bg-slate-700 text-slate-200'
                              }`}
                            >
                              {(ticket.virtualBrand || 'REKTRS_MAIN').replace('_', ' ')}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-base font-bold font-mono-tabular">{label}</span>
                        <p className="text-[11px] uppercase tracking-wide font-semibold">
                          {ticket.status === 'HOLD_FOR_RIDER'
                            ? 'HOLD FOR RIDER'
                            : ticket.status === 'HELD_COURSE'
                              ? `COURSE ${ticket.courseNo || 2} HELD`
                              : mins >= 15
                                ? 'OVERDUE'
                                : mins >= 8
                                  ? 'AGING'
                                  : 'ON TIME'}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Ticket Items */}
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {ticket.items
                      .filter(
                        (i) =>
                          (station === 'All' || i.station === station) &&
                          (!activeKitchen || activeKitchen.stations.includes(i.station))
                      )
                      .map((item, itemIndex) => {
                        const prepSyncDelay = maxPrep - item.prepMinutes;
                        const batchMatch =
                          batchMode &&
                          activeTickets.filter((t) => t.items.some((x) => x.itemId === item.itemId)).length > 1;

                        return (
                          <div
                            key={`${ticket.id}-${item.lineId}-${itemIndex}`}
                            className={`p-3 rounded-lg border ${
                              item.modifiedDiff && !item.modifiedDiff.acknowledged
                                ? 'bg-amber-950/50 border-amber-400'
                                : batchMatch
                                ? 'bg-blue-950/40 border-blue-400'
                                : 'bg-slate-900/90 border-slate-800'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-base font-bold text-white leading-snug">
                                {item.qty}x {item.name}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {scaleActive && (() => {
                                  const catItem = ctx.catalog.find((c) => c.id === item.itemId);
                                  return catItem?.platingSpec ? (
                                    <button
                                      type="button"
                                      onClick={() => setPlatingItem(catItem)}
                                      className="px-2 py-0.5 bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold rounded flex items-center gap-1 cursor-pointer"
                                    >
                                      <BookOpen className="w-3 h-3" />
                                      <span>Plating</span>
                                    </button>
                                  ) : null;
                                })()}
                                <span className="text-[11px] font-mono-tabular text-slate-400">
                                  {item.station}
                                </span>
                              </div>
                            </div>

                            {item.urduName && (
                              <p className="font-urdu text-lg font-bold text-emerald-300 text-right mt-0.5">
                                {item.urduName}
                              </p>
                            )}

                            {prepSyncDelay > 2 && (
                              <p className="text-xs text-blue-300 mt-1 font-mono-tabular">
                                Prep Sync: Hold {prepSyncDelay}m so course plates together
                              </p>
                            )}

                            {item.comboChoices && item.comboChoices.length > 0 && (
                              <p className="text-xs text-slate-300 mt-1">
                                Deal: {item.comboChoices.join(' · ')}
                              </p>
                            )}

                            {(() => {
                              const catFallback = ctx.catalog.find((c) => c.id === item.itemId);
                              const allergens = item.allergens?.length ? item.allergens : catFallback?.allergens || [];
                              if (allergens.length === 0) return null;
                              return (
                                <p className="text-xs font-bold text-amber-300 mt-1">
                                  ALLERGENS: {allergens.join(' · ')}
                                </p>
                              );
                            })()}

                            {/* Urdu + High-Contrast Modifier Badges */}
                            {item.modifiers.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mt-2">
                                {item.modifiers.map((m, idx) => (
                                  <span
                                    key={`${m.label}-${idx}`}
                                    className={`px-2.5 py-1 rounded text-xs font-bold flex items-center gap-1.5 ${
                                      m.badgeColor === 'red'
                                        ? 'bg-red-600 text-white'
                                        : m.badgeColor === 'amber'
                                        ? 'bg-amber-500 text-slate-950'
                                        : m.badgeColor === 'purple'
                                        ? 'bg-purple-600 text-white'
                                        : 'bg-slate-700 text-slate-100'
                                    }`}
                                  >
                                    <span>{m.label}</span>
                                    {m.urduLabel && <span className="font-urdu text-sm">/ {m.urduLabel}</span>}
                                  </span>
                                ))}
                              </div>
                            )}

                            {/* Modification Diff-Highlight */}
                            {item.modifiedDiff && !item.modifiedDiff.acknowledged && (
                              <div className="mt-2.5 pt-2 border-t border-amber-500/40 space-y-2">
                                <p className="text-xs font-semibold text-amber-200">
                                  <span className="line-through text-slate-400 mr-2">{item.modifiedDiff.previousLabel}</span>
                                  → {item.modifiedDiff.newLabel}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => void ackDiff(ticket.id)}
                                  className="w-full py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold rounded cursor-pointer"
                                >
                                  ACK CHANGE!
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>

                  {/* Ticket Footer */}
                  <div className="p-3 border-t border-slate-800 bg-slate-900">
                    {ticket.status === 'HOLD_FOR_RIDER' || ticket.status === 'HELD_COURSE' ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch(`/api/v1/kds/tickets/${ticket.id}/fire`, { credentials: 'include', method: 'POST' });
                          if (res.ok) {
                            onRefresh(await res.json());
                            triggerPing(
                              ticket.status === 'HELD_COURSE'
                                ? `Course ${ticket.courseNo || 2} Fired: ${ticket.orderNumber} active on stations!`
                                : `Rider Arrived: Fired ${ticket.orderNumber} to active stations!`,
                              'rush'
                            );
                          }
                        }}
                        className="w-full min-h-[58px] bg-amber-500/20 hover:bg-emerald-500 text-amber-300 hover:text-slate-950 border border-amber-400/60 hover:border-emerald-400 font-bold text-sm rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <span>
                          {ticket.status === 'HELD_COURSE'
                            ? `FIRE COURSE ${ticket.courseNo || 2} NOW`
                            : 'RIDER ARRIVED · FIRE NOW'}
                        </span>
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => void toggleTicketPriority(ticket)}
                            className={`py-2 px-2.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                              ticket.priority === 'RUSH'
                                ? 'bg-red-600 text-white border-red-400'
                                : 'bg-slate-800 hover:bg-red-950/60 text-amber-300 border-slate-700'
                            }`}
                          >
                            {ticket.priority === 'RUSH' ? 'RUSH ON ★' : 'MARK RUSH'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void holdActiveTicket(ticket)}
                            className="py-2 px-2.5 text-xs font-bold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
                          >
                            HOLD TICKET
                          </button>
                        </div>
                      <button
                        type="button"
                        disabled={isBumping}
                        onClick={() => void bumpTicket(ticket)}
                        className={`w-full min-h-[58px] font-bold text-base rounded-lg transition-colors flex items-center justify-center gap-2 ${
                          isBumping
                            ? 'bg-emerald-300 text-slate-950 cursor-default'
                            : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer'
                        }`}
                      >
                        {isBumping ? (
                          <>
                            <CheckCircle2 className="w-5 h-5" />
                            <span>BUMPED ✓</span>
                          </>
                        ) : (
                          <span>BUMP ORDER</span>
                        )}
                      </button>
                      </div>
                    )}
                  </div>
                </motion.div>
              );
            })
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Screen 09: Expo Bagging Verification Checklist Modal */}
      {bagModalTicket && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#111827] border border-slate-700 rounded-xl p-6 space-y-4 text-white">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">
                Expo Bagging Checklist ({bagModalTicket.orderNumber})
              </h3>
              <button type="button" onClick={() => setBagModalTicket(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Verify all {bagModalTicket.items.reduce((s, l) => s + l.qty, 0)} packed dish(es) &amp; condiments before printing delivery/takeaway bag sticker:
            </p>

            <div className="p-3 bg-slate-900 border border-slate-800 rounded-lg space-y-1 text-xs">
              {bagModalTicket.items.map((it) => (
                <div key={it.lineId} className="flex items-center justify-between text-slate-200">
                  <span className="font-semibold">{it.qty}× {it.name}</span>
                  <span className="text-[11px] text-emerald-400">{it.station} ✓</span>
                </div>
              ))}
            </div>

            <div className="space-y-2.5">
              {[
                { key: 'drinks' as const, label: 'Beverages & Cold Drinks Included' },
                { key: 'dips' as const, label: 'Garlic Mayo & Mint Raita Dips Packed' },
                { key: 'cutlery' as const, label: 'Tissues, Cutlery & Sealed Tamper Sticker' },
              ].map((row) => (
                <button
                  key={row.key}
                  type="button"
                  onClick={() => setBagChecks((p) => ({ ...p, [row.key]: !p[row.key] }))}
                  className={`w-full min-h-[52px] px-4 rounded-lg border text-left text-sm font-semibold flex items-center gap-3 cursor-pointer ${
                    bagChecks[row.key]
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  <CheckCircle2 className={`w-5 h-5 ${bagChecks[row.key] ? 'text-emerald-400' : 'text-slate-600'}`} />
                  <span>{row.label}</span>
                </button>
              ))}
            </div>

            {bagModalTicket.aggregatorMeta && (
              <div className="px-3.5 py-2.5 rounded-lg bg-[#D70F64]/15 border border-[#D70F64]/40 text-xs text-pink-100 flex items-center justify-between">
                <span>
                  {bagModalTicket.aggregatorMeta.platform.replace('_', ' ')} Pickup{' '}
                  <strong className="font-mono-tabular text-white">{bagModalTicket.aggregatorMeta.shortPickupCode}</strong>
                </span>
                <span className="font-semibold text-emerald-300">Triggers orderPreparedUrl</span>
              </div>
            )}

            <button
              type="button"
              disabled={!bagChecks.drinks || !bagChecks.dips || !bagChecks.cutlery}
              onClick={() => void bumpTicket(bagModalTicket, true)}
              className="w-full min-h-[56px] bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold rounded-lg cursor-pointer"
            >
              {bagModalTicket.aggregatorMeta
                ? `Mark Ready (${bagModalTicket.aggregatorMeta.shortPickupCode}) & Notify Rider`
                : 'Confirm Bag & Print Delivery Sticker'}
            </button>
          </div>
        </div>
      )}

      {/* Delivery / Takeaway Bag Sticker Preview */}
      {bagStickerTicket && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-xs bg-white text-slate-900 border border-slate-300 rounded-xl p-5 font-mono-tabular text-xs space-y-3">
            <div className="flex items-center justify-between border-b border-dashed border-slate-300 pb-2">
              <span className="font-sans font-extrabold text-sm">DISPATCH BAG STICKER</span>
              <button type="button" onClick={() => setBagStickerTicket(null)} className="text-slate-500 hover:text-slate-900 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-center py-1">
              <p className="text-2xl font-extrabold">{bagStickerTicket.orderNumber}</p>
              <p className="text-[11px] font-sans font-bold uppercase text-emerald-700">
                {bagStickerTicket.channel} · TAMPER SEAL VERIFIED ✓
              </p>
            </div>
            <div className="border-t border-b border-dashed border-slate-300 py-2 space-y-1">
              {bagStickerTicket.items.map((it) => (
                <p key={it.lineId} className="font-semibold">{it.qty}× {it.name}</p>
              ))}
              <p className="text-[10px] text-slate-500 pt-1">+ Drinks, Dips &amp; Cutlery Checked</p>
            </div>
            <button
              type="button"
              onClick={() => {
                void hardwareHub.printBagSticker(bagStickerTicket, ctx.branchName);
                setBagStickerTicket(null);
              }}
              className="w-full py-2.5 bg-slate-900 text-white font-sans font-semibold rounded-lg cursor-pointer"
            >
              Print Thermal Sticker
            </button>
          </div>
        </div>
      )}

      {/* Thermal Paper KOT Fallback Preview Modal */}
      {kotModalTicket && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-xs bg-white text-slate-900 border border-slate-300 rounded-xl p-5 font-mono-tabular text-xs space-y-3">
            <div className="flex items-center justify-between border-b border-dashed border-slate-300 pb-2">
              <span className="font-sans font-bold text-sm">PAPER KOT FALLBACK (80MM)</span>
              <button type="button" onClick={() => setKotModalTicket(null)} className="text-slate-500 hover:text-slate-900 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex justify-between font-bold">
              <span>{kotModalTicket.orderNumber} ({kotModalTicket.channel})</span>
              <span>{kotModalTicket.tableName || kotModalTicket.waiterOrCashier}</span>
            </div>
            <div className="border-t border-b border-dashed border-slate-300 py-2.5 space-y-2">
              {kotModalTicket.items.map((it) => (
                <div key={it.lineId}>
                  <div className="flex justify-between font-bold text-sm">
                    <span>{it.qty}× {it.name}</span>
                    <span>[{it.station}]</span>
                  </div>
                  {it.urduName && <p className="font-urdu text-right text-sm">{it.urduName}</p>}
                  {it.modifiers.length > 0 && (
                    <p className="text-[11px] text-slate-600">
                      ** {it.modifiers.map((m) => m.label).join(' · ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                void hardwareHub.printKitchenKot(kotModalTicket, ctx.branchName, { forceOsDialog: true });
                setKotModalTicket(null);
              }}
              className="w-full py-2.5 bg-slate-900 text-white font-sans font-semibold rounded-lg cursor-pointer"
            >
              Print Paper KOT Backup
            </button>
          </div>
        </div>
      )}

      {/* Screen 10: Shift-End Kitchen Hygiene & Shutdown Sign-Off */}
      {hygieneModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#111827] border border-slate-700 rounded-xl p-6 space-y-4 text-white">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Kitchen Shutdown Hygiene Checklist</h3>
              <button type="button" onClick={() => setHygieneModalOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2">
              {[
                { k: 'fryer' as const, label: 'Deep Fryer Oil Filtered & Covered' },
                { k: 'chiller' as const, label: 'Walk-In Chiller Temp Logged (< 4°C)' },
                { k: 'gas' as const, label: 'Main Gas Manifold Valve Closed' },
                { k: 'hood' as const, label: 'Exhaust Hood & Baffle Filters Cleaned' },
              ].map((item) => (
                <button
                  key={item.k}
                  type="button"
                  onClick={() => setHygieneChecks((p) => ({ ...p, [item.k]: !p[item.k] }))}
                  className={`w-full min-h-[46px] px-3.5 rounded-lg border text-left text-sm flex items-center gap-3 cursor-pointer ${
                    hygieneChecks[item.k] ? 'bg-emerald-500/15 border-emerald-500 text-emerald-200' : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
            <input
              type="password"
              placeholder="Head Chef or Manager PIN"
              value={chefPin}
              onChange={(e) => setChefPin(e.target.value)}
              className="w-full h-11 px-3 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono-tabular text-white"
            />
            <button
              type="button"
              onClick={async () => {
                const res = await fetch('/api/v1/shifts/hygiene-signoff', { credentials: 'include', method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ chefPin }),
                });
                const data = await res.json();
                if (!res.ok) {
                  setErrorMsg(data.message);
                  return;
                }
                onRefresh(data);
                setHygieneModalOpen(false);
                setChefPin('');
              }}
              className="w-full min-h-[50px] bg-emerald-500 text-slate-950 font-bold rounded-lg cursor-pointer"
            >
              Sign Off Shift Kitchen SOP
            </button>
          </div>
        </div>
      )}

      {/* E-06 Visual Plating & Portion Training Card Modal */}
      {platingItem && platingItem.platingSpec && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#111827] border border-slate-700 rounded-xl overflow-hidden text-white">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-emerald-400">E-06 Visual Plating &amp; SOP Card</p>
                <h3 className="text-lg font-bold">{platingItem.name}</h3>
              </div>
              <button type="button" onClick={() => setPlatingItem(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            {platingItem.imageUrl && (
              <div className="h-44 w-full bg-slate-900 overflow-hidden">
                <img src={platingItem.imageUrl} alt={platingItem.name} className="w-full h-full object-cover" />
              </div>
            )}

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3 bg-slate-900 border border-slate-800 rounded-lg p-3 font-mono-tabular text-xs">
                <div>
                  <span className="text-slate-400 block">Target Portion Scale</span>
                  <span className="text-base font-bold text-emerald-400">
                    {platingItem.platingSpec.targetGrams}g ± {platingItem.platingSpec.toleranceGrams}g
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Station &amp; Prep Window</span>
                  <span className="text-base font-bold text-white">
                    {platingItem.station} · {platingItem.prepMinutes}m
                  </span>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-400 mb-1">Garnish &amp; Presentation Spec</p>
                <p className="text-sm text-slate-200">{platingItem.platingSpec.garnishNotes}</p>
              </div>

              <div>
                <p className="text-xs font-semibold text-slate-400 mb-2">Line Assembly Checklist</p>
                <ol className="space-y-1.5 text-xs text-slate-200 list-decimal list-inside">
                  {platingItem.platingSpec.platingSteps.map((st, idx) => (
                    <li key={idx} className="leading-relaxed">{st}</li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </div>
      )}
      {pedalModalOpen && (
        <KdsBluetoothPedalModal
          config={pedalConfig}
          onChange={setPedalConfig}
          liveHidDevice={liveHidDevice}
          onConnectHidDevice={setLiveHidDevice}
          soundEnabled={soundEnabled}
          onClose={() => setPedalModalOpen(false)}
        />
      )}
    </div>
  );
};
