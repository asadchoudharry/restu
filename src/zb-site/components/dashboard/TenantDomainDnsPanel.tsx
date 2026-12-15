import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

interface CustomDomainItem {
  id: string;
  domain: string;
  cnameHost: string;
  cnameTarget: string;
  aRecordTarget?: string;
  txtHost: string;
  txtValue: string;
  cnameVerified: boolean;
  txtVerified: boolean;
  status: 'PENDING_DNS' | 'VERIFIED';
  sslStatus: 'PENDING_DNS' | 'PROVISIONING' | 'ACTIVE_AUTO_TLS';
  lastCheckedAt?: string;
  lastError?: string;
}

export function TenantDomainDnsPanel({ tenantSlug }: { tenantSlug: string }) {
  const { toast } = useFeedback();
  const [defaultSubdomain, setDefaultSubdomain] = useState(`${tenantSlug}.zillbill.com`);
  const [domains, setDomains] = useState<CustomDomainItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [newDomain, setNewDomain] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadDomains = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/tenant-portal/domains', { credentials: 'include' });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || `Domains could not load (${res.status}). Sign in again.`); }
      setLoadError(null);
      if (res.ok) {
        const data = await res.json();
        setDefaultSubdomain(data.defaultSubdomain || `${tenantSlug}.zillbill.com`);
        setDomains(data.customDomains || []);
      }
    } catch (err) { setLoadError(err instanceof Error ? err.message : 'Domains could not load.'); } finally {
      setLoading(false);
    }
  }, [tenantSlug]);

  useEffect(() => {
    void loadDomains();
  }, [loadDomains]);

  const copyValue = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success(`${label} copied.`);
      setTimeout(() => setCopiedKey((p) => (p === key ? null : p)), 1800);
    } catch {
      toast.error('Clipboard blocked.');
    }
  };

  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomain.trim()) return;
    setBusyId('add');
    try {
      const res = await fetch('/api/v1/tenant-portal/domains', {
        credentials: 'include', method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: newDomain.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.message || 'Could not add domain');
        return;
      }
      setDomains(data.customDomains || []);
      setNewDomain('');
      toast.success(`Added ${data.domain.domain}. Configure the CNAME & TXT records below.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleVerify = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/v1/tenant-portal/domains/${id}/verify`, { credentials: 'include', method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.message || 'DNS verification failed');
        return;
      }
      setDomains(data.customDomains || []);
      if (data.domain?.status === 'VERIFIED') {
        toast.success(`${data.domain.domain} DNS verified. SSL provisioning has started.`);
      } else {
        toast.error(data.dnsResult?.errorNote || 'DNS records not detected yet. Wait for propagation and retry.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string, domainName: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/v1/tenant-portal/domains/${id}`, { credentials: 'include', method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        setDomains(data.customDomains || []);
        toast.success(`Removed ${domainName}.`);
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {loadError && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3"><span>{loadError}</span><button type="button" onClick={() => void loadDomains()} className="px-3 py-1.5 rounded-lg bg-white border border-red-200 font-semibold cursor-pointer">Retry</button></div>}
      {/* Default Zill Bill Subdomain */}
      <div className="rounded-2xl bg-white border border-[#101820]/12 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#64748B]">Default Managed Subdomain</p>
            <p className="text-base font-bold text-[#101820] font-mono">{defaultSubdomain}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold">
            <Lock className="w-3.5 h-3.5" />
            SSL Active (Auto-TLS)
          </span>
          <button
            type="button"
            onClick={() => void copyValue('default-sub', `https://${defaultSubdomain}`, 'Subdomain URL')}
            className="px-3 py-1.5 rounded-lg border border-[#101820]/15 text-xs font-semibold text-[#101820] hover:bg-[#F7F8F3] inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedKey === 'default-sub' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            Copy URL
          </button>
        </div>
      </div>

      {/* Add Custom Domain Form */}
      <form onSubmit={handleAddDomain} className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-3">
        <div>
          <h3 className="text-sm font-bold text-[#101820]">Connect a Custom Domain (White-Label POS &amp; Ordering)</h3>
          <p className="text-xs text-[#64748B] mt-0.5">
            Use a subdomain (e.g. <code className="font-mono">order.yourbrand.pk</code>) — apex/root domains cannot use a CNAME at most DNS providers. Add the TXT record plus either the CNAME (subdomain) or A record (apex/root) shown below, then press Verify.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <input
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            placeholder="e.g. order.myrestaurant.pk"
            className="flex-1 min-w-[240px] h-10 px-3.5 rounded-lg border border-[#101820]/20 text-sm text-[#101820]"
            required
          />
          <button
            type="submit"
            disabled={busyId === 'add'}
            className="h-10 px-4 rounded-lg bg-[#101820] hover:bg-[#1E293B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Add Custom Domain
          </button>
        </div>
      </form>

      {/* Domain List & DNS Records */}
      <div className="space-y-3">
        {loading ? (
          <div className="rounded-2xl bg-white border border-[#101820]/12 p-6 text-xs text-[#64748B]">
            Loading DNS records...
          </div>
        ) : domains.length === 0 ? (
          <div className="rounded-2xl bg-white border border-dashed border-[#101820]/20 p-6 text-center text-xs text-[#64748B]">
            No custom domains added yet. Add a domain above to generate your CNAME &amp; TXT verification records.
          </div>
        ) : (
          domains.map((dom) => (
            <div key={dom.id} className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-base font-bold text-[#101820] font-mono">{dom.domain}</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        dom.status === 'VERIFIED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {dom.status === 'VERIFIED' ? 'DNS Verified' : 'Pending DNS'}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 ${
                        dom.sslStatus === 'ACTIVE_AUTO_TLS'
                          ? 'bg-indigo-50 text-indigo-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      SSL: {dom.sslStatus === 'ACTIVE_AUTO_TLS' ? 'Active Auto-TLS' : 'Awaiting DNS'}
                    </span>
                  </div>
                  {dom.lastCheckedAt && (
                    <p className="text-[11px] text-[#64748B] mt-1">
                      Last checked: {new Date(dom.lastCheckedAt).toLocaleString()}
                      {dom.lastError ? ` · ${dom.lastError}` : ''}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === dom.id}
                    onClick={() => void handleVerify(dom.id)}
                    className="px-3.5 py-2 rounded-lg bg-[#C8F546] hover:bg-[#D4FA63] text-[#101820] border border-[#101820]/15 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busyId === dom.id ? 'animate-spin' : ''}`} />
                    Verify DNS Live
                  </button>
                  <button
                    type="button"
                    disabled={busyId === dom.id}
                    onClick={() => void handleDelete(dom.id, dom.domain)}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Remove domain"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Required DNS Records Table */}
              <div className="overflow-x-auto border border-[#101820]/10 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F7F8F3] text-[#475569] border-b border-[#101820]/10">
                    <tr>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Host / Name</th>
                      <th className="py-2 px-3">Target / Value</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Copy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#101820]/8 font-mono">
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-indigo-700">CNAME</td>
                      <td className="py-2.5 px-3 text-[#101820]">{dom.cnameHost}</td>
                      <td className="py-2.5 px-3 text-[#101820]">{dom.cnameTarget}</td>
                      <td className="py-2.5 px-3 font-sans">
                        {dom.cnameVerified ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                            <AlertCircle className="w-3.5 h-3.5" /> Pending
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-sans">
                        <button
                          type="button"
                          onClick={() => void copyValue(`${dom.id}-cname`, dom.cnameTarget, 'CNAME target')}
                          className="text-indigo-700 hover:underline font-semibold cursor-pointer"
                        >
                          {copiedKey === `${dom.id}-cname` ? 'Copied' : 'Copy'}
                        </button>
                      </td>
                    </tr>
                    {dom.aRecordTarget && (<tr><td className="py-2.5 px-3 font-bold text-sky-700">A (apex/root option)</td><td className="py-2.5 px-3 text-[#101820]">{dom.domain}</td><td className="py-2.5 px-3 text-[#101820]">{dom.aRecordTarget}</td><td className="py-2.5 px-3"><button type="button" onClick={() => void copyValue(`${dom.id}-a`, dom.aRecordTarget || '', 'A record')} className="text-indigo-700 hover:underline font-semibold cursor-pointer">{copiedKey === `${dom.id}-a` ? 'Copied' : 'Copy'}</button></td></tr>)}
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-emerald-700">TXT</td>
                      <td className="py-2.5 px-3 text-[#101820]">{dom.txtHost}</td>
                      <td className="py-2.5 px-3 text-[#101820] break-all">{dom.txtValue}</td>
                      <td className="py-2.5 px-3 font-sans">
                        {dom.txtVerified ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                            <AlertCircle className="w-3.5 h-3.5" /> Pending
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-sans">
                        <button
                          type="button"
                          onClick={() => void copyValue(`${dom.id}-txt`, dom.txtValue, 'TXT value')}
                          className="text-indigo-700 hover:underline font-semibold cursor-pointer"
                        >
                          {copiedKey === `${dom.id}-txt` ? 'Copied' : 'Copy'}
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
