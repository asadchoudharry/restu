import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileText,
  Lock,
  Network,
  RefreshCw,
  Scale,
  ShieldCheck,
  Store,
} from 'lucide-react';

interface LegalEntity {
  id: string;
  entityRole: 'FRANCHISOR_HQ' | 'FRANCHISEE';
  legalName: string;
  taxRegistrationNo?: string;
  strnNo?: string;
  taxPayerStatus: 'FILER' | 'NON_FILER' | 'UNREGISTERED';
  invoiceEmail: string;
  billingAddress: string;
}

interface FranchiseNetwork {
  id: string;
  hqLegalEntityId: string;
  networkCode: string;
  networkName: string;
  franchiseHqMonthlyPaisa: number;
  outletMonthlyPaisa: number;
  status: string;
}

interface FranchiseAgreement {
  id: string;
  networkId: string;
  franchiseeTenantId: string;
  franchiseeLegalEntityId: string;
  agreementCode: string;
  status: string;
  hqReportingScope: 'NONE' | 'AGGREGATED_ONLY' | 'DELEGATED_DETAIL';
}

interface OutletRelationship {
  id: string;
  networkId: string;
  agreementId: string | null;
  outletCode: string;
  outletName: string;
  outletType: 'COMPANY_BRANCH' | 'FRANCHISE_OUTLET' | 'CLOUD_KITCHEN';
  legalEntityId: string;
  status: string;
  transferHistory: Array<{
    id: string;
    fromLegalEntityId: string;
    toLegalEntityId: string;
    reason: string;
    transferredAt: string;
  }>;
}

interface ModulePolicy {
  id: string;
  networkId: string;
  moduleCode: string;
  enforcementLevel: 'MANDATORY' | 'OPTIONAL' | 'PROHIBITED';
  allowLocalMenuOverride: boolean;
}

interface RoyaltyStatement {
  id: string;
  agreementId: string;
  periodStart: string;
  periodEnd: string;
  royaltyableSalesPaisa: number;
  exemptSalesPaisa: number;
  returnsReversalPaisa: number;
  netRoyaltyDuePaisa: number;
  netMarketingFundDuePaisa: number;
  saasRevenueExcludedPaisa: number;
  status: string;
  disputeReason?: string;
}

interface BillingPreview {
  billingMode: string;
  grossBillablePaisa: number;
  hqRecipient: { legalName: string; invoiceEmail: string; payablePaisa: number; taxRegistrationNo: string | null };
  franchiseeRecipient: { legalName: string; invoiceEmail: string; payablePaisa: number; taxRegistrationNo: string | null };
  balanced: boolean;
}

function fmtPkr(paisa: number): string {
  return `Rs ${Math.round((paisa || 0) / 100).toLocaleString('en-PK')}`;
}

export const FranchiseHierarchyPanel: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [legalEntities, setLegalEntities] = useState<LegalEntity[]>([]);
  const [networks, setNetworks] = useState<FranchiseNetwork[]>([]);
  const [agreements, setAgreements] = useState<FranchiseAgreement[]>([]);
  const [outlets, setOutlets] = useState<OutletRelationship[]>([]);
  const [policies, setPolicies] = useState<ModulePolicy[]>([]);
  const [statements, setStatements] = useState<RoyaltyStatement[]>([]);
  const [billingPreview, setBillingPreview] = useState<BillingPreview | null>(null);

  // Legal Entity Form
  const [entityRole, setEntityRole] = useState<'FRANCHISOR_HQ' | 'FRANCHISEE'>('FRANCHISOR_HQ');
  const [legalName, setLegalName] = useState('');
  const [taxRegNo, setTaxRegNo] = useState('');
  const [invoiceEmail, setInvoiceEmail] = useState('');
  const [billingAddress, setBillingAddress] = useState('');

  // Mandatory Module Policy Form
  const [policyNetworkId, setPolicyNetworkId] = useState('');
  const [policyModule, setPolicyModule] = useState('INVENTORY_SUPPLY_ERP');
  const [policyLevel, setPolicyLevel] = useState<'MANDATORY' | 'OPTIONAL' | 'PROHIBITED'>('MANDATORY');

  // Billing Mode Form
  const [allocAgreementId, setAllocAgreementId] = useState('');
  const [billingMode, setBillingMode] = useState<'HQ_CONSOLIDATED' | 'FRANCHISEE_DIRECT' | 'HYBRID_SPLIT'>('HYBRID_SPLIT');
  const [hqSharePct, setHqSharePct] = useState('40');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch('/api/v1/franchise-hierarchy/overview', { credentials: 'include' });
      if (res.status === 403) {
        setForbidden(true);
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Unable to load franchise hierarchy.');
        return;
      }
      setLegalEntities(json.legalEntities || []);
      setNetworks(json.networks || []);
      setAgreements(json.agreements || []);
      setOutlets(json.outlets || []);
      setPolicies(json.modulePolicies || []);
      setStatements(json.statements || []);
      if (json.networks?.[0] && !policyNetworkId) setPolicyNetworkId(json.networks[0].id);
      if (json.agreements?.[0] && !allocAgreementId) setAllocAgreementId(json.agreements[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error loading franchise hierarchy.');
    } finally {
      setLoading(false);
    }
  }, [allocAgreementId, policyNetworkId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreateEntity = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/franchise-hierarchy/legal-entities', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityRole,
          legalName,
          taxRegistrationNo: taxRegNo || undefined,
          invoiceEmail,
          billingAddress,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Could not save legal entity.');
        return;
      }
      setLegalName('');
      setTaxRegNo('');
      setInvoiceEmail('');
      setBillingAddress('');
      setNotice(`Registered legal entity "${json.legalEntity.legalName}" (${json.legalEntity.entityRole}).`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    }
  };

  const handlePublishPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policyNetworkId) return;
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/franchise-hierarchy/networks/${encodeURIComponent(policyNetworkId)}/module-policies`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          moduleCode: policyModule,
          enforcementLevel: policyLevel,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Could not publish module policy.');
        return;
      }
      setNotice(`Published ${policyLevel} policy for ${policyModule}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    }
  };

  const handleSaveBillingAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocAgreementId) return;
    setError(null);
    setNotice(null);
    try {
      const hqBps = Math.round(Number(hqSharePct) * 100);
      const res = await fetch(
        `/api/v1/franchise-hierarchy/agreements/${encodeURIComponent(allocAgreementId)}/payer-allocation`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            billingMode,
            hqShareBps: billingMode === 'HYBRID_SPLIT' ? hqBps : undefined,
            franchiseeShareBps: billingMode === 'HYBRID_SPLIT' ? 10_000 - hqBps : undefined,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error || 'Could not update billing allocation.');
        return;
      }
      setNotice(`Updated billing allocation to ${billingMode} (v${json.allocation.versionNumber}).`);
      const prevRes = await fetch(
        `/api/v1/franchise-hierarchy/agreements/${encodeURIComponent(allocAgreementId)}/billing-preview`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ includeHqPlatformFee: true }),
        }
      );
      const prevJson = await prevRes.json();
      if (prevRes.ok && prevJson.ok) setBillingPreview(prevJson.preview);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    }
  };

  if (forbidden) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-xs text-amber-900">
        <div className="flex items-center gap-2 font-bold">
          <Lock className="h-4 w-4" />
          Franchise Hierarchy Access Restricted
        </div>
        <p className="mt-1">
          Enable Franchise HQ on your subscription or sign in with Franchisor / Owner permissions to manage legal entities and agreements.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#101820] bg-[#101820] p-5 text-white">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C8F546]">
            <Network className="h-4 w-4" />
            Franchise Legal Hierarchy & Governance
          </div>
          <h3 className="mt-1 text-lg font-bold">
            Legal Entities, Outlets, Billing Split, Mandatory Modules & Royalty Statements
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Independent franchisee tax identities, effective-dated payer allocation (HQ Consolidated / Franchisee Direct / Hybrid Split), and royalty liabilities strictly separated from SaaS fees.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="ml-auto rounded-lg bg-rose-700 px-3 py-1 font-bold text-white"
          >
            Retry
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Network Map KPI Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-semibold text-slate-500">Legal Entities</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{legalEntities.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-semibold text-slate-500">Networks & Agreements</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {networks.length} / {agreements.length}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-semibold text-slate-500">Outlets & Cloud Kitchens</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{outlets.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-semibold text-slate-500">Royalty & Fund Statements</div>
          <div className="mt-1 text-xl font-bold text-slate-900">{statements.length}</div>
        </div>
      </div>

      {/* Legal Entity Setup */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Building2 className="h-4 w-4 text-emerald-600" />
          Independent Legal & Tax Entities
        </h4>
        <form onSubmit={handleCreateEntity} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-5">
          <select
            value={entityRole}
            onChange={(e) => setEntityRole(e.target.value as 'FRANCHISOR_HQ' | 'FRANCHISEE')}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          >
            <option value="FRANCHISOR_HQ">Franchisor HQ</option>
            <option value="FRANCHISEE">Franchisee Entity</option>
          </select>
          <input
            type="text"
            required
            placeholder="Legal Business Name"
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="text"
            placeholder="Tax Registration / NTN"
            value={taxRegNo}
            onChange={(e) => setTaxRegNo(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <input
            type="email"
            required
            placeholder="Invoice Recipient Email"
            value={invoiceEmail}
            onChange={(e) => setInvoiceEmail(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <button
            type="submit"
            className="rounded-lg bg-[#101820] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Add Legal Entity
          </button>
        </form>
        {legalEntities.length > 0 && (
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            {legalEntities.map((le) => (
              <div key={le.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">{le.legalName}</span>
                  <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    {le.entityRole.replace('_', ' ')}
                  </span>
                </div>
                <div className="mt-1 text-slate-600">
                  Invoice: {le.invoiceEmail} · Tax ID: {le.taxRegistrationNo || 'Unregistered'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Billing Mode Allocation & Preview */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Scale className="h-4 w-4 text-indigo-600" />
          Billing Allocation Mode (HQ Consolidated / Franchisee Direct / Hybrid Split)
        </h4>
        {agreements.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            Create a franchise agreement first to configure effective-dated payer allocation.
          </p>
        ) : (
          <form onSubmit={handleSaveBillingAllocation} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
            <select
              value={allocAgreementId}
              onChange={(e) => setAllocAgreementId(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              {agreements.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.agreementCode} ({a.status})
                </option>
              ))}
            </select>
            <select
              value={billingMode}
              onChange={(e) =>
                setBillingMode(e.target.value as 'HQ_CONSOLIDATED' | 'FRANCHISEE_DIRECT' | 'HYBRID_SPLIT')
              }
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="HQ_CONSOLIDATED">HQ Consolidated (100% HQ)</option>
              <option value="FRANCHISEE_DIRECT">Franchisee Direct (100% Franchisee)</option>
              <option value="HYBRID_SPLIT">Hybrid Split (Custom %)</option>
            </select>
            {billingMode === 'HYBRID_SPLIT' && (
              <input
                type="number"
                min={0}
                max={100}
                value={hqSharePct}
                onChange={(e) => setHqSharePct(e.target.value)}
                placeholder="HQ Share %"
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            )}
            <button
              type="submit"
              className="rounded-lg bg-[#101820] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Publish & Preview Split
            </button>
          </form>
        )}
        {billingPreview && (
          <div className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950">
            <div className="font-bold">
              Mode: {billingPreview.billingMode.replace('_', ' ')} · Gross: {fmtPkr(billingPreview.grossBillablePaisa)} ·{' '}
              {billingPreview.balanced ? 'Exact Balance Verified' : 'Imbalanced'}
            </div>
            <div className="mt-1">
              HQ ({billingPreview.hqRecipient.legalName}): <strong>{fmtPkr(billingPreview.hqRecipient.payablePaisa)}</strong> ·
              Franchisee ({billingPreview.franchiseeRecipient.legalName}):{' '}
              <strong>{fmtPkr(billingPreview.franchiseeRecipient.payablePaisa)}</strong>
            </div>
          </div>
        )}
      </div>

      {/* Mandatory Module Controls */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <ShieldCheck className="h-4 w-4 text-emerald-600" />
          3-Level Module Inheritance (Franchisor Mandatory Controls)
        </h4>
        {networks.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            Register a franchise network to publish mandatory or optional module policies.
          </p>
        ) : (
          <form onSubmit={handlePublishPolicy} className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
            <select
              value={policyNetworkId}
              onChange={(e) => setPolicyNetworkId(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              {networks.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.networkName} ({n.networkCode})
                </option>
              ))}
            </select>
            <select
              value={policyModule}
              onChange={(e) => setPolicyModule(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="INVENTORY_SUPPLY_ERP">Inventory & Supply ERP</option>
              <option value="KITCHEN_GUEST_FLOW">Kitchen Display & Guest Flow</option>
              <option value="CRM_LOYALTY_GROWTH">CRM, Promos & Loyalty</option>
              <option value="HR_SHIFT_LOSS_PREV">HR Payroll & Shift Audit</option>
              <option value="COMPLIANCE_AI_COPILOT">Food Safety & Copilot</option>
            </select>
            <select
              value={policyLevel}
              onChange={(e) => setPolicyLevel(e.target.value as 'MANDATORY' | 'OPTIONAL' | 'PROHIBITED')}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="MANDATORY">Mandatory (Cannot Be Disabled)</option>
              <option value="OPTIONAL">Optional (Franchisee Choice)</option>
              <option value="PROHIBITED">Prohibited</option>
            </select>
            <button
              type="submit"
              className="rounded-lg bg-[#101820] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Publish Policy
            </button>
          </form>
        )}
        {policies.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {policies.map((p) => (
              <span
                key={p.id}
                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold text-slate-700"
              >
                {p.moduleCode}: {p.enforcementLevel}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Outlets & Royalty Statements Summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Store className="h-4 w-4 text-emerald-600" />
            Outlets, Branches & Cloud Kitchens
          </h4>
          {outlets.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No outlets registered in this franchise network yet.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {outlets.map((o) => (
                <div key={o.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                  <div className="flex items-center justify-between font-bold text-slate-900">
                    <span>
                      {o.outletName} ({o.outletCode})
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px]">{o.outletType}</span>
                  </div>
                  <div className="mt-1 text-slate-500">
                    Status: {o.status} · Transfers recorded: {o.transferHistory.length}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FileText className="h-4 w-4 text-indigo-600" />
            Royalty & Marketing Fund Statements
          </h4>
          {statements.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">No royalty or marketing fund statements issued yet.</p>
          ) : (
            <div className="mt-3 space-y-2">
              {statements.map((s) => (
                <div key={s.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                  <div className="flex items-center justify-between font-bold text-slate-900">
                    <span>
                      {s.periodStart} → {s.periodEnd}
                    </span>
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-800">{s.status}</span>
                  </div>
                  <div className="mt-1 text-slate-600">
                    Royalty Due: <strong>{fmtPkr(s.netRoyaltyDuePaisa)}</strong> · Marketing Fund:{' '}
                    <strong>{fmtPkr(s.netMarketingFundDuePaisa)}</strong> · Exempt Sales: {fmtPkr(s.exemptSalesPaisa)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
