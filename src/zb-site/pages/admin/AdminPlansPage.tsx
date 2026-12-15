import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Bell, Check, Edit3, ExternalLink, Plus, RefreshCw, Save, X } from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { formatMonthlyPaisa } from '@zb/lib/money';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';

interface EditablePlanRecord {
  id: string;
  name: string;
  tagline: string;
  badge?: string;
  monthlyPaisa: number;
  annualDiscountPct: number;
  maxBranches: number;
  features: string[];
  moduleCodes?: string[];
  featureIds?: string[];
  highlighted: boolean;
  active?: boolean;
  updatedAt: string;
}

interface CatalogModule {
  moduleCode: string;
  name: string;
  tagline: string;
  addonPricePkr: number;
  features: { featureId: string; name: string; coreProtected?: boolean }[];
}

function ModuleFeatureSelector({ catalog, modules, features, onChange }: {
  catalog: CatalogModule[];
  modules: string[];
  features: string[];
  onChange: (modules: string[], features: string[]) => void;
}) {
  const toggleModule = (code: string, allFeatureIds: string[]) => {
    if (modules.includes(code)) onChange(modules.filter((m) => m !== code), features.filter((f) => !allFeatureIds.includes(f)));
    else onChange([...modules, code], [...new Set([...features, ...allFeatureIds])]);
  };
  const toggleFeature = (code: string, featureId: string) => {
    if (features.includes(featureId)) onChange(modules, features.filter((f) => f !== featureId));
    else onChange(modules.includes(code) ? modules : [...modules, code], [...features, featureId]);
  };
  if (!catalog.length) return <p className="text-xs text-[#64748B]">Loading modules…</p>;
  return (
    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
      <p className="text-[11px] font-semibold text-[#475569]">{modules.length} modules · {features.length} features selected — select karte hi plan mein assign ho jayenge, save par tenants ko real-time provision honge.</p>
      {catalog.map((mod) => (
        <div key={mod.moduleCode} className="rounded-xl border border-[#101820]/12 p-3 space-y-2">
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" checked={modules.includes(mod.moduleCode)} onChange={() => toggleModule(mod.moduleCode, mod.features.map((f) => f.featureId))} className="mt-0.5" />
            <span className="text-xs"><strong>{mod.name}</strong>{mod.addonPricePkr ? <span className="text-[#64748B]"> · PKR {mod.addonPricePkr.toLocaleString('en-PK')}/mo add-on</span> : null}<br /><span className="text-[#64748B]">{mod.tagline}</span></span>
          </label>
          <div className="grid sm:grid-cols-2 gap-1 pl-6">
            {mod.features.map((f) => (
              <label key={f.featureId} className="flex items-center gap-2 text-[11px] cursor-pointer">
                <input type="checkbox" checked={features.includes(f.featureId) || Boolean(f.coreProtected)} disabled={Boolean(f.coreProtected)} onChange={() => toggleFeature(mod.moduleCode, f.featureId)} />
                <span>{f.name}{f.coreProtected ? ' (core)' : ''}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function AdminPlansPage() {
  const { toast } = useFeedback();
  const [plans, setPlans] = useState<EditablePlanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editTagline, setEditTagline] = useState('');
  const [editMonthlyPkr, setEditMonthlyPkr] = useState('');
  const [editMaxBranches, setEditMaxBranches] = useState('1');
  const [editFeaturesText, setEditFeaturesText] = useState('');
  const [notifyTenants, setNotifyTenants] = useState(true);
  const [effectiveDate, setEffectiveDate] = useState(
    new Date(Date.now() + 15 * 86400_000).toISOString().slice(0, 10)
  );
  const [saving, setSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTagline, setNewTagline] = useState('');
  const [newMonthlyPkr, setNewMonthlyPkr] = useState('');
  const [newMaxBranches, setNewMaxBranches] = useState('1');
  const [newFeaturesText, setNewFeaturesText] = useState('');
  const [newActive, setNewActive] = useState(true);
  const [catalog, setCatalog] = useState<CatalogModule[]>([]);
  const [editModules, setEditModules] = useState<string[]>([]);
  const [editFeatureIds, setEditFeatureIds] = useState<string[]>([]);
  const [newModules, setNewModules] = useState<string[]>([]);
  const [newFeatureIds, setNewFeatureIds] = useState<string[]>([]);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/super-admin/plans', {credentials: 'include' });
      if (!res.ok) throw new Error('Unable to load live editable plans.');
      const data = await res.json();
      setPlans(data.plans || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load plans.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans();
    fetch('/api/v1/super-admin/module-catalog', { credentials: 'include' })
      .then((r) => r.json())
      .then((d) => setCatalog(d.modules || []))
      .catch(() => setCatalog([]));
  }, [loadPlans]);

  const startEdit = (plan: EditablePlanRecord) => {
    setEditingId(plan.id);
    setEditName(plan.name);
    setEditTagline(plan.tagline);
    setEditMonthlyPkr(String(Math.round(plan.monthlyPaisa / 100)));
    setEditMaxBranches(String(plan.maxBranches));
    setEditFeaturesText(plan.features.join('\n'));
    setEditModules(plan.moduleCodes || []);
    setEditFeatureIds(plan.featureIds || []);
    setNotifyTenants(true);
  };

  const handleSavePlan = async (planId: string) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/super-admin/plans/${planId}`, {credentials: 'include', 
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName,
          tagline: editTagline,
          monthlyPkr: Number(editMonthlyPkr),
          maxBranches: Number(editMaxBranches) || 1,
          moduleCodes: editModules,
          featureIds: editFeatureIds,
          notifyTenantsOnPriceChange: notifyTenants,
          effectiveDate,
        }),
      });
      if (!res.ok) throw new Error('Failed to update plan pricing.');
      const d = await res.json();
      setPlans(d.plans || []);
      setEditingId(null);
      if (d.priceChangeBroadcast) {
        toast.success('Plan updated on /pricing + Automatic Price Change Notification sent to tenants!');
      } else {
        toast.success(`Plan updated live on /pricing. Modules provisioned to ${d.provisionedTenants ?? 0} tenant(s) in real time.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPlan = async () => {
    if (!newName.trim()) { toast.error('Plan name is required.'); return; }
    setSaving(true);
    try {
      const res = await fetch('/api/v1/super-admin/plans', { credentials: 'include', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: newName, tagline: newTagline, monthlyPkr: Number(newMonthlyPkr) || 0, maxBranches: Number(newMaxBranches) || 1, moduleCodes: newModules, featureIds: newFeatureIds, active: newActive }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.message || 'Failed to add plan.');
      setPlans(d.plans || []); setShowAdd(false); setNewName(''); setNewTagline(''); setNewMonthlyPkr(''); setNewFeaturesText('');
      toast.success(newActive ? 'New plan added and live on /pricing.' : 'New plan added as inactive (hidden from /pricing).');
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Add plan failed'); } finally { setSaving(false); }
  };

  const handleToggleActive = async (plan: EditablePlanRecord) => {
    const nextActive = plan.active === false;
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/super-admin/plans/${plan.id}`, { credentials: 'include', method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: nextActive }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.message || 'Failed to update plan status.');
      setPlans(d.plans || []);
      toast.success(nextActive ? `${plan.name} is now active on /pricing.` : `${plan.name} is now inactive and hidden from /pricing.`);
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Status update failed'); } finally { setSaving(false); }
  };


  return (
    <AdminLayout
      title="Live Frontend Pricing & Plans Editor"
      subtitle="Edit subscription rates & features directly from Super Admin — changes go live on /pricing immediately and can auto-notify tenants."
      action={
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setShowAdd((s) => !s)} className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#101820] rounded-lg cursor-pointer"><Plus className="w-3.5 h-3.5" /><span>Add New Plan</span></button>
          <a
            href="/pricing"
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg"
          >
            <span>Preview Live /pricing</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => void loadPlans()}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-72 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl bg-white border border-red-200 p-8 text-center space-y-3">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" />
          <p className="text-sm text-[#475569]">{error}</p>
          <button
            type="button"
            onClick={() => void loadPlans()}
            className="min-h-[40px] px-4 py-2 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {showAdd && (
            <section className="rounded-2xl bg-white border border-[#101820]/12 p-5 space-y-3">
              <h2 className="text-base font-bold">Add New Plan</h2>
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <label className="space-y-1"><span className="font-semibold text-[#475569]">Plan Name</span><input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Pro Chain" className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg" /></label>
                <label className="space-y-1"><span className="font-semibold text-[#475569]">Tagline</span><input value={newTagline} onChange={(e) => setNewTagline(e.target.value)} className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg" /></label>
                <label className="space-y-1"><span className="font-semibold text-[#475569]">Monthly Price (PKR)</span><input type="number" min="0" value={newMonthlyPkr} onChange={(e) => setNewMonthlyPkr(e.target.value)} className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg" /></label>
                <label className="space-y-1"><span className="font-semibold text-[#475569]">Max Branches</span><input type="number" min="1" value={newMaxBranches} onChange={(e) => setNewMaxBranches(e.target.value)} className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg" /></label>
              </div>
              <div className="text-xs space-y-1"><span className="font-semibold text-[#475569]">Modules & Features (select karein, likhna nahi)</span><ModuleFeatureSelector catalog={catalog} modules={newModules} features={newFeatureIds} onChange={(m, f) => { setNewModules(m); setNewFeatureIds(f); }} /></div>
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer"><input type="checkbox" checked={newActive} onChange={(e) => setNewActive(e.target.checked)} /> Active — show on public /pricing immediately</label>
              <button type="button" disabled={saving} onClick={() => void handleAddPlan()} className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer disabled:opacity-50">{saving ? 'Adding…' : 'Add Plan'}</button>
            </section>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {plans.map((plan) => {
              const isEditing = editingId === plan.id;
              return (
                <article
                  key={plan.id}
                  className={`rounded-2xl p-6 border flex flex-col justify-between gap-5 ${
                    plan.highlighted && !isEditing
                      ? 'bg-[#101820] text-white border-[#101820]'
                      : 'bg-white text-[#101820] border-[#101820]/12'
                  }`}
                >
                  {isEditing ? (
                    <div className="space-y-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-sm text-[#101820]">Editing {plan.id}</span>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="p-1 text-[#64748B] hover:text-[#101820] cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div>
                        <label className="block font-semibold text-[#475569] mb-1">Plan Name</label>
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#475569] mb-1">Tagline</label>
                        <input
                          value={editTagline}
                          onChange={(e) => setEditTagline(e.target.value)}
                          className="w-full px-3 py-2 border border-[#101820]/15 rounded-lg"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block font-semibold text-[#475569] mb-1">Monthly Price (PKR)</label>
                          <input
                            type="number"
                            value={editMonthlyPkr}
                            onChange={(e) => setEditMonthlyPkr(e.target.value)}
                            className="w-full px-3 py-2 font-mono-tabular border border-[#101820]/15 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-[#475569] mb-1">Max Branches</label>
                          <input
                            type="number"
                            value={editMaxBranches}
                            onChange={(e) => setEditMaxBranches(e.target.value)}
                            className="w-full px-3 py-2 font-mono-tabular border border-[#101820]/15 rounded-lg"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block font-semibold text-[#475569] mb-1">Modules & Features (select karein, likhna nahi)</label>
                        <ModuleFeatureSelector catalog={catalog} modules={editModules} features={editFeatureIds} onChange={(m, f) => { setEditModules(m); setEditFeatureIds(f); }} />
                      </div>
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                        <label className="flex items-start gap-2 cursor-pointer text-amber-900 font-semibold">
                          <input
                            type="checkbox"
                            checked={notifyTenants}
                            onChange={(e) => setNotifyTenants(e.target.checked)}
                            className="mt-0.5"
                          />
                          <span className="inline-flex items-center gap-1">
                            <Bell className="w-3.5 h-3.5 shrink-0" /> Auto-Notify Tenants on Price Change
                          </span>
                        </label>
                        {notifyTenants && (
                          <div>
                            <label className="block text-[11px] text-amber-800 mb-1">Effective Date</label>
                            <input
                              type="date"
                              value={effectiveDate}
                              onChange={(e) => setEffectiveDate(e.target.value)}
                              className="w-full px-2.5 py-1.5 text-xs border border-amber-300 rounded bg-white"
                            />
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSavePlan(plan.id)}
                        className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 font-semibold bg-[#101820] text-[#C8F546] rounded-lg cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{saving ? 'Publishing…' : 'Publish Live Pricing'}</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="space-y-4">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className={`font-mono-tabular ${plan.highlighted ? 'text-[#C8F546]' : 'text-[#64748B]'}`}>
                            ID: {plan.id}
                          </span>
                          <span className={plan.highlighted ? 'text-slate-300' : 'text-[#64748B]'}>
                            {plan.active === false ? 'Inactive — hidden from /pricing' : plan.badge || `Up to ${plan.maxBranches} branch(es)`}
                          </span>
                        </div>
                        <div>
                          <h2 className="text-xl font-bold">{plan.name}</h2>
                          <p className={`text-xs mt-1 ${plan.highlighted ? 'text-slate-300' : 'text-[#475569]'}`}>
                            {plan.tagline}
                          </p>
                          <div className="font-mono-tabular text-2xl font-bold mt-3">
                            {formatMonthlyPaisa(plan.monthlyPaisa)}
                          </div>
                          <p className={`text-xs font-mono-tabular mt-1 ${plan.highlighted ? 'text-slate-400' : 'text-[#64748B]'}`}>
                            {plan.monthlyPaisa} paisa · {plan.maxBranches} branch(es) · {plan.annualDiscountPct}% annual off
                          </p>
                        </div>
                        <ul className="space-y-2 text-xs pt-2 border-t border-current/10">
                          {plan.features.map((f) => (
                            <li key={f} className="flex items-start gap-2">
                              <Check
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${plan.highlighted ? 'text-[#C8F546]' : 'text-[#059669]'}`}
                              />
                              <span className={plan.highlighted ? 'text-slate-200' : 'text-[#475569]'}>{f}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <button type="button" disabled={saving} onClick={() => void handleToggleActive(plan)} className="w-full min-h-[40px] px-4 py-2 text-xs font-semibold rounded-lg border border-current/20 cursor-pointer disabled:opacity-50">{plan.active === false ? 'Activate Plan' : 'Deactivate Plan'}</button>
                      <button
                        type="button"
                        onClick={() => startEdit(plan)}
                        className={`w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                          plan.highlighted
                            ? 'bg-[#C8F546] text-[#101820] border-[#C8F546]'
                            : 'bg-[#F7F8F3] text-[#101820] border-[#101820]/15 hover:bg-[#EAECE3]'
                        }`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit Price & Features Live</span>
                      </button>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-8 rounded-2xl bg-[#101820] text-white p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">Modules & Feature Switches</h2>
          <p className="text-xs text-slate-300 mt-1">Module selection, ON/OFF switches and module pricing now live in their own Super Admin section.</p>
        </div>
        <a href="/admin/modules" className="min-h-[40px] inline-flex items-center px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg">Open Modules</a>
      </div>
    </AdminLayout>
  );
}
