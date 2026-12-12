import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ChefHat,
  Layers,
  RotateCcw,
  Scale,
  ShieldCheck,
  Volume2,
  X,
  BookOpen,
  AlertTriangle,
  Printer,
  Mic,
} from 'lucide-react';
import type { KdsTicket, MenuItem, SystemContextPayload } from '../types/rektrs.ts';
import { playKdsChime } from '../utils/sound.ts';

interface KdsWorkspaceProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

const STATIONS = ['All', 'Grill', 'Karahi', 'Tandoor', 'Fryer', 'Drinks'] as const;

export const KdsWorkspace: React.FC<KdsWorkspaceProps> = ({ ctx, onRefresh }) => {
  const [station, setStation] = useState<(typeof STATIONS)[number]>('All');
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

  const scaleActive = ctx.modules.some((m) => m.id === 'E-06' && m.active);
  const darkKitchenActive = ctx.modules.some((m) => m.id === 'E-04' && m.active);

  useEffect(() => {
    const id = setInterval(() => setTickNow((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const activeTickets = useMemo(() => {
    return ctx.kdsTickets.filter((t) => {
      if (t.status === 'BUMPED') return false;
      if (station === 'All') return true;
      return t.items.some((i) => i.station === station);
    });
  }, [ctx.kdsTickets, station]);

  // All-Day Production Counter
  const allDayCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const t of activeTickets) {
      for (const item of t.items) {
        if (station !== 'All' && item.station !== station) continue;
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
    playKdsChime(chime);
    setPingNotice(label);
    setTimeout(() => setPingNotice(null), 4000);
  };

  const bumpTicket = async (ticket: KdsTicket, bagVerified = false) => {
    // Screen 09: Expo Bagging Checklist for Delivery / Takeaway / Foodpanda
    if (!bagVerified && (ticket.channel === 'DELIVERY' || ticket.channel === 'TAKEAWAY' || ticket.channel === 'FOODPANDA')) {
      setBagChecks({ drinks: false, dips: false, cutlery: false });
      setBagModalTicket(ticket);
      return;
    }

    const res = await fetch(`/api/v1/kds/tickets/${ticket.id}/bump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bagVerified }),
    });
    const data = await res.json();
    if (!res.ok) {
      playKdsChime('void');
      setErrorMsg(data.message || 'Cannot bump ticket');
      setTimeout(() => setErrorMsg(null), 3500);
      return;
    }
    playKdsChime('new');
    onRefresh(data);
    setBagModalTicket(null);
    if (bagVerified) {
      setBagStickerTicket(ticket);
    }
    setUndoTicket({ id: ticket.id, orderNumber: ticket.orderNumber });
    setTimeout(() => {
      setUndoTicket((curr) => (curr?.id === ticket.id ? null : curr));
    }, 5500);
  };

  const recallLast = async () => {
    if (!undoTicket) return;
    const res = await fetch(`/api/v1/kds/tickets/${undoTicket.id}/recall`, { method: 'POST' });
    if (res.ok) {
      onRefresh(await res.json());
      setUndoTicket(null);
    }
  };

  const ackDiff = async (ticketId: string) => {
    playKdsChime('diff');
    const res = await fetch(`/api/v1/kds/tickets/${ticketId}/ack-diff`, { method: 'POST' });
    if (res.ok) onRefresh(await res.json());
  };

  // Foot-pedal bump shortcut (Spacebar)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !bagModalTicket && !hygieneModalOpen && activeTickets[0]) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        if (activeTickets[0].status === 'ACTIVE') {
          void bumpTicket(activeTickets[0]);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTickets, bagModalTicket, hygieneModalOpen]);

  return (
    <div className="dark h-full bg-[#0B1120] text-[#F9FAFB] flex flex-col overflow-hidden">
      {/* Top KDS Control Header */}
      <div className="px-5 py-3.5 border-b border-slate-800 bg-[#111827] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto">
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
            onClick={() => triggerPing('Tandoor Ping: Need 8 Garlic Naan Urgently!', 'rush')}
            className="min-h-[42px] px-3.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Need Naan!</span>
          </button>
          <button
            type="button"
            onClick={() => triggerPing('Expo Ping: Runner Needed at Window!', 'new')}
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
          {scaleActive && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!activeTickets[0] || activeTickets[0].status !== 'ACTIVE'}
                onClick={() => activeTickets[0] && void bumpTicket(activeTickets[0])}
                className="min-h-[42px] px-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>Voice: &quot;Bump Next&quot;</span>
              </button>
              <button
                type="button"
                disabled={!undoTicket}
                onClick={() => void recallLast()}
                className="min-h-[42px] px-3 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5 text-amber-400" />
                <span>Voice: &quot;Recall&quot;</span>
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setKotModalTicket(activeTickets[0] || ctx.kdsTickets[0] || null)}
            className="min-h-[42px] px-3 rounded-lg bg-slate-900 border border-emerald-500/30 hover:border-emerald-400 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Printer: Online (KOT)</span>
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
            <span className="text-xs text-slate-300">Portion Scale (Target 180g ±5g):</span>
            <input
              type="range"
              min={150}
              max={225}
              value={ctx.enterprise.scaleLiveGrams}
              onChange={async (e) => {
                const res = await fetch('/api/v1/enterprise/action', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ type: 'SIMULATE_SCALE', payload: { grams: Number(e.target.value) } }),
                });
                if (res.ok) onRefresh(await res.json());
              }}
              className="w-24 accent-emerald-500"
            />
            <span
              className={`font-mono-tabular text-xs font-bold px-2 py-0.5 rounded ${
                Math.abs(ctx.enterprise.scaleLiveGrams - 180) <= 5
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-red-500/20 text-red-300'
              }`}
            >
              {ctx.enterprise.scaleLiveGrams}g
            </span>
          </div>
        )}
      </div>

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

      {undoTicket && (
        <div className="px-5 py-2.5 bg-emerald-600 text-white text-sm font-semibold flex items-center justify-between">
          <span>Bumped Ticket {undoTicket.orderNumber} (Foot-Pedal / Tap)</span>
          <button
            type="button"
            onClick={() => void recallLast()}
            className="px-3 py-1 bg-slate-950/30 hover:bg-slate-950/50 rounded-md flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Undo Recall (5s)</span>
          </button>
        </div>
      )}

      {/* Station Kanban Ticket Grid */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden p-5">
        {activeTickets.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-400">
            <ChefHat className="w-12 h-12 mb-3 text-slate-600" />
            <p className="text-lg font-semibold text-slate-300">Kitchen Queue Clear</p>
            <p className="text-sm text-slate-500 mt-1">New orders from POS Till, QR Tables & Foodpanda appear here automatically.</p>
          </div>
        ) : (
          <div className="h-full flex gap-4 items-stretch">
            {activeTickets.map((ticket) => {
              const { label, mins } = formatTimer(ticket.createdAt, ticket.elapsedSecondsOffset);
              const ageColor =
                mins >= 15
                  ? 'border-red-500 bg-red-950/30 text-red-400'
                  : mins >= 8
                  ? 'border-amber-500 bg-amber-950/30 text-amber-400'
                  : 'border-emerald-500 bg-emerald-950/30 text-emerald-400';

              const maxPrep = Math.max(...ticket.items.map((i) => i.prepMinutes), 5);

              return (
                <div
                  key={ticket.id}
                  className="w-[330px] shrink-0 bg-[#111827] border border-slate-700 rounded-xl flex flex-col overflow-hidden"
                >
                  {/* Ticket Card Header */}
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
                        {ticket.status === 'HOLD_FOR_RIDER' ? 'HOLD FOR RIDER' : mins >= 15 ? 'OVERDUE' : mins >= 8 ? 'AGING' : 'ON TIME'}
                      </p>
                    </div>
                  </div>

                  {/* Ticket Items */}
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    {ticket.items
                      .filter((i) => station === 'All' || i.station === station)
                      .map((item) => {
                        const prepSyncDelay = maxPrep - item.prepMinutes;
                        const batchMatch =
                          batchMode &&
                          activeTickets.filter((t) => t.items.some((x) => x.itemId === item.itemId)).length > 1;

                        return (
                          <div
                            key={item.lineId}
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

                            {/* Urdu + High-Contrast Modifier Badges */}
                            {item.modifiers.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mt-2">
                                {item.modifiers.map((m, idx) => (
                                  <span
                                    key={idx}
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
                    {ticket.status === 'HOLD_FOR_RIDER' ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch(`/api/v1/kds/tickets/${ticket.id}/fire`, { method: 'POST' });
                          if (res.ok) {
                            playKdsChime('rush');
                            onRefresh(await res.json());
                            triggerPing(`Rider Arrived: Fired ${ticket.orderNumber} to active stations!`, 'rush');
                          }
                        }}
                        className="w-full min-h-[58px] bg-amber-500/20 hover:bg-emerald-500 text-amber-300 hover:text-slate-950 border border-amber-400/60 hover:border-emerald-400 font-bold text-sm rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <span>RIDER ARRIVED · FIRE NOW</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void bumpTicket(ticket)}
                        className="w-full min-h-[58px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-base rounded-lg transition-colors cursor-pointer"
                      >
                        BUMP ORDER
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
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

            <button
              type="button"
              disabled={!bagChecks.drinks || !bagChecks.dips || !bagChecks.cutlery}
              onClick={() => void bumpTicket(bagModalTicket, true)}
              className="w-full min-h-[56px] bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold rounded-lg cursor-pointer"
            >
              Confirm Bag &amp; Print Delivery Sticker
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
                window.print();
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
                window.print();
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
              placeholder="Head Chef PIN (3333)"
              value={chefPin}
              onChange={(e) => setChefPin(e.target.value)}
              className="w-full h-11 px-3 bg-slate-900 border border-slate-700 rounded-lg text-sm font-mono-tabular text-white"
            />
            <button
              type="button"
              onClick={async () => {
                const res = await fetch('/api/v1/shifts/hygiene-signoff', {
                  method: 'POST',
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
    </div>
  );
};
