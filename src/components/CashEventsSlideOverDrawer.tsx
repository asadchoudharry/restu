import React, { useRef, useState } from 'react';
import { Banknote, Delete, KeyRound, Lock, ShieldAlert, X } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { hardwareHub } from '../lib/hardware-hub.ts';
import { formatPKR } from '../utils/money.ts';

type DrawerTab = 'PAY_IN' | 'PAY_OUT' | 'NO_SALE';

const REASON_CHIPS: Record<DrawerTab, Array<{ code: string; label: string }>> = {
  PAY_IN: [
    { code: 'FLOAT_TOPUP', label: 'Opening Float Top-Up' },
    { code: 'CHANGE_REPLENISHMENT', label: 'Small Notes / Change' },
    { code: 'OWNER_DEPOSIT', label: 'Owner Safe Deposit' },
    { code: 'RIDER_FLOAT_RETURN', label: 'Rider Float Return' },
  ],
  PAY_OUT: [
    { code: 'GENERAL_EXPENSE', label: 'General Expense' },
    { code: 'RIDER_FLOAT_ISSUE', label: 'Rider Float Issue (daily)' },
    { code: 'MANDI_QUICK_BUY', label: 'Mandi Quick Purchase' },
    { code: 'ICE_AND_GAS', label: 'Ice / Gas / Diesel' },
    { code: 'UTILITY_PETTY', label: 'Utility / Petty Repair' },
    { code: 'CLEANING_SUPPLIES', label: 'Cleaning & Packaging' },
    { code: 'SAFE_DROP', label: 'Mid-Shift Safe Drop' },
  ],
  NO_SALE: [
    { code: 'MAKE_CHANGE', label: 'Make Change for Guest' },
    { code: 'PRINTER_PAPER_CHECK', label: 'Check Drawer / Roll' },
    { code: 'MANAGER_SPOT_AUDIT', label: 'Manager Spot Audit' },
    { code: 'CUSTOMER_DISPUTE_VERIFY', label: 'Verify Note / Dispute' },
  ],
};

interface CashEventsSlideOverDrawerProps {
  ctx: SystemContextPayload;
  open: boolean;
  onClose: () => void;
  onRefresh: (next: SystemContextPayload) => void;
  onNotify: (kind: 'ok' | 'err', msg: string) => void;
}

export const CashEventsSlideOverDrawer: React.FC<CashEventsSlideOverDrawerProps> = ({
  ctx,
  open,
  onClose,
  onRefresh,
  onNotify,
}) => {
  const [tab, setTab] = useState<DrawerTab>('PAY_OUT');
  const [amountPkr, setAmountPkr] = useState('');
  const [reasonCode, setReasonCode] = useState('GENERAL_EXPENSE');
  const [managerPin, setManagerPin] = useState('');
  const [pinFocus, setPinFocus] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [riderId, setRiderId] = useState('');

  if (!open) return null;

  const isPrivileged =
    ctx.user?.role === 'OWNER' || ctx.user?.role === 'MANAGER' || ctx.user?.role === 'PLATFORM_ADMIN';
  const amountPaisa = Math.round((Number(amountPkr) || 0) * 100);
  const requiresPin = !isPrivileged && (tab === 'NO_SALE' || (tab === 'PAY_OUT' && amountPaisa >= 200000));

  const switchTab = (next: DrawerTab) => {
    setTab(next);
    setReasonCode(REASON_CHIPS[next][0].code);
    setPinFocus(next === 'NO_SALE' && !isPrivileged);
  };

  const handleKeyPress = (key: string) => {
    if (pinFocus) {
      setManagerPin((prev) => (prev.length < 6 ? `${prev}${key}` : prev));
    } else {
      setAmountPkr((prev) => {
        const next = `${prev}${key}`;
        return next.length <= 7 ? next : prev;
      });
    }
  };

  const handleBackspace = () => {
    if (pinFocus) {
      setManagerPin((prev) => prev.slice(0, -1));
    } else {
      setAmountPkr((prev) => prev.slice(0, -1));
    }
  };

  const handleExecute = async () => {
    // Double click guard: one cash event only, synchronously.
    if (submittingRef.current) return;
    if ((reasonCode === 'RIDER_FLOAT_ISSUE' || reasonCode === 'RIDER_FLOAT_RETURN') && !riderId) {
      onNotify('err', 'Select the rider first.');
      return;
    }
    if (tab !== 'NO_SALE' && amountPaisa <= 0) {
      onNotify('err', 'Enter a positive PKR amount on the keypad.');
      return;
    }
    if (requiresPin && !managerPin.trim()) {
      setPinFocus(true);
      onNotify('err', 'Manager PIN override is required for this cash drawer operation.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const endpoint = tab === 'NO_SALE' ? '/api/v1/shifts/no-sale' : '/api/v1/shifts/cash-event';
      const payload =
        tab === 'NO_SALE'
          ? { reasonCode, managerPin: managerPin || undefined }
          : { type: tab, amountPaisa, reasonCode, managerPin: managerPin || undefined, riderId: riderId || undefined, idempotencyKey: `ce-${tab}-${reasonCode}-${riderId || 'till'}-${amountPaisa}-${Math.floor(Date.now() / 10000)}` };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify('err', data.message || 'Cash event rejected.');
        return;
      }

      const kickRes = await hardwareHub.kickCashDrawer({
        reason: `${tab}: ${REASON_CHIPS[tab].find((r) => r.code === reasonCode)?.label || reasonCode}`,
      });
      onRefresh(data);
      setAmountPkr('');
      setManagerPin('');
      onNotify(
        'ok',
        tab === 'NO_SALE'
          ? `Drawer kicked (${kickRes.transport}) — camera bookmark logged`
          : `${tab === 'PAY_IN' ? 'Pay-In' : 'Pay-Out'} ${formatPKR(amountPaisa)} logged & drawer kicked (${kickRes.transport})`
      );
      onClose();
    } catch {
      onNotify('err', 'Network error saving cash event.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
      <div className="w-full max-w-md bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-[#F8F9FB]">
          <div>
            <h2 className="text-base font-bold text-slate-900">Cash Drawer Events</h2>
            <p className="text-xs text-slate-500">
              Shift #{ctx.shift?.shiftNumber ?? '—'} · Audited with M-08 CCTV bookmark
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cash events drawer"
            className="w-9 h-9 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Control */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'PAY_IN', label: 'Pay-In' },
                { id: 'PAY_OUT', label: 'Pay-Out' },
                { id: 'NO_SALE', label: 'No-Sale Kick' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`min-h-[40px] rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  tab === item.id
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Amount Display (Hidden for No-Sale) */}
        {((tab === 'PAY_IN' && reasonCode === 'RIDER_FLOAT_RETURN') || (tab === 'PAY_OUT' && reasonCode === 'RIDER_FLOAT_ISSUE')) && (
          <div className="px-5 pt-4">
            <label className="block text-xs font-semibold text-slate-700 mb-1">{reasonCode === 'RIDER_FLOAT_ISSUE' ? 'Rider receiving float cash' : 'Rider returning float'}</label>
            <select
              value={riderId}
              onChange={(e) => setRiderId(e.target.value)}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="">Select rider…</option>
              {(ctx.riders || []).filter((r) => reasonCode === 'RIDER_FLOAT_ISSUE' || r.openingFloatPaisa > 0).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} — float {formatPKR(r.openingFloatPaisa)}
                </option>
              ))}
            </select>
          </div>
        )}

          {tab !== 'NO_SALE' && (
            <div
              onClick={() => setPinFocus(false)}
              className={`p-3.5 rounded-lg border cursor-pointer transition-colors ${
                !pinFocus ? 'border-indigo-600 bg-indigo-50/30' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span>Amount ({ctx.currency})</span>
                <span className="font-mono-tabular">Tap keypad below</span>
              </div>
              <div className="text-2xl font-bold text-slate-900 font-mono-tabular text-right">
                {formatPKR(amountPaisa)}
              </div>
              <div className="grid grid-cols-4 gap-1.5 mt-2.5">
                {[500, 1000, 2000, 5000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPinFocus(false);
                      setAmountPkr(String(v));
                    }}
                    className="h-9 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold font-mono-tabular text-slate-800 cursor-pointer"
                  >
                    +{v.toLocaleString()}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Structured Reason Chips */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">Structured Reason Code (Required)</p>
            <div className="grid grid-cols-2 gap-2">
              {REASON_CHIPS[tab].map((chip) => {
                const active = reasonCode === chip.code;
                return (
                  <button
                    key={chip.code}
                    type="button"
                    onClick={() => setReasonCode(chip.code)}
                    className={`min-h-[44px] px-3 py-2 rounded-lg border text-left text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-700 text-white border-indigo-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Manager PIN Override Pad */}
          <div
            onClick={() => setPinFocus(true)}
            className={`p-3.5 rounded-lg border cursor-pointer transition-colors ${
              pinFocus
                ? 'border-indigo-600 bg-indigo-50/30'
                : requiresPin
                ? 'border-amber-300 bg-amber-50/60'
                : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                {requiresPin ? <Lock className="w-3.5 h-3.5 text-amber-700" /> : <KeyRound className="w-3.5 h-3.5 text-slate-500" />}
                <span>{requiresPin ? 'Manager PIN Override Required' : 'Manager PIN (Optional — Privileged Session)'}</span>
              </span>
              <span className="text-xs font-mono-tabular font-bold tracking-widest text-slate-900">
                {managerPin ? '•'.repeat(managerPin.length) : '—'}
              </span>
            </div>
            {tab === 'NO_SALE' && (
              <p className="text-[11px] text-amber-800 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>Emits drawer.opened_no_sale event &amp; NVR CCTV bookmark.</span>
              </p>
            )}
          </div>

          {/* Tactile PKR / PIN Numpad (48px targets) */}
          <div className="grid grid-cols-3 gap-2">
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0'].map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => handleKeyPress(key)}
                className="min-h-[48px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 text-base font-bold font-mono-tabular text-slate-900 cursor-pointer"
              >
                {key}
              </button>
            ))}
            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Backspace"
              className="min-h-[48px] rounded-lg border border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
            >
              <Delete className="w-4 h-4" />
            </button>
          </div>

          {/* Recent Shift Cash Events */}
          {ctx.shift && ctx.shift.cashEvents.length > 0 && (
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <p className="text-xs font-semibold text-slate-600">
                Shift #{ctx.shift.shiftNumber} Logged Events ({ctx.shift.cashEvents.length})
              </p>
              <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                {ctx.shift.cashEvents.slice(0, 6).map((ev) => (
                  <div key={ev.id} className="py-2 flex items-center justify-between text-xs gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{ev.reason}</p>
                      <p className="text-[11px] text-slate-500">
                        {ev.type} · {ev.authorizedBy || ev.createdBy}
                        {ev.cctvBookmarkId ? ` · ${ev.cctvBookmarkId}` : ''}
                      </p>
                    </div>
                    <span
                      className={`font-mono-tabular font-bold shrink-0 ${
                        ev.type === 'PAY_IN'
                          ? 'text-emerald-700'
                          : ev.type === 'NO_SALE'
                          ? 'text-amber-700'
                          : 'text-red-700'
                      }`}
                    >
                      {ev.type === 'NO_SALE' ? 'NO SALE' : `${ev.type === 'PAY_IN' ? '+' : '-'}${formatPKR(ev.amountPaisa)}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer CTA */}
        <div className="p-4 border-t border-slate-200 bg-[#F8F9FB]">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleExecute()}
            className={`w-full min-h-[48px] rounded-lg font-semibold text-sm text-white flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 ${
              tab === 'NO_SALE'
                ? 'bg-amber-700 hover:bg-amber-800'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            <Banknote className="w-4 h-4" />
            <span>{submitting ? 'Executing...' : 'Execute & Kick Drawer'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
