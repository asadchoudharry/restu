import React, { useRef, useState } from 'react';
import {
  Check,
  ChefHat,
  MessageSquare,
  MoveRight,
  Plus,
  Tv,
  Users,
  X,
  CalendarClock,
  AlertTriangle,
  Scissors,
  Move,
  RotateCcw,
} from 'lucide-react';
import type { FloorTable, SystemContextPayload } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface FloorAndWaitlistViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  onOpenTableInTill: (tableId: string) => void;
  onSplitTableInTill?: (tableId: string) => void;
}

export const FloorAndWaitlistView: React.FC<FloorAndWaitlistViewProps> = ({
  ctx,
  onRefresh,
  onOpenTableInTill,
  onSplitTableInTill,
}) => {
  const [zone, setZone] = useState<'All' | FloorTable['zone']>('All');
  const [selectedTable, setSelectedTable] = useState<FloorTable | null>(null);
  const [moveTargetId, setMoveTargetId] = useState('');
  const [lobbyTvMode, setLobbyTvMode] = useState(false);
  const [waBillMsg, setWaBillMsg] = useState<string | null>(null);

  // Hostess Waitlist vs Reservations (M-02)
  const [rightTab, setRightTab] = useState<'WAITLIST' | 'RESERVATIONS'>('WAITLIST');
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [partySize, setPartySize] = useState(4);

  // Reservation Form state
  const [resTableId, setResTableId] = useState(ctx.tables[0]?.id || '');
  const [resGuestName, setResGuestName] = useState('');
  const [resPhone, setResPhone] = useState('');
  const [resDate, setResDate] = useState(new Date().toISOString().slice(0, 10));
  const [resStart, setResStart] = useState('20:00');
  const [resEnd, setResEnd] = useState('21:30');
  const [resError, setResError] = useState<string | null>(null);

  // Floor Table Layout Editor (M-02)
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [tableEditId, setTableEditId] = useState('');
  const [tableNameInput, setTableNameInput] = useState('');
  const [tableZoneInput, setTableZoneInput] = useState<FloorTable['zone']>('Ground Floor');
  const [tableSeatsInput, setTableSeatsInput] = useState(4);
  const [tableShapeInput, setTableShapeInput] = useState<FloorTable['shape']>('square');

  // Interactive Drag-and-Drop Floor Plan state (M-02)
  const [editLayout, setEditLayout] = useState(false);
  const [draftPositions, setDraftPositions] = useState<Record<string, { posX: number; posY: number }>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const visibleTables = ctx.tables.filter((t) => zone === 'All' || t.zone === zone);
  const freeTables = ctx.tables.filter((t) => t.status === 'FREE');

  // AUD-POS-001: Only use absolute percentage canvas when a single zone is selected AND all saved
  // coordinates are valid percentages (<= 75% X, <= 85% Y) with no stacked overlaps.
  const hasValidPctLayout =
    zone !== 'All' &&
    visibleTables.length > 0 &&
    visibleTables.every(
      (t) => typeof t.posX === 'number' && typeof t.posY === 'number' && t.posX >= 0 && t.posX <= 75 && t.posY >= 0 && t.posY <= 85
    );
  const hasSavedLayout = hasValidPctLayout && !editLayout ? true : editLayout;
  const getTableCoords = (tbl: FloorTable, index: number) => {
    if (draftPositions[tbl.id]) return draftPositions[tbl.id];
    if (typeof tbl.posX === 'number' && typeof tbl.posY === 'number') {
      return { posX: tbl.posX, posY: tbl.posY };
    }
    const col = index % 3;
    const row = Math.floor(index / 3);
    return { posX: 2 + col * 33, posY: 3 + row * 31 };
  };

  const handleDragPointerDown = (e: React.PointerEvent, tbl: FloorTable, index: number) => {
    if (!editLayout || !canvasRef.current) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rect = canvasRef.current.getBoundingClientRect();
    const cur = getTableCoords(tbl, index);
    const pxX = ((e.clientX - rect.left) / rect.width) * 100;
    const pxY = ((e.clientY - rect.top) / rect.height) * 100;
    dragOffsetRef.current = { dx: pxX - cur.posX, dy: pxY - cur.posY };
    setDraggingId(tbl.id);
  };

  const handleDragPointerMove = (e: React.PointerEvent, tblId: string) => {
    if (!editLayout || draggingId !== tblId || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const rawX = ((e.clientX - rect.left) / rect.width) * 100 - dragOffsetRef.current.dx;
    const rawY = ((e.clientY - rect.top) / rect.height) * 100 - dragOffsetRef.current.dy;
    const snappedX = Math.max(0, Math.min(72, Math.round(rawX / 2) * 2));
    const snappedY = Math.max(0, Math.min(72, Math.round(rawY / 2) * 2));
    setDraftPositions((prev) => ({ ...prev, [tblId]: { posX: snappedX, posY: snappedY } }));
  };

  const handleDragPointerUp = () => {
    setDraggingId(null);
  };

  const saveFloorPositions = async () => {
    const merged: Record<string, { posX: number; posY: number }> = {};
    ctx.tables.forEach((tbl, idx) => {
      merged[tbl.id] = getTableCoords(tbl, idx);
    });
    const res = await fetch('/api/v1/floor/tables/positions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ positions: merged }),
    });
    if (res.ok) {
      onRefresh(await res.json());
      setDraftPositions({});
      setEditLayout(false);
    }
  };

  const resetFloorPositions = async () => {
    const res = await fetch('/api/v1/floor/tables/positions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset: true }),
    });
    if (res.ok) {
      onRefresh(await res.json());
      setDraftPositions({});
      setEditLayout(false);
    }
  };

  const tableAction = async (
    tableId: string,
    action: string,
    targetTableId?: string,
    extra?: { waiterId?: string; waiterName?: string; guestsCount?: number }
  ) => {
    const res = await fetch(`/api/v1/floor/tables/${tableId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, targetTableId, ...extra }),
    });
    if (res.ok) {
      const next = await res.json();
      onRefresh(next);
      const updated = (next.tables as FloorTable[]).find((t) => t.id === tableId);
      setSelectedTable(updated || null);
    }
  };

  const waitlistAction = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/v1/floor/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) onRefresh(await res.json());
  };

  const statusStyles = (status: FloorTable['status']) => {
    if (status === 'FREE') return { card: 'bg-emerald-50/70 border-emerald-200', text: 'text-emerald-800', label: 'Free' };
    if (status === 'OCCUPIED') return { card: 'bg-blue-50/70 border-blue-200', text: 'text-blue-800', label: 'Occupied' };
    if (status === 'FOOD_READY') return { card: 'bg-amber-50 border-amber-300', text: 'text-amber-900', label: 'Food Ready' };
    return { card: 'bg-purple-50 border-purple-200', text: 'text-purple-800', label: 'Billed' };
  };

  if (lobbyTvMode) {
    const waiting = ctx.waitlist.filter((w) => w.status === 'WAITING');
    return (
      <div className="dark h-full bg-[#0B1120] text-white p-8 flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-800 pb-5 mb-8">
          <div>
            <p className="text-sm text-emerald-400 font-semibold">{ctx.branchName}</p>
            <h1 className="text-3xl font-bold">Lobby Waitlist Display</h1>
          </div>
          <button
            type="button"
            onClick={() => setLobbyTvMode(false)}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-sm font-medium cursor-pointer"
          >
            Exit Lobby TV
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 flex-1">
          <div className="bg-[#111827] border border-emerald-500/40 rounded-xl p-6">
            <h2 className="text-xl font-bold text-emerald-400 mb-4">Now Seating</h2>
            <div className="space-y-3">
              {waiting
                .filter((w) => w.notifiedViaWhatsApp)
                .map((w) => (
                  <div key={w.id} className="p-4 bg-emerald-950/40 border border-emerald-500/30 rounded-lg flex items-center justify-between">
                    <span className="text-2xl font-bold">{w.guestName}</span>
                    <span className="text-sm font-semibold text-emerald-300">Party of {w.partySize}</span>
                  </div>
                ))}
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-xl p-6">
            <h2 className="text-xl font-bold text-slate-200 mb-4">Up Next (Est. 10m)</h2>
            <div className="space-y-3">
              {waiting
                .filter((w) => !w.notifiedViaWhatsApp)
                .map((w) => (
                  <div key={w.id} className="p-4 bg-slate-900 border border-slate-800 rounded-lg flex items-center justify-between">
                    <span className="text-xl font-semibold text-slate-100">{w.guestName}</span>
                    <span className="text-sm text-slate-400 font-mono-tabular">
                      Party {w.partySize} · {w.waitingMinutes}m wait
                    </span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      <div className="max-w-7xl mx-auto grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Interactive Floor Plan (Left 2 Columns) */}
        <div className="xl:col-span-2 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Dine-In Floor & Waiter Console</h2>
              <p className="text-sm text-slate-500">Tap any table to approve QR guests, fire courses, move tables, or settle</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                {(['All', 'Ground Floor', 'Rooftop', 'Family Hall'] as const).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZone(z)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap ${
                      zone === z ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {z}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (editLayout) {
                    void saveFloorPositions();
                  } else {
                    setEditLayout(true);
                  }
                }}
                className={`px-3 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors ${
                  editLayout
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-white border border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
              >
                <Move className="w-3.5 h-3.5" />
                <span>{editLayout ? 'Save Floor Layout' : 'Drag Layout'}</span>
              </button>
              {(editLayout || hasSavedLayout) && (
                <button
                  type="button"
                  onClick={() => void resetFloorPositions()}
                  className="px-2.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
                  title="Reset floor plan to default grid"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setTableEditId('');
                  setTableNameInput('');
                  setTableZoneInput('Ground Floor');
                  setTableSeatsInput(4);
                  setTableShapeInput('square');
                  setTableModalOpen(true);
                }}
                className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Table</span>
              </button>
            </div>
          </div>

          {/* Live Floor Occupancy Summary Strip (Orion POS Style) */}
          {(() => {
            const counts = {
              free: ctx.tables.filter((t) => t.status === 'FREE').length,
              occupied: ctx.tables.filter((t) => t.status === 'OCCUPIED').length,
              ready: ctx.tables.filter((t) => t.status === 'FOOD_READY').length,
              billed: ctx.tables.filter((t) => t.status === 'BILLED').length,
            };
            const seatedGuests = ctx.tables.reduce((s, t) => s + (t.status === 'FREE' ? 0 : t.guestsCount || 0), 0);
            const openFloorBill = ctx.tables.reduce((s, t) => s + (t.status === 'FREE' ? 0 : t.billPaisa || 0), 0);
            return (
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                    <span>Free</span>
                    <strong className="font-mono-tabular text-slate-900">{counts.free}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
                    <span>Occupied</span>
                    <strong className="font-mono-tabular text-slate-900">{counts.occupied}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                    <span>Food Ready</span>
                    <strong className="font-mono-tabular text-slate-900">{counts.ready}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-purple-500" />
                    <span>Billed</span>
                    <strong className="font-mono-tabular text-slate-900">{counts.billed}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs font-mono-tabular">
                  <span className="text-slate-500">
                    Seated <strong className="text-slate-900">{seatedGuests} guests</strong>
                  </span>
                  <span className="text-slate-300">|</span>
                  <span className="text-slate-500">
                    Open Tabs <strong className="text-emerald-700">{formatPKR(openFloorBill)}</strong>
                  </span>
                </div>
              </div>
            );
          })()}

          {/* Spatial Architectural Floor Plan Canvas (Drag-and-Drop Enabled) */}
          <div
            ref={canvasRef}
            className={`bg-white border rounded-2xl p-5 sm:p-6 transition-colors ${
              editLayout ? 'border-emerald-500 ring-2 ring-emerald-500/20' : 'border-slate-200'
            }`}
            style={{
              backgroundImage: 'radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)',
              backgroundSize: '20px 20px',
            }}
          >
            {editLayout && (
              <div className="mb-4 px-3.5 py-2 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between gap-2 text-xs text-emerald-900 font-medium">
                <span>Drag any table to arrange your dining room layout, then click Save Floor Layout.</span>
                <button
                  type="button"
                  onClick={() => {
                    setDraftPositions({});
                    setEditLayout(false);
                  }}
                  className="font-semibold text-emerald-700 hover:underline cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              </div>
            )}

            {editLayout || hasSavedLayout ? (
              <div className="relative w-full min-h-[540px] select-none overflow-hidden">
                {visibleTables.map((tbl, idx) => {
                  const st = statusStyles(tbl.status);
                  const coords = getTableCoords(tbl, idx);
                  const topChairs = tbl.seats >= 8 ? 3 : tbl.seats >= 6 ? 2 : tbl.seats >= 4 ? 2 : 1;
                  const bottomChairs = tbl.seats >= 8 ? 3 : tbl.seats >= 6 ? 2 : tbl.seats >= 4 ? 2 : 1;
                  const sideChairs = tbl.seats >= 6;
                  const chairBg =
                    tbl.status === 'FREE'
                      ? 'bg-emerald-200/80'
                      : tbl.status === 'OCCUPIED'
                      ? 'bg-blue-300/90'
                      : tbl.status === 'FOOD_READY'
                      ? 'bg-amber-300'
                      : 'bg-purple-300';
                  const isDragging = draggingId === tbl.id;
                  return (
                    <div
                      key={tbl.id}
                      onPointerDown={(e) => handleDragPointerDown(e, tbl, idx)}
                      onPointerMove={(e) => handleDragPointerMove(e, tbl.id)}
                      onPointerUp={handleDragPointerUp}
                      style={{ left: `${coords.posX}%`, top: `${coords.posY}%`, width: '27%' }}
                      className={`absolute flex flex-col items-center justify-center touch-none ${
                        editLayout ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${isDragging ? 'z-30 scale-[1.03]' : 'z-10'}`}
                    >
                      <div className="flex items-center justify-center gap-2.5 mb-1">
                        {Array.from({ length: topChairs }).map((_, cIdx) => (
                          <span key={`dt-${cIdx}`} className={`h-1.5 w-7 rounded-full ${chairBg}`} />
                        ))}
                      </div>
                      <div className="flex items-center justify-center gap-1 w-full">
                        {sideChairs && <span className={`w-1.5 h-7 rounded-full shrink-0 ${chairBg}`} />}
                        <button
                          type="button"
                          onClick={() => {
                            if (!editLayout) setSelectedTable(tbl);
                          }}
                          className={`flex-1 p-3 border-2 text-left flex flex-col justify-between min-h-[118px] transition-shadow shadow-xs ${
                            tbl.shape === 'round' ? 'rounded-3xl' : 'rounded-xl'
                          } ${st.card} ${editLayout ? 'border-dashed hover:border-emerald-600' : 'hover:border-slate-900 hover:shadow-md cursor-pointer'}`}
                        >
                          <div className="flex items-start justify-between gap-1">
                            <div>
                              <span className="text-base font-extrabold text-slate-900 tracking-tight">{tbl.name}</span>
                              <p className="text-[10px] font-medium text-slate-500">
                                {tbl.zone} · {tbl.seats}p
                              </p>
                            </div>
                            <span className={`text-[10px] font-bold uppercase ${st.text}`}>{st.label}</span>
                          </div>
                          {tbl.qrApprovalPending && (
                            <div className="my-1 px-2 py-0.5 bg-emerald-600 text-white text-[10px] font-semibold rounded">
                              QR Approval
                            </div>
                          )}
                          <div className="pt-2 mt-1.5 border-t border-slate-900/10 flex items-center justify-between text-[11px] font-mono-tabular">
                            {tbl.status === 'FREE' ? (
                              <span className="text-slate-500">PIN {tbl.tablePin}</span>
                            ) : (
                              <>
                                <span className="text-slate-600">{tbl.seatedMinutes || 1}m</span>
                                <span className="font-bold text-slate-900">{tbl.billPaisa ? formatPKR(tbl.billPaisa) : 'Active'}</span>
                              </>
                            )}
                          </div>
                        </button>
                        {sideChairs && <span className={`w-1.5 h-7 rounded-full shrink-0 ${chairBg}`} />}
                      </div>
                      <div className="flex items-center justify-center gap-2.5 mt-1">
                        {Array.from({ length: bottomChairs }).map((_, cIdx) => (
                          <span key={`db-${cIdx}`} className={`h-1.5 w-7 rounded-full ${chairBg}`} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {visibleTables.map((tbl) => {
                  const st = statusStyles(tbl.status);
                  const topChairs = tbl.seats >= 8 ? 3 : tbl.seats >= 6 ? 2 : tbl.seats >= 4 ? 2 : 1;
                  const bottomChairs = tbl.seats >= 8 ? 3 : tbl.seats >= 6 ? 2 : tbl.seats >= 4 ? 2 : 1;
                  const sideChairs = tbl.seats >= 6;
                  const chairBg =
                    tbl.status === 'FREE'
                      ? 'bg-emerald-200/80'
                      : tbl.status === 'OCCUPIED'
                      ? 'bg-blue-300/90'
                      : tbl.status === 'FOOD_READY'
                      ? 'bg-amber-300'
                      : 'bg-purple-300';
                  return (
                    <div key={tbl.id} className="flex flex-col items-center justify-center py-1">
                      <div className="flex items-center justify-center gap-3 mb-1.5">
                        {Array.from({ length: topChairs }).map((_, idx) => (
                          <span key={`t-${idx}`} className={`h-2 w-8 rounded-full ${chairBg}`} />
                        ))}
                      </div>

                      <div className="flex items-center justify-center gap-1.5 w-full">
                        {sideChairs && <span className={`w-2 h-8 rounded-full shrink-0 ${chairBg}`} />}

                        <button
                          type="button"
                          onClick={() => setSelectedTable(tbl)}
                          className={`flex-1 p-4 border-2 text-left flex flex-col justify-between min-h-[136px] transition-all duration-150 cursor-pointer shadow-xs hover:shadow-md ${
                            tbl.shape === 'round' ? 'rounded-3xl' : 'rounded-xl'
                          } ${st.card} hover:border-slate-900`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="text-lg font-extrabold text-slate-900 tracking-tight">{tbl.name}</span>
                              <p className="text-[11px] font-medium text-slate-500">
                                {tbl.zone} · {tbl.seats} seats
                              </p>
                            </div>
                            <span className={`text-[11px] font-bold uppercase tracking-wide ${st.text}`}>
                              {st.label}
                            </span>
                          </div>

                          {tbl.qrApprovalPending && (
                            <div className="my-1.5 px-2.5 py-1 bg-emerald-600 text-white text-[11px] font-semibold rounded-md">
                              QR Guest Waiting Approval
                            </div>
                          )}

                          <div className="pt-2.5 mt-2 border-t border-slate-900/10 flex items-center justify-between text-xs">
                            {tbl.status === 'FREE' ? (
                              <span className="text-slate-500 font-mono-tabular">PIN {tbl.tablePin}</span>
                            ) : (
                              <>
                                <span className="font-mono-tabular text-slate-600">
                                  {tbl.seatedMinutes || 1}m · {tbl.guestsCount || 2}p
                                </span>
                                <span className="font-bold text-slate-900 font-mono-tabular">
                                  {tbl.billPaisa ? formatPKR(tbl.billPaisa) : 'Active'}
                                </span>
                              </>
                            )}
                          </div>
                        </button>

                        {sideChairs && <span className={`w-2 h-8 rounded-full shrink-0 ${chairBg}`} />}
                      </div>

                      <div className="flex items-center justify-center gap-3 mt-1.5">
                        {Array.from({ length: bottomChairs }).map((_, idx) => (
                          <span key={`b-${idx}`} className={`h-2 w-8 rounded-full ${chairBg}`} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Hostess Waitlist & Reservations (Right Column - Screen 12) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4 h-fit">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setRightTab('WAITLIST')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  rightTab === 'WAITLIST' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Waitlist ({ctx.waitlist.filter((w) => w.status === 'WAITING').length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('RESERVATIONS')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  rightTab === 'RESERVATIONS' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Reservations ({ctx.reservations.filter((r) => r.status === 'CONFIRMED').length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setLobbyTvMode(true)}
              className="px-3 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Tv className="w-3.5 h-3.5" />
              <span>Lobby TV</span>
            </button>
          </div>

          {rightTab === 'WAITLIST' ? (
            <>
              <div className="space-y-2 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <input
                  type="text"
                  placeholder="Guest Name"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="0300-XXXXXXX"
                    value={guestPhone}
                    onChange={(e) => setGuestPhone(e.target.value)}
                    className="h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm"
                  />
                  <select
                    value={partySize}
                    onChange={(e) => setPartySize(Number(e.target.value))}
                    className="h-10 px-2.5 bg-white border border-slate-200 rounded-lg text-sm"
                  >
                    {[2, 4, 6, 8].map((n) => (
                      <option key={n} value={n}>Party of {n}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!guestName.trim()) return;
                    void waitlistAction({ action: 'ADD', guestName, phone: guestPhone, partySize });
                    setGuestName('');
                    setGuestPhone('');
                  }}
                  className="w-full min-h-[42px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add to Waitlist</span>
                </button>
              </div>

              <div className="divide-y divide-slate-100">
                {ctx.waitlist
                  .filter((w) => w.status === 'WAITING')
                  .map((w) => (
                    <div key={w.id} className="py-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{w.guestName}</p>
                          <p className="text-xs text-slate-500">
                            {w.phone} · Party {w.partySize} · {w.waitingMinutes}m wait
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void waitlistAction({ action: 'NOTIFY_WA', entryId: w.id })}
                          className={`flex-1 py-2 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                            w.notifiedViaWhatsApp
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                          }`}
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>{w.notifiedViaWhatsApp ? 'Notified ✓' : 'Notify WhatsApp'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void waitlistAction({
                              action: 'SEAT',
                              entryId: w.id,
                              tableId: freeTables[0]?.id,
                            })
                          }
                          className="px-3 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          Seat Now
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Book Table Reservation (Overlap Protected)</span>
                </p>
                {resError && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 font-medium flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{resError}</span>
                  </div>
                )}
                <select
                  value={resTableId}
                  onChange={(e) => setResTableId(e.target.value)}
                  className="w-full h-10 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
                >
                  {ctx.tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.zone} · {t.seats} seats)
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Guest Name"
                    value={resGuestName}
                    onChange={(e) => setResGuestName(e.target.value)}
                    className="h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs"
                  />
                  <input
                    type="text"
                    placeholder="0300-XXXXXXX"
                    value={resPhone}
                    onChange={(e) => setResPhone(e.target.value)}
                    className="h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="date"
                    value={resDate}
                    onChange={(e) => setResDate(e.target.value)}
                    className="h-10 px-2 bg-white border border-slate-200 rounded-lg text-xs font-mono-tabular"
                  />
                  <input
                    type="time"
                    value={resStart}
                    onChange={(e) => setResStart(e.target.value)}
                    className="h-10 px-2 bg-white border border-slate-200 rounded-lg text-xs font-mono-tabular"
                  />
                  <input
                    type="time"
                    value={resEnd}
                    onChange={(e) => setResEnd(e.target.value)}
                    className="h-10 px-2 bg-white border border-slate-200 rounded-lg text-xs font-mono-tabular"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    setResError(null);
                    const res = await fetch('/api/v1/floor/reservations', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        action: 'CREATE',
                        tableId: resTableId,
                        guestName: resGuestName,
                        phone: resPhone,
                        date: resDate,
                        startTime: resStart,
                        endTime: resEnd,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                      setResError(data.message || 'Reservation rejected');
                      return;
                    }
                    onRefresh(data);
                    setResGuestName('');
                    setResPhone('');
                  }}
                  className="w-full min-h-[42px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Confirm Reservation
                </button>
              </div>

              <div className="divide-y divide-slate-100">
                {ctx.reservations
                  .filter((r) => r.status === 'CONFIRMED')
                  .map((r) => (
                    <div key={r.id} className="py-3 space-y-2">
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {r.tableName} · {r.guestName}
                          </p>
                          <p className="text-xs text-slate-500 font-mono-tabular">
                            {r.date} · {r.startTime}–{r.endTime} · {r.partySize}p
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await fetch('/api/v1/floor/reservations', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'SEAT', reservationId: r.id }),
                            });
                            if (res.ok) onRefresh(await res.json());
                          }}
                          className="flex-1 py-1.5 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          Seat Table
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await fetch('/api/v1/floor/reservations', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'NO_SHOW', reservationId: r.id }),
                            });
                            if (res.ok) onRefresh(await res.json());
                          }}
                          className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          No-Show
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await fetch('/api/v1/floor/reservations', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'CANCEL', reservationId: r.id }),
                            });
                            if (res.ok) onRefresh(await res.json());
                          }}
                          className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Table Action Sheet Modal */}
      {selectedTable && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-end sm:items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Table {selectedTable.name} · {selectedTable.zone}
                </h3>
                <p className="text-xs text-slate-500">
                  Status: {selectedTable.status} · QR PIN: {selectedTable.tablePin}
                  {selectedTable.billPaisa ? ` · Bill: ${formatPKR(selectedTable.billPaisa)}` : ''}
                </p>
              </div>
              <button type="button" onClick={() => { setSelectedTable(null); setWaBillMsg(null); }} className="p-2 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            {waBillMsg && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 font-medium">
                {waBillMsg}
              </div>
            )}

            {selectedTable.qrApprovalPending && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between gap-3">
                <div className="text-xs text-emerald-900 font-medium">
                  Guest at {selectedTable.name} scanned Table QR and awaits approval
                </div>
                <button
                  type="button"
                  onClick={() => void tableAction(selectedTable.id, 'APPROVE_QR')}
                  className="px-3.5 py-2 bg-emerald-600 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Approve Table</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const id = selectedTable.id;
                  setSelectedTable(null);
                  onOpenTableInTill(id);
                }}
                className="min-h-[48px] px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Add Items on Till
              </button>
              <button
                type="button"
                onClick={() => void tableAction(selectedTable.id, 'FIRE_NEXT_COURSE')}
                className="min-h-[48px] px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <ChefHat className="w-4 h-4" />
                <span>Fire Course {(selectedTable.courseFired || 1) + 1}</span>
              </button>
              <button
                type="button"
                onClick={() => void tableAction(selectedTable.id, 'REQUEST_BILL')}
                className="min-h-[48px] px-4 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold rounded-lg cursor-pointer"
              >
                Request Bill
              </button>
              {selectedTable.status === 'FREE' ? (
                <button
                  type="button"
                  onClick={() =>
                    void tableAction(selectedTable.id, 'SEAT_WALKIN', undefined, {
                      guestsCount: selectedTable.seats,
                    })
                  }
                  className="min-h-[48px] px-4 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  Seat Walk-In ({selectedTable.seats}p)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void tableAction(selectedTable.id, 'ASSIGN_WAITER', undefined, {
                      waiterId: ctx.user?.id,
                      waiterName: ctx.user?.name || 'Floor Waiter',
                    })
                  }
                  className="min-h-[48px] px-4 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-900 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {selectedTable.assignedWaiterName
                    ? `Waiter: ${selectedTable.assignedWaiterName}`
                    : 'Assign Me as Waiter'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void tableAction(selectedTable.id, 'CLEAR_FREE')}
                className="min-h-[48px] px-4 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold rounded-lg cursor-pointer"
              >
                Clear Table Free
              </button>
              {selectedTable.status !== 'FREE' && onSplitTableInTill && (
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedTable.id;
                    setSelectedTable(null);
                    setWaBillMsg(null);
                    onSplitTableInTill(id);
                  }}
                  className="min-h-[46px] px-4 bg-blue-50 border border-blue-200 hover:bg-blue-100 text-blue-900 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Scissors className="w-4 h-4" />
                  <span>Split Check</span>
                </button>
              )}
              {selectedTable.status !== 'FREE' && (
                <button
                  type="button"
                  onClick={async () => {
                    setWaBillMsg(null);
                    const res = await fetch('/api/v1/comms/sendqon', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        recipient: `Table ${selectedTable.name}`,
                        template: 'BILL',
                        summary: `Table ${selectedTable.name} bill ${formatPKR(selectedTable.billPaisa || 0)} sent to guest WhatsApp`,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                      setWaBillMsg(data.message || 'Enable the Sendqon WhatsApp plugin in Modules & Plugins first.');
                      return;
                    }
                    if (data.context) onRefresh(data.context);
                    setWaBillMsg(`Bill (${formatPKR(selectedTable.billPaisa || 0)}) dispatched via Sendqon WhatsApp ✓`);
                  }}
                  className="min-h-[46px] px-4 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>Send Bill (WA)</span>
                </button>
              )}
            </div>

              <button
                type="button"
                onClick={() => {
                  setTableEditId(selectedTable.id);
                  setTableNameInput(selectedTable.name);
                  setTableZoneInput(selectedTable.zone);
                  setTableSeatsInput(selectedTable.seats);
                  setTableShapeInput(selectedTable.shape);
                  setSelectedTable(null);
                  setTableModalOpen(true);
                }}
                className="w-full py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
              >
                Edit Table Zone / Seats / Shape
              </button>

            {selectedTable.status !== 'FREE' && freeTables.length > 0 && (
              <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
                <select
                  value={moveTargetId}
                  onChange={(e) => setMoveTargetId(e.target.value)}
                  className="flex-1 h-10 px-3 border border-slate-200 rounded-lg text-sm"
                >
                  <option value="">Move order to free table...</option>
                  {freeTables.map((ft) => (
                    <option key={ft.id} value={ft.id}>{ft.name} ({ft.zone})</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!moveTargetId}
                  onClick={() => void tableAction(selectedTable.id, 'MOVE_TABLE', moveTargetId)}
                  className="px-4 h-10 bg-slate-900 disabled:opacity-40 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <MoveRight className="w-4 h-4" />
                  <span>Move</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Floor Table Modal */}
      {tableModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {tableEditId ? 'Edit Floor Table' : 'Add Floor Table'}
              </h3>
              <button type="button" onClick={() => setTableModalOpen(false)} className="p-1.5 hover:bg-slate-100 rounded-lg cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="text"
                placeholder="Table Name (e.g. T-9 or Gazebo 2)"
                value={tableNameInput}
                onChange={(e) => setTableNameInput(e.target.value)}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
              />
              <select
                value={tableZoneInput}
                onChange={(e) => setTableZoneInput(e.target.value as FloorTable['zone'])}
                className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs font-semibold"
              >
                <option value="Ground Floor">Ground Floor</option>
                <option value="Rooftop">Rooftop</option>
                <option value="Family Hall">Family Hall</option>
              </select>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Seats</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={tableSeatsInput}
                    onChange={(e) => setTableSeatsInput(Number(e.target.value))}
                    className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Shape</label>
                  <select
                    value={tableShapeInput}
                    onChange={(e) => setTableShapeInput(e.target.value as FloorTable['shape'])}
                    className="w-full h-10 px-2.5 border border-slate-300 rounded-lg text-xs font-semibold"
                  >
                    <option value="square">Square</option>
                    <option value="round">Round</option>
                    <option value="rect">Rectangle</option>
                  </select>
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/v1/floor/tables/save', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      id: tableEditId || undefined,
                      name: tableNameInput,
                      zone: tableZoneInput,
                      seats: tableSeatsInput,
                      shape: tableShapeInput,
                    }),
                  });
                  if (res.ok) {
                    onRefresh(await res.json());
                    setTableModalOpen(false);
                  }
                }}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Save Floor Layout
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
