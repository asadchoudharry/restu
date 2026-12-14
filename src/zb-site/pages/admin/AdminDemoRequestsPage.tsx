import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, Rocket, Save, Search } from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  getAdminDemoRequests,
  provisionAdminDemoToTenant,
  updateAdminDemoCrm,
  updateAdminDemoRequestStatus,
  type AdminDemoRequest,
  type DemoRequestStatus,
} from '@zb/lib/api';
import { formatDateTimeShort } from '@zb/lib/money';

type LeadFilter = 'all' | DemoRequestStatus;

export function AdminDemoRequestsPage() {
  const { toast, confirm } = useFeedback();
  const [leads, setLeads] = useState<AdminDemoRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<LeadFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [draftNotes, setDraftNotes] = useState<Record<string, { notes: string; followUp: string; assignedTo: string }>>({});

  const loadLeads = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminDemoRequests(100);
      setLeads(res.demo_requests);
      const nextDrafts: Record<string, { notes: string; followUp: string; assignedTo: string }> = {};
      for (const lead of res.demo_requests) {
        nextDrafts[lead.id] = {
          notes: lead.call_notes || '',
          followUp: lead.follow_up_at ? lead.follow_up_at.slice(0, 10) : '',
          assignedTo: lead.assigned_to || '',
        };
      }
      setDraftNotes(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load demo requests.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLeads();
  }, [loadLeads]);

  const handleStatusChange = async (lead: AdminDemoRequest, nextStatus: DemoRequestStatus) => {
    if (lead.status === nextStatus) return;
    setBusyId(lead.id);
    try {
      const res = await updateAdminDemoRequestStatus(lead.id, nextStatus);
      setLeads((prev) => prev.map((item) => (item.id === lead.id ? { ...item, ...res.demo_request } : item)));
      toast.success(`${lead.restaurant_name} moved to ${nextStatus}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update lead status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveCrm = async (lead: AdminDemoRequest) => {
    const draft = draftNotes[lead.id];
    if (!draft) return;
    setBusyId(lead.id);
    try {
      const res = await updateAdminDemoCrm(lead.id, {
        call_notes: draft.notes,
        follow_up_at: draft.followUp || undefined,
        assigned_to: draft.assignedTo,
      });
      setLeads((prev) => prev.map((item) => (item.id === lead.id ? { ...item, ...res.demo_request } : item)));
      toast.success(`Saved CRM notes for ${lead.restaurant_name}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save CRM details.');
    } finally {
      setBusyId(null);
    }
  };

  const handleProvisionLead = async (lead: AdminDemoRequest) => {
    const ok = await confirm({
      title: `Provision 3-day trial for ${lead.restaurant_name}?`,
      description: `Creates a live Growth-tier workspace and owner account for ${lead.business_email} with 1-click and marks this lead closed.`,
      confirmLabel: 'Provision Trial Tenant',
      variant: 'primary',
    });
    if (!ok) return;
    setBusyId(lead.id);
    try {
      const res = await provisionAdminDemoToTenant(lead.id, { plan_id: 'growth' });
      setLeads((prev) => prev.map((item) => (item.id === lead.id ? { ...item, ...res.demo_request } : item)));
      toast.success(`Provisioned ${res.tenant.restaurant_name} (${res.tenant.subdomain})!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not provision trial tenant.');
    } finally {
      setBusyId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (filter !== 'all' && l.status !== filter) return false;
      if (!q) return true;
      return (
        l.full_name.toLowerCase().includes(q) ||
        l.business_email.toLowerCase().includes(q) ||
        l.restaurant_name.toLowerCase().includes(q) ||
        l.country.toLowerCase().includes(q)
      );
    });
  }, [leads, search, filter]);

  return (
    <AdminLayout
      title="Demo Requests CRM"
      subtitle="Track inbound restaurant leads, log sales call notes and follow-ups, and convert qualified demos to live 3-day trial tenants in one click."
      action={
        <button
          type="button"
          onClick={() => void loadLeads()}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search lead name, email, restaurant, or country…"
            aria-label="Search demo requests"
            className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-white border border-[#101820]/15 rounded-lg"
          />
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-white border border-[#101820]/12">
          {(['all', 'new', 'contacted', 'closed'] as LeadFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                filter === key ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl bg-white border border-red-200 p-8 text-center space-y-3">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <p className="text-sm text-[#475569]">{error}</p>
          <button
            type="button"
            onClick={() => void loadLeads()}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-white border border-[#101820]/10 p-10 text-center space-y-2">
          <div className="text-sm font-semibold text-[#101820]">No demo requests in this view</div>
          <p className="text-xs text-[#64748B]">Inbound demo submissions from zillbill.com appear here newest first.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((lead) => {
            const draft = draftNotes[lead.id] || { notes: '', followUp: '', assignedTo: '' };
            return (
              <article
                key={lead.id}
                className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B]">
                      <span className="font-mono-tabular">{formatDateTimeShort(lead.created_at)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{lead.business_type}</span>
                      <span aria-hidden="true">·</span>
                      <span>{lead.locations} location(s)</span>
                      <span aria-hidden="true">·</span>
                      <span>{lead.country}</span>
                    </div>
                    <h2 className="text-base font-bold text-[#101820]">
                      {lead.restaurant_name}{' '}
                      <span className="font-normal text-sm text-[#475569]">— {lead.full_name}</span>
                    </h2>
                    <div className="text-xs text-[#475569] flex flex-wrap gap-x-4 gap-y-1">
                      <a href={`mailto:${lead.business_email}`} className="text-[#101820] hover:underline">
                        {lead.business_email}
                      </a>
                      {lead.phone && <span className="font-mono-tabular">{lead.phone}</span>}
                    </div>
                    {lead.message && <p className="text-xs text-[#475569] leading-relaxed pt-1">{lead.message}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {(['new', 'contacted', 'closed'] as DemoRequestStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={busyId === lead.id}
                        aria-pressed={lead.status === st}
                        onClick={() => void handleStatusChange(lead, st)}
                        className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg capitalize border transition-colors cursor-pointer ${
                          lead.status === st
                            ? st === 'new'
                              ? 'bg-[#C8F546] text-[#101820] border-[#101820]/20'
                              : st === 'contacted'
                                ? 'bg-[#101820] text-white border-[#101820]'
                                : 'bg-[#059669] text-white border-[#059669]'
                            : 'bg-[#F7F8F3] text-[#475569] border-[#101820]/10 hover:text-[#101820]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                    {lead.provisioned_tenant_slug ? (
                      <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-mono-tabular font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{lead.provisioned_tenant_slug}.zillbill.com</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyId === lead.id}
                        onClick={() => void handleProvisionLead(lead)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg disabled:opacity-50 cursor-pointer"
                      >
                        <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>1-Click Provision Trial</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Mini-CRM Strip */}
                <div className="pt-3 border-t border-[#101820]/10 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                  <div className="md:col-span-5">
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Call Notes</label>
                    <input
                      type="text"
                      value={draft.notes}
                      onChange={(e) =>
                        setDraftNotes((prev) => ({
                          ...prev,
                          [lead.id]: { ...draft, notes: e.target.value },
                        }))
                      }
                      placeholder="Spoke with owner, needs PRA + 2 branches…"
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Assigned Rep</label>
                    <input
                      type="text"
                      value={draft.assignedTo}
                      onChange={(e) =>
                        setDraftNotes((prev) => ({
                          ...prev,
                          [lead.id]: { ...draft, assignedTo: e.target.value },
                        }))
                      }
                      placeholder="sales@zillbill.com"
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Follow-Up</label>
                    <input
                      type="date"
                      value={draft.followUp}
                      onChange={(e) =>
                        setDraftNotes((prev) => ({
                          ...prev,
                          [lead.id]: { ...draft, followUp: e.target.value },
                        }))
                      }
                      className="w-full min-h-[38px] px-2.5 py-1.5 text-xs font-mono-tabular bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <button
                      type="button"
                      disabled={busyId === lead.id}
                      onClick={() => void handleSaveCrm(lead)}
                      className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/18 rounded-lg cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Save CRM</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </AdminLayout>
  );
}
