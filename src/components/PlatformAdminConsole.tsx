import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Globe,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Store,
} from 'lucide-react';
import type { CurrencyCode, SendqonMessage, SystemContextPayload } from '../types/rektrs.ts';
import { setActiveTenantHeader, setMemorySessionToken } from '../lib/firebase.ts';
import { EnterprisePlatformOpsPanel } from './EnterprisePlatformOpsPanel.tsx';

interface PlatformProps {
  ctx: SystemContextPayload;
  onContextUpdate: (next: SystemContextPayload) => void;
}

export const PlatformAdminConsole: React.FC<PlatformProps> = ({ ctx, onContextUpdate }) => {
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('PKR');
  const [packageTier, setPackageTier] = useState<'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE'>('GROWTH');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [consoleView, setConsoleView] = useState<'TENANTS' | 'ENTERPRISE_OPS'>('TENANTS');

  const tenants = ctx.tenants || [];
  const totalMrrPkr = useMemo(
    () => tenants.filter((t) => t.status === 'ACTIVE').reduce((s, t) => s + t.monthlyMrrPkr, 0),
    [tenants]
  );

  const provisionTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter the restaurant name.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/platform/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, currency, packageTier }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Could not provision tenant.');
        return;
      }
      onContextUpdate(data.context);
      setName('');
      setNotice(`Provisioned isolated tenant "${data.tenant.name}" (${data.tenant.currency} · ${data.tenant.packageTier}).`);
    } finally {
      setBusy(false);
    }
  };

  const switchTenant = async (tenantId: string) => {
    setBusy(true);
    setError(null);
    try {
      setActiveTenantHeader(tenantId);
      const res = await fetch('/api/v1/platform/switch-tenant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Could not switch workspace.');
        return;
      }
      if (data.sessionToken) setMemorySessionToken(data.sessionToken);
      onContextUpdate(data.context);
      setNotice(`Switched live workspace to ${data.context.tenantName}.`);
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async (tenantId: string, nextStatus: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED') => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/platform/tenants/${tenantId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Could not update tenant status.');
        return;
      }
      onContextUpdate(data.context);
      setNotice(`Tenant status updated to ${nextStatus}.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-extrabold text-slate-900">
          Platform Settings
        </h2>
        <p className="text-xs text-slate-500">
          Provision isolated restaurant tenants, meter module subscription revenue, and switch active tenant workspaces live.
        </p>
      </div>

      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        <button
          type="button"
          onClick={() => setConsoleView('TENANTS')}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
            consoleView === 'TENANTS' ? 'bg-[#101820] text-[#C8F546]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Tenants & Provisioning
        </button>
        <button
          type="button"
          onClick={() => setConsoleView('ENTERPRISE_OPS')}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition ${
            consoleView === 'ENTERPRISE_OPS' ? 'bg-[#101820] text-[#C8F546]' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Enterprise Platform Operations
        </button>
      </div>

      {consoleView === 'ENTERPRISE_OPS' ? (
        <EnterprisePlatformOpsPanel />
      ) : (
        <>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-bold uppercase text-slate-500">Provisioned Tenants</div>
          <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-slate-900">{tenants.length}</div>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
          <div className="text-[11px] font-bold uppercase text-emerald-700">Combined Monthly MRR</div>
          <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-emerald-900">
            Rs {totalMrrPkr.toLocaleString()}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-[11px] font-bold uppercase text-slate-500">Active Workspace</div>
          <div className="mt-1 truncate text-base font-extrabold text-slate-900">
            {ctx.tenantName || ctx.branchName}
          </div>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700">
          {error}
        </div>
      )}

      {/* Provision New Tenant Form */}
      <form
        onSubmit={provisionTenant}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
      >
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-600" />
          <h3 className="font-display text-sm font-extrabold text-slate-900">Provision New Isolated Tenant</h3>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Restaurant Brand (e.g. Islamabad Tikka House)"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium outline-none focus:border-emerald-500 focus:bg-white lg:col-span-2"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2.5 text-xs font-bold"
            >
              <option value="PKR">PKR</option>
              <option value="SAR">SAR</option>
              <option value="AED">AED</option>
              <option value="KWD">KWD</option>
            </select>
            <select
              value={packageTier}
              onChange={(e) => setPackageTier(e.target.value as typeof packageTier)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2.5 text-xs font-bold"
            >
              <option value="STARTER">Starter</option>
              <option value="GROWTH">Growth</option>
              <option value="SCALE">Scale</option>
              <option value="ENTERPRISE">Enterprise</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>Provision Tenant</span>
          </button>
        </div>
      </form>

      {/* Tenant Directory */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {tenants.map((t) => {
          const isCurrent = t.id === ctx.tenantId;
          return (
            <div
              key={t.id}
              className={`rounded-2xl border p-4 transition ${
                isCurrent ? 'border-emerald-400 bg-emerald-50/40 ring-1 ring-emerald-400' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="font-display text-sm font-extrabold text-slate-900">{t.name}</div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1">
                        <Store className="h-3 w-3" /> {t.branchName}
                      </span>
                      <span>·</span>
                      <span className="flex items-center gap-1 font-mono font-bold">
                        <Globe className="h-3 w-3" /> {t.currency}
                      </span>
                    </div>
                  </div>
                </div>
                <span
                  className={`rounded-lg px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                    t.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {t.status}
                </span>
              </div>

              <div className="mt-3 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
                <span className="font-semibold text-slate-600">Tier: {t.packageTier}</span>
                <span className="font-mono font-extrabold tabular-nums text-slate-900">
                  Rs {t.monthlyMrrPkr.toLocaleString()}/mo
                </span>
              </div>

              <div className="mt-3 flex items-center gap-2">
                {isCurrent ? (
                  <div className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-extrabold text-white">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Active Workspace</span>
                  </div>
                ) : (
                  <button
                    disabled={busy || t.status === 'SUSPENDED'}
                    onClick={() => void switchTenant(t.id)}
                    className="flex-1 rounded-xl bg-slate-900 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40"
                  >
                    Switch Workspace
                  </button>
                )}
                {t.id !== 'rektrs-flagship' && (
                  <button
                    disabled={busy}
                    onClick={() => void toggleStatus(t.id, t.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE')}
                    className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                      t.status === 'ACTIVE'
                        ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    }`}
                  >
                    {t.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
        </>
      )}
    </div>
  );
};

export const SendqonOutboxPanel: React.FC<{
  ctx: SystemContextPayload;
  onContextUpdate: (next: SystemContextPayload) => void;
}> = ({ ctx, onContextUpdate }) => {
  const [filter, setFilter] = useState<string>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncedOutbox, setSyncedOutbox] = useState<SendqonMessage[] | null>(null);
  const [syncing, setSyncing] = useState(false);

  const syncOutbox = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/v1/sendqon/outbox');
      if (res.ok) {
        const data = (await res.json()) as { outbox?: SendqonMessage[] };
        if (Array.isArray(data.outbox)) {
          setSyncedOutbox(data.outbox);
        }
      }
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void syncOutbox();
  }, [syncOutbox, ctx.sendqonOutbox?.length]);

  const outbox: SendqonMessage[] = syncedOutbox ?? ctx.sendqonOutbox ?? [];
  const filtered = useMemo(
    () => (filter === 'ALL' ? outbox : outbox.filter((m) => m.category === filter)),
    [outbox, filter]
  );

  const resendMessage = async (messageId: string) => {
    setBusyId(messageId);
    try {
      const res = await fetch('/api/v1/sendqon/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId }),
      });
      if (res.ok) {
        const nextCtx = (await res.json()) as SystemContextPayload;
        setSyncedOutbox(nextCtx.sendqonOutbox || null);
        onContextUpdate(nextCtx);
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-extrabold text-slate-900">
            Sendqon WhatsApp & SMS Outbox (P-07)
          </h2>
          <p className="text-xs text-slate-500">
            Every automated receipt, waitlist ping, rider map pin, recovery voucher, and Gemini WhatsApp reply.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void syncOutbox()}
            disabled={syncing}
            className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>Sync Outbox</span>
          </button>
          {['ALL', 'RECEIPT', 'WAITLIST', 'RIDER_PIN', 'AI_BOT', 'REVIEW', 'PAYSLIP', 'UDHAAR'].map(
            (cat) => (
              <button
                key={cat}
                onClick={() => setFilter(cat)}
                className={`rounded-xl px-3 py-1.5 text-[11px] font-bold transition ${
                  filter === cat ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-600'
                }`}
              >
                {cat.replace('_', ' ')}
              </button>
            )
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          <MessageSquare className="mx-auto h-7 w-7 text-slate-300" />
          <p className="mt-2 font-semibold">
            No Sendqon WhatsApp dispatches logged in this category yet. Trigger a Waitlist alert, Rider dispatch, or Gemini WhatsApp reply to see live entries here.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((msg) => (
            <div
              key={msg.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                    {msg.category}
                  </span>
                  <span className="text-xs font-extrabold text-slate-900">{msg.recipientName}</span>
                  <span className="font-mono text-[11px] text-slate-500">{msg.recipientPhone}</span>
                  <span className="text-[10px] text-slate-400">
                    {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <p className="text-xs text-slate-700">{msg.messageBody}</p>
                {msg.visualChart && (() => {
                  const vc = msg.visualChart;
                  const totalPaisa = Math.max(1, vc.cashPaisa + vc.digitalPaisa);
                  const cashPct = Math.round((vc.cashPaisa / totalPaisa) * 100);
                  const digitalPct = 100 - cashPct;
                  const maxItemPaisa = Math.max(1, ...vc.topItems.map((i) => i.salesPaisa));
                  return (
                    <div className="mt-2.5 max-w-lg rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900">{vc.title}</div>
                          <div className="text-[11px] text-slate-500">{vc.subtitle}</div>
                        </div>
                        <div className="text-xs font-extrabold text-emerald-700 font-mono-tabular">
                          {vc.ordersCount} orders
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-semibold font-mono-tabular">
                          <span className="text-emerald-700">
                            Cash {cashPct}% ({Math.round(vc.cashPaisa / 100).toLocaleString()} {ctx.currency})
                          </span>
                          <span className="text-sky-700">
                            Digital {digitalPct}% ({Math.round(vc.digitalPaisa / 100).toLocaleString()} {ctx.currency})
                          </span>
                        </div>
                        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className="bg-emerald-500 transition-all"
                            style={{ width: `${cashPct}%` }}
                          />
                          <div
                            className="bg-sky-500 transition-all"
                            style={{ width: `${digitalPct}%` }}
                          />
                        </div>
                      </div>

                      {vc.topItems.length > 0 && (
                        <div className="space-y-1.5 border-t border-slate-200 pt-2">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Top Selling Items
                          </div>
                          {vc.topItems.map((item) => {
                            const widthPct = Math.max(8, Math.round((item.salesPaisa / maxItemPaisa) * 100));
                            return (
                              <div key={item.name} className="space-y-0.5">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="truncate font-medium text-slate-700">
                                    {item.name} ×{item.qty}
                                  </span>
                                  <span className="font-mono-tabular font-semibold text-slate-900">
                                    {Math.round(item.salesPaisa / 100).toLocaleString()} {ctx.currency}
                                  </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                                  <div
                                    className="h-full rounded-full bg-slate-800"
                                    style={{ width: `${widthPct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                  {msg.status === 'FAILED' ? (
                    <ShieldAlert className="h-3.5 w-3.5 text-rose-500" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>{msg.status}</span>
                </span>
                <button
                  disabled={busyId === msg.id}
                  onClick={() => void resendMessage(msg.id)}
                  className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busyId === msg.id ? 'animate-spin' : ''}`} />
                  <span>Resend</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
