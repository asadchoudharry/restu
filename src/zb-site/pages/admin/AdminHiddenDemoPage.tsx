import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from './AdminLayout';

interface DemoInfo {
  restaurantName: string;
  ownerEmail: string;
  ownerPassword: string | null;
  ownerPasswordNote: string;
  staffUsername: string;
  staffPassword: string;
  staffPin: string;
  managerPin: string;
  lastResetAt: string | null;
  nextResetAt: string | null;
  counts: Record<string, number> | null;
  tenantUrl: string;
}

function CredRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F7F8F3] px-3.5 py-2.5">
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">{label}</p>
        <p className="truncate font-mono text-sm font-semibold text-[#101820]">{value}</p>
      </div>
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          })
        }
        className="min-h-[36px] shrink-0 rounded-lg border border-[#101820]/15 bg-white px-3 py-1.5 text-xs font-bold cursor-pointer"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

export function AdminHiddenDemoPage() {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [demo, setDemo] = useState<DemoInfo | null>(null);

  const loadDemo = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/admin/demo/credentials', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.demo) throw new Error(data.message || 'Demo credentials are not seeded yet.');
      setDemo(data.demo);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load demo credentials.');
    }
  }, []);

  useEffect(() => {
    void loadDemo();
  }, [loadDemo]);

  const resetDemo = async () => {
    setBusy('reset');
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch('/api/v1/admin/demo/reset', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      setMsg('Demo restaurant reset to the complete full-access dataset. New staff credentials are shown below.');
      await loadDemo();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Demo reset failed.');
    } finally {
      setBusy(null);
    }
  };

  const installSandbox = async (reset: boolean) => {
    setBusy('sandbox');
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch('/api/v1/onboarding/hidden-demo/install', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      setMsg('Hidden training sandbox installed. Opening isolated workspace…');
      window.location.href = '/t/rektrs-sandbox/pos';
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Hidden sandbox install failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <AdminLayout
      title="Demo Restaurant"
      subtitle="Master-admin only. Full-access demo data, seeded credentials and automatic reset every 5 hours."
    >
      <div className="max-w-3xl space-y-5">
        {err && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {err}
          </div>
        )}
        {msg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {msg}
          </div>
        )}

        <section className="space-y-4 rounded-2xl border border-[#101820]/10 bg-white p-6">
          <div>
            <h2 className="text-base font-bold text-[#101820]">{demo?.restaurantName || 'Zill Bill Demo Restaurant'}</h2>
            <p className="mt-1 text-sm text-[#475569]">
              Every module and feature is ON for this demo. Recipes/BOM and menu pricing are separate datasets.
              Demo data resets automatically every 5 hours; production restaurants are never touched.
            </p>
            {demo && (
              <p className="mt-2 text-xs font-medium text-[#64748B]">
                Last reset: {demo.lastResetAt ? new Date(demo.lastResetAt).toLocaleString() : '—'} · Next reset:{' '}
                {demo.nextResetAt ? new Date(demo.nextResetAt).toLocaleString() : '—'}
              </p>
            )}
          </div>

          {demo ? (
            <div className="space-y-2">
              <CredRow label="Owner Email (Dashboard Login)" value={demo.ownerEmail} />
              {demo.ownerPassword ? (
                <CredRow label="Owner Password (Seeded Demo)" value={demo.ownerPassword} />
              ) : (
                <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-800">
                  {demo.ownerPasswordNote}
                </p>
              )}
              <CredRow label="Staff Username" value={demo.staffUsername} />
              <CredRow label="Staff Password" value={demo.staffPassword} />
              <CredRow label="Staff PIN (Cashier / Kitchen / Waiter)" value={demo.staffPin} />
              <CredRow label="Manager / Owner PIN" value={demo.managerPin} />
              <CredRow label="Demo Terminal Address" value={demo.tenantUrl} />
            </div>
          ) : (
            <p className="text-sm text-[#64748B]">Loading seeded demo credentials…</p>
          )}

          {demo?.counts && (
            <div className="flex flex-wrap gap-2">
              {Object.entries(demo.counts).map(([key, value]) => (
                <span key={key} className="rounded-lg bg-[#F7F8F3] px-2.5 py-1.5 text-[11px] font-bold text-[#475569]">
                  {key}: {value}
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <a
              href={demo?.tenantUrl || 'https://demo-restaurant.zillbill.com/pos'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center rounded-lg bg-[#101820] px-5 py-2.5 text-sm font-semibold text-[#C8F546]"
            >
              Open Demo Restaurant
            </a>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void resetDemo()}
              className="min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-5 py-2.5 text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {busy === 'reset' ? 'Resetting…' : 'Reset Demo Now'}
            </button>
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border border-[#101820]/10 bg-white p-6">
          <h2 className="text-base font-bold text-[#101820]">Hidden Training Sandbox</h2>
          <p className="text-sm text-[#475569]">
            Separate isolated training workspace for Super Admin testing. It is not linked anywhere public and
            does not affect production ledgers.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void installSandbox(false)}
              className="min-h-[44px] rounded-lg bg-[#101820] px-5 py-2.5 text-sm font-semibold text-[#C8F546] disabled:opacity-50 cursor-pointer"
            >
              {busy === 'sandbox' ? 'Opening…' : 'Install / Open Sandbox'}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void installSandbox(true)}
              className="min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-5 py-2.5 text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              Reset &amp; Open Fresh Sandbox
            </button>
          </div>
        </section>
      </div>
    </AdminLayout>
  );
}
