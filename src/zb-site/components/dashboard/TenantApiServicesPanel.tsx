import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, Layers, Plus, Trash2 } from 'lucide-react';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

interface ApiServiceEntry {
  id: string;
  name: string;
  endpoint: string;
  status: 'LIVE' | 'DEGRADED';
  category: string;
  uiPath: string;
  description: string;
}

interface TenantApiKeyItem {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  active: boolean;
}

const ALL_SCOPES = ['orders:read', 'orders:write', 'menu:read', 'menu:write', 'inventory:read', 'webhooks:manage'];

export function TenantApiServicesPanel() {
  const { toast } = useFeedback();
  const [services, setServices] = useState<ApiServiceEntry[]>([]);
  const [apiKeys, setApiKeys] = useState<TenantApiKeyItem[]>([]);
  const [keyName, setKeyName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['orders:read', 'menu:read']);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    const [svcRes, keyRes] = await Promise.all([
      fetch('/api/v1/tenant-portal/service-catalog', { credentials: 'include' }),
      fetch('/api/v1/tenant-portal/api-keys', { credentials: 'include' }),
    ]);
    if (svcRes.ok) {
      const d = await svcRes.json();
      setServices(d.services || []);
    }
    if (keyRes.ok) {
      const d = await keyRes.json();
      setApiKeys(d.apiKeys || []);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyName.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/v1/tenant-portal/api-keys', {
        credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: keyName.trim(), scopes: selectedScopes }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.message || 'Could not issue API key');
        return;
      }
      setRevealedKey(data.plaintextKey);
      setKeyName('');
      toast.success('Scoped API key generated! Copy it now — it will not be shown again.');
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (id: string, name: string) => {
    const res = await fetch(`/api/v1/tenant-portal/api-keys/${id}`, { credentials: 'include', method: 'DELETE' });
    if (res.ok) {
      toast.success(`Revoked API key "${name}".`);
      await loadData();
    }
  };

  return (
    <div className="space-y-6">
      {/* Live API Service Catalog (100% API-to-Frontend Parity) */}
      <div className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#101820] flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-700" />
              Active Restaurant OS API Services ({services.length} Live Endpoints)
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Every backend capability available to your tenant is directly wired to a live frontend workspace below.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {services.map((svc) => (
            <div key={svc.id} className="p-4 rounded-xl border border-[#101820]/10 bg-[#F7F8F3]/60 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                  {svc.category}
                </span>
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                  ● {svc.status}
                </span>
              </div>
              <h4 className="text-xs font-bold text-[#101820]">{svc.name}</h4>
              <p className="text-[11px] text-[#475569] leading-relaxed">{svc.description}</p>
              <div className="pt-1 flex items-center justify-between gap-2 border-t border-[#101820]/8">
                <code className="text-[10px] font-mono text-[#64748B] truncate">{svc.endpoint}</code>
                <a
                  href={svc.uiPath}
                  className="text-[11px] font-bold text-[#101820] hover:text-emerald-700 inline-flex items-center gap-1 shrink-0"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Scoped Tenant API Keys */}
      <div className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[#101820] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-600" />
            Scoped API Keys (ERP / Accounting / Custom Storefront)
          </h3>
          <p className="text-xs text-[#64748B] mt-0.5">
            Keys are SHA-256 hashed at rest. Plaintext secret is shown once upon creation.
          </p>
        </div>

        <form onSubmit={handleCreateKey} className="space-y-3 p-4 rounded-xl bg-[#F7F8F3] border border-[#101820]/10">
          <div className="flex flex-wrap gap-2">
            <input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="Key Label (e.g. Custom Mobile App / Accounting Sync)"
              className="flex-1 min-w-[220px] h-9 px-3 rounded-lg bg-white border border-[#101820]/15 text-xs"
              required
            />
            <button
              type="submit"
              disabled={busy}
              className="h-9 px-4 rounded-lg bg-[#101820] hover:bg-[#1E293B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Generate Key
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_SCOPES.map((sc) => {
              const checked = selectedScopes.includes(sc);
              return (
                <label
                  key={sc}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono cursor-pointer border ${
                    checked
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-800 font-semibold'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    className="mr-1.5"
                    onChange={() =>
                      setSelectedScopes((prev) =>
                        prev.includes(sc) ? prev.filter((x) => x !== sc) : [...prev, sc]
                      )
                    }
                  />
                  {sc}
                </label>
              );
            })}
          </div>
        </form>

        {revealedKey && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <p className="font-bold text-amber-950">Copy your new API key now (shown only once):</p>
              <code className="font-mono text-amber-900 break-all">{revealedKey}</code>
            </div>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(revealedKey);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="px-3 py-1.5 rounded-lg bg-amber-900 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Key'}
            </button>
          </div>
        )}

        <div className="space-y-2">
          {apiKeys.length === 0 ? (
            <p className="text-xs text-[#64748B]">No active API keys issued yet.</p>
          ) : (
            apiKeys.map((k) => (
              <div
                key={k.id}
                className="p-3 rounded-xl border border-[#101820]/10 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div>
                  <p className="font-bold text-[#101820]">
                    {k.name} <code className="ml-1.5 font-mono text-indigo-700">{k.prefix}</code>
                  </p>
                  <p className="text-[11px] text-[#64748B]">
                    Scopes: {k.scopes.join(', ')} · Created {new Date(k.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevoke(k.id, k.name)}
                  className="px-2.5 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Revoke
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
