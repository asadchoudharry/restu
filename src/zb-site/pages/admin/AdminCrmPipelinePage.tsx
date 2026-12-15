import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Link2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  TrendingUp,
  Users,
  Webhook,
} from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

type CrmStage = 'NEW' | 'CONTACTED' | 'DEMO_SCHEDULED' | 'PROPOSAL_SENT' | 'WON' | 'LOST';

interface SaasCrmLead {
  id: string;
  restaurantName: string;
  contactName: string;
  phone: string;
  email: string;
  city: string;
  source: 'WEBSITE' | 'FACEBOOK_LEAD_AD' | 'WHATSAPP' | 'REFERRAL' | 'OUTBOUND';
  stage: CrmStage;
  estimatedMrrPaisa: number;
  branchesCount: number;
  notes?: string;
  createdAt: string;
}

interface ExternalCrmConnector {
  id: 'FACEBOOK_META' | 'HUBSPOT' | 'ZOHO_CRM' | 'GOHIGHLEVEL' | 'ZAPIER';
  name: string;
  enabled: boolean;
  webhookUrl: string;
  verifyToken?: string;
  pixelId?: string;
  apiKeyMasked?: string;
  syncedLeadsCount: number;
  lastSyncedAt?: string;
}

const STAGES: CrmStage[] = ['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'PROPOSAL_SENT', 'WON', 'LOST'];

export function AdminCrmPipelinePage() {
  const { toast } = useFeedback();
  const [loading, setLoading] = useState(true);
  const [leads, setLeads] = useState<SaasCrmLead[]>([]);
  const [connectors, setConnectors] = useState<ExternalCrmConnector[]>([]);
  const [totalPipelineMrrPaisa, setTotalPipelineMrrPaisa] = useState(0);
  const [wonCount, setWonCount] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Add lead form
  const [showAdd, setShowAdd] = useState(false);
  const [restaurantName, setRestaurantName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('Lahore');
  const [source, setSource] = useState<SaasCrmLead['source']>('FACEBOOK_LEAD_AD');
  const [estimatedMrrPkr, setEstimatedMrrPkr] = useState('19500');
  const [branchesCount, setBranchesCount] = useState('1');

  // Connector edit state
  const [apiKeys, setApiKeys] = useState<Record<string, string>>({});

  const loadCrm = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/super-admin/crm/leads', {credentials: 'include' });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || `CRM could not load (${res.status}). Sign in again as master admin.`); }
      setLoadError(null);
      if (res.ok) {
        const d = await res.json();
        setLeads(d.leads || []);
        setConnectors(d.connectors || []);
        setTotalPipelineMrrPaisa(d.totalPipelineMrrPaisa || 0);
        setWonCount(d.wonCount || 0);
      }
    } catch (err) { setLoadError(err instanceof Error ? err.message : 'CRM could not load.'); } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCrm();
  }, [loadCrm]);

  const handleAddLead = async () => {
    if (!restaurantName.trim() || !contactName.trim()) {
      toast.error('Restaurant name and contact name are required.');
      return;
    }
    const res = await fetch('/api/v1/super-admin/crm/leads', {credentials: 'include', 
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantName,
        contactName,
        phone,
        email,
        city,
        source,
        estimatedMrrPkr: Number(estimatedMrrPkr) || 19500,
        branchesCount: Number(branchesCount) || 1,
      }),
    });
    if (res.ok) {
      toast.success('CRM lead added to pipeline.');
      setShowAdd(false);
      setRestaurantName('');
      setContactName('');
      setPhone('');
      setEmail('');
      await loadCrm();
    } else {
      toast.error('Failed to create lead.');
    }
  };

  const handleStageChange = async (leadId: string, stage: CrmStage) => {
    const res = await fetch(`/api/v1/super-admin/crm/leads/${leadId}`, {credentials: 'include', 
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage }),
    });
    if (res.ok) {
      toast.success(`Lead moved to ${stage}.`);
      await loadCrm();
    }
  };

  const handleDeleteLead = async (leadId: string) => {
    const res = await fetch(`/api/v1/super-admin/crm/leads/${leadId}`, {credentials: 'include',  method: 'DELETE' });
    if (res.ok) {
      toast.info('Lead removed.');
      await loadCrm();
    }
  };

  const handleSimulateFacebookLead = async () => {
    const res = await fetch('/api/v1/super-admin/crm/webhooks/facebook', {credentials: 'include', 
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantName: `Meta Ad Kitchen #${Math.floor(100 + Math.random() * 900)}`,
        contactName: 'Usman Tariq',
        phone: '+92-300-4455667',
        email: 'usman@meta-kitchen.pk',
        city: 'Islamabad',
        campaignId: 'fb_camp_q4_pos',
      }),
    });
    if (res.ok) {
      toast.success('Simulated Facebook Lead Ads webhook ingested!');
      await loadCrm();
    }
  };

  const handleSaveConnector = async (conn: ExternalCrmConnector) => {
    const res = await fetch(`/api/v1/super-admin/crm/connectors/${conn.id}`, {credentials: 'include', 
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: conn.enabled,
        webhookUrl: conn.webhookUrl,
        pixelId: conn.pixelId,
        apiKey: apiKeys[conn.id] || undefined,
      }),
    });
    if (res.ok) {
      toast.success(`${conn.name} integration updated.`);
      await loadCrm();
    } else {
      toast.error(`Failed to update ${conn.name}.`);
    }
  };

  return (
    <AdminLayout
      title="SaaS CRM, Facebook Lead Ads & Integrations"
      subtitle="Track restaurant prospects from Facebook Lead Ads & Website to Won tenants, and connect HubSpot, Zoho CRM, GoHighLevel, or Zapier."
      action={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSimulateFacebookLead()}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
          >
            <Webhook className="w-3.5 h-3.5 text-blue-600" />
            <span>Test FB Lead Webhook</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((s) => !s)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Lead</span>
          </button>
        </div>
      }
    >
      {loadError && <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3"><span>{loadError}</span><button type="button" onClick={() => void loadCrm()} className="px-3 py-1.5 rounded-lg bg-white border border-red-200 font-semibold cursor-pointer">Retry</button></div>}
      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="rounded-2xl bg-white border border-[#101820]/12 p-5">
          <div className="text-xs font-semibold text-[#64748B] flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[#059669]" /> Active Pipeline Leads
          </div>
          <div className="text-2xl font-bold text-[#101820] mt-1 font-mono-tabular">{leads.length}</div>
        </div>
        <div className="rounded-2xl bg-white border border-[#101820]/12 p-5">
          <div className="text-xs font-semibold text-[#64748B] flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-[#059669]" /> Est. Pipeline MRR
          </div>
          <div className="text-2xl font-bold text-[#101820] mt-1 font-mono-tabular">
            Rs {Math.round(totalPipelineMrrPaisa / 100).toLocaleString('en-PK')}/mo
          </div>
        </div>
        <div className="rounded-2xl bg-[#101820] text-white border border-[#101820] p-5">
          <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-[#C8F546]" /> Won & Provisioned
          </div>
          <div className="text-2xl font-bold text-[#C8F546] mt-1 font-mono-tabular">{wonCount}</div>
        </div>
      </div>

      {/* Add Lead Form */}
      {showAdd && (
        <div className="rounded-2xl bg-white border border-[#101820]/15 p-5 mb-6 space-y-4">
          <h3 className="text-sm font-bold text-[#101820]">New Restaurant Prospect</h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              value={restaurantName}
              onChange={(e) => setRestaurantName(e.target.value)}
              placeholder="Restaurant Name *"
              className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
            />
            <input
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Owner / Contact Name *"
              className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
            />
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="WhatsApp Phone"
              className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
            />
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
              className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
            />
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="City"
              className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
            />
            <select
              value={source}
              onChange={(e) => setSource(e.target.value as SaasCrmLead['source'])}
              className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg bg-white"
            >
              <option value="FACEBOOK_LEAD_AD">Facebook Lead Ad</option>
              <option value="WEBSITE">Website</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="REFERRAL">Referral</option>
              <option value="OUTBOUND">Outbound</option>
            </select>
            <input
              type="number"
              value={estimatedMrrPkr}
              onChange={(e) => setEstimatedMrrPkr(e.target.value)}
              placeholder="Est. MRR (PKR)"
              className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
            />
            <input
              type="number"
              value={branchesCount}
              onChange={(e) => setBranchesCount(e.target.value)}
              placeholder="Branches"
              className="px-3 py-2 text-xs border border-[#101820]/15 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-3.5 py-2 text-xs font-semibold text-[#475569] bg-[#F7F8F3] rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleAddLead()}
              className="px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] rounded-lg border border-[#101820]/15 cursor-pointer"
            >
              Save Lead
            </button>
          </div>
        </div>
      )}

      {/* Leads Pipeline Table */}
      <div className="rounded-2xl bg-white border border-[#101820]/12 overflow-hidden mb-8">
        <div className="px-5 py-4 border-b border-[#101820]/10 flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#101820]">Sales Pipeline</h2>
          <button
            type="button"
            onClick={() => void loadCrm()}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#475569] hover:text-[#101820] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
        {loading ? (
          <div className="p-8 text-center text-xs text-[#64748B]">Loading CRM pipeline…</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F8F3] text-[#64748B] border-b border-[#101820]/10">
                <tr>
                  <th className="py-3 px-4 font-semibold">Restaurant & Contact</th>
                  <th className="py-3 px-4 font-semibold">City / Branches</th>
                  <th className="py-3 px-4 font-semibold">Source</th>
                  <th className="py-3 px-4 font-semibold">Est. MRR</th>
                  <th className="py-3 px-4 font-semibold">Pipeline Stage</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101820]/8">
                {leads.map((lead) => (
                  <tr key={lead.id} className="hover:bg-[#F7F8F3]/60">
                    <td className="py-3 px-4">
                      <div className="font-bold text-[#101820]">{lead.restaurantName}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {lead.contactName} · {lead.phone || lead.email}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#475569]">
                      {lead.city} · {lead.branchesCount} br
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold text-[10px]">
                        {lead.source}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular font-semibold text-[#101820]">
                      Rs {Math.round(lead.estimatedMrrPaisa / 100).toLocaleString('en-PK')}
                    </td>
                    <td className="py-3 px-4">
                      <select
                        value={lead.stage}
                        onChange={(e) => void handleStageChange(lead.id, e.target.value as CrmStage)}
                        className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-[#101820]/15 bg-white"
                      >
                        {STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteLead(lead.id)}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                        title="Delete lead"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Facebook Lead Ads & External CRM Connectors */}
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Link2 className="w-4 h-4 text-[#059669]" />
          <h2 className="text-base font-bold text-[#101820]">
            Facebook Lead Ads, Meta CAPI & External CRM Connectors
          </h2>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {connectors.map((conn) => (
            <div key={conn.id} className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-[#101820]" />
                  <span className="text-sm font-bold text-[#101820]">{conn.name}</span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={conn.enabled}
                    onChange={(e) =>
                      setConnectors((prev) =>
                        prev.map((c) => (c.id === conn.id ? { ...c, enabled: e.target.checked } : c))
                      )
                    }
                  />
                  <span>{conn.enabled ? 'Connected' : 'Paused'}</span>
                </label>
              </div>

              <div className="space-y-2 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Webhook / Endpoint URL</label>
                  <input
                    value={conn.webhookUrl}
                    onChange={(e) =>
                      setConnectors((prev) =>
                        prev.map((c) => (c.id === conn.id ? { ...c, webhookUrl: e.target.value } : c))
                      )
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono border border-[#101820]/15 rounded-lg"
                  />
                </div>
                {conn.id === 'FACEBOOK_META' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Meta Pixel ID</label>
                      <input
                        value={conn.pixelId || ''}
                        onChange={(e) =>
                          setConnectors((prev) =>
                            prev.map((c) => (c.id === conn.id ? { ...c, pixelId: e.target.value } : c))
                          )
                        }
                        placeholder="123456789012345"
                        className="w-full px-3 py-1.5 text-xs font-mono border border-[#101820]/15 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Verify Token</label>
                      <input
                        readOnly
                        value={conn.verifyToken || ''}
                        className="w-full px-3 py-1.5 text-xs font-mono border border-[#101820]/10 rounded-lg bg-[#F7F8F3] text-[#475569]"
                      />
                    </div>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                    API Key / Access Token {conn.apiKeyMasked ? `(${conn.apiKeyMasked})` : ''}
                  </label>
                  <input
                    type="password"
                    value={apiKeys[conn.id] || ''}
                    onChange={(e) => setApiKeys({ ...apiKeys, [conn.id]: e.target.value })}
                    placeholder="Enter new token to update"
                    className="w-full px-3 py-1.5 text-xs border border-[#101820]/15 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[#101820]/10 text-[11px] text-[#64748B]">
                <span>Synced leads: {conn.syncedLeadsCount}</span>
                <button
                  type="button"
                  onClick={() => void handleSaveConnector(conn)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#101820] text-[#C8F546] rounded-lg cursor-pointer"
                >
                  <Save className="w-3 h-3" /> Save Connector
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </AdminLayout>
  );
}
