import { useState } from 'react';
import { AdminLayout } from './AdminLayout';

export function AdminHiddenDemoPage() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const install = async (reset: boolean) => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const res = await fetch('/api/v1/onboarding/hidden-demo/install', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      setMsg('Hidden demo installed. Opening isolated testing workspace…');
      window.location.href = data.link && !data.link.includes('rektrs-sandbox') ? data.link : '/t/rektrs/pos';
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Hidden demo install failed.');
    } finally { setBusy(false); }
  };

  return (
    <AdminLayout title="Hidden Demo" subtitle="Master-admin only isolated testing workspace. Not linked anywhere public.">
      <div className="max-w-2xl rounded-2xl bg-white border border-[#101820]/10 p-6 space-y-4">
        <p className="text-sm text-[#475569]">Ye demo sirf Super Admin ke andar se khulta hai. Public site, login page aur POS par koi demo/sandbox entry nahi hai. Orders/payments production ledger ko affect nahi karte.</p>
        {err && <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{err}</div>}
        {msg && <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} onClick={() => void install(false)} className="min-h-[44px] px-5 py-2.5 rounded-lg bg-[#101820] text-[#C8F546] text-sm font-semibold disabled:opacity-50 cursor-pointer">{busy ? 'Opening…' : 'Install / Open Hidden Demo'}</button>
          <button disabled={busy} onClick={() => void install(true)} className="min-h-[44px] px-5 py-2.5 rounded-lg bg-white border border-[#101820]/15 text-sm font-semibold disabled:opacity-50 cursor-pointer">Reset & Open Fresh Demo</button>
        </div>
      </div>
    </AdminLayout>
  );
}
