import React, { useState } from 'react';
import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  KeyRound,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import type { CurrencyCode } from '../types/rektrs';

interface StaffDraft {
  name: string;
  role: 'OWNER' | 'MANAGER' | 'CASHIER' | 'CHEF' | 'WAITER';
  pin: string;
}

interface MenuDraftItem {
  name: string;
  category: 'Burgers' | 'BBQ' | 'Karahi' | 'Sides' | 'Drinks';
  station: 'Grill' | 'Tandoor' | 'Fryer' | 'Drinks' | 'Karahi';
  priceMajor: string;
  prepMinutes: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onProvisioned: (payload: {
    tenantId: string;
    sessionToken?: string;
    context: unknown;
  }) => void;
}

const SAMPLE_CSV = `Name,Category,Price,Station,PrepMinutes
Classic Smash Burger,Burgers,850,Grill,8
Chicken Malai Boti,BBQ,1150,Grill,14
Mutton Karahi (Half),Karahi,2400,Karahi,22
Masala Fries,Sides,350,Fryer,5
Mint Margarita,Drinks,320,Drinks,3`;

export const BranchOnboardingWizard: React.FC<Props> = ({
  open,
  onClose,
  apiFetch,
  onProvisioned,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1: Branch & Tax Regime
  const [tenantName, setTenantName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('PKR');
  const [packageTier, setPackageTier] = useState<'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE'>('SCALE');
  const [taxRegime, setTaxRegime] = useState<'PRA_PK' | 'FBR_PK' | 'ZATCA_SA' | 'NONE'>('PRA_PK');

  // Step 2: Owner & Custom Staff PINs
  const [ownerName, setOwnerName] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const [staffList, setStaffList] = useState<StaffDraft[]>([
    { name: '', role: 'MANAGER', pin: '' },
    { name: '', role: 'CASHIER', pin: '' },
  ]);

  // Step 3: Starter Menu (Manual or CSV)
  const [menuMode, setMenuMode] = useState<'MANUAL' | 'CSV'>('MANUAL');
  const [csvText, setCsvText] = useState('');
  const [manualItems, setManualItems] = useState<MenuDraftItem[]>([
    { name: '', category: 'Burgers', station: 'Grill', priceMajor: '850', prepMinutes: '8' },
  ]);

  // Step 4: Printer Setup
  const [printerHost, setPrinterHost] = useState('');
  const [printerPort, setPrinterPort] = useState('9100');

  if (!open) return null;

  const updateStaff = (index: number, patch: Partial<StaffDraft>) => {
    setStaffList((prev) => prev.map((s, idx) => (idx === index ? { ...s, ...patch } : s)));
  };

  const addStaffRow = () => {
    setStaffList((prev) => [...prev, { name: '', role: 'CASHIER', pin: '' }]);
  };

  const removeStaffRow = (index: number) => {
    setStaffList((prev) => prev.filter((_, idx) => idx !== index));
  };

  const updateMenuItem = (index: number, patch: Partial<MenuDraftItem>) => {
    setManualItems((prev) => prev.map((m, idx) => (idx === index ? { ...m, ...patch } : m)));
  };

  const addMenuItem = () => {
    setManualItems((prev) => [
      ...prev,
      { name: '', category: 'Burgers', station: 'Grill', priceMajor: '650', prepMinutes: '8' },
    ]);
  };

  const removeMenuItem = (index: number) => {
    setManualItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const validateCurrentStep = (): string | null => {
    if (step === 1) {
      if (!tenantName.trim()) return 'Enter your restaurant brand name.';
      if (!branchName.trim()) return 'Enter your branch name (e.g., DHA Phase 5).';
    }
    if (step === 2) {
      if (!ownerName.trim()) return 'Enter the branch owner full name.';
      if (!/^\d{4,6}$/.test(ownerPin.trim())) return 'Owner PIN must be 4 to 6 numeric digits.';
      const usedPins = new Set<string>([ownerPin.trim()]);
      for (const st of staffList) {
        if (!st.name.trim() && !st.pin.trim()) continue;
        if (!st.name.trim()) return 'Every staff row with a PIN must include a name.';
        if (!/^\d{4,6}$/.test(st.pin.trim())) return `PIN for ${st.name.trim()} must be 4 to 6 digits.`;
        if (usedPins.has(st.pin.trim())) return `Duplicate PIN detected for ${st.name.trim()}. Each staff member needs a unique PIN.`;
        usedPins.add(st.pin.trim());
      }
    }
    return null;
  };

  const handleNext = () => {
    const err = validateCurrentStep();
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setStep((s) => (s < 4 ? ((s + 1) as 1 | 2 | 3 | 4) : s));
  };

  const handleSubmit = async () => {
    const err = validateCurrentStep();
    if (err) {
      setError(err);
      return;
    }
    setSubmitting(true);
    setError(null);

    try {
      const validStaff = staffList
        .filter((s) => s.name.trim() && /^\d{4,6}$/.test(s.pin.trim()))
        .map((s) => ({ name: s.name.trim(), role: s.role, pin: s.pin.trim() }));

      const validManualMenu =
        menuMode === 'MANUAL'
          ? manualItems
              .filter((m) => m.name.trim())
              .map((m) => ({
                name: m.name.trim(),
                category: m.category,
                station: m.station,
                pricePaisa: Math.max(100, Math.round(Number(m.priceMajor || 0) * 100)),
                prepMinutes: Math.max(1, Math.round(Number(m.prepMinutes || 8))),
              }))
          : [];

      const res = await apiFetch('/api/v1/onboarding/provision-branch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantName: tenantName.trim(),
          branchName: branchName.trim(),
          currency,
          packageTier,
          taxRegime,
          ownerName: ownerName.trim(),
          ownerPin: ownerPin.trim(),
          staff: validStaff,
          menuItems: validManualMenu,
          menuCsv: menuMode === 'CSV' ? csvText : undefined,
          printerHost: printerHost.trim() || undefined,
          printerPort: Number(printerPort) || 9100,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.message || 'Could not provision production branch.');
        return;
      }
      onProvisioned({
        tenantId: data.tenant.id,
        sessionToken: data.sessionToken,
        context: data.context,
      });
      onClose();
    } catch {
      setError('Network error while provisioning branch.');
    } finally {
      setSubmitting(false);
    }
  };

  const stepLabels = [
    { num: 1, title: 'Branch & Tax', icon: Building2 },
    { num: 2, title: 'Owner & Staff PINs', icon: KeyRound },
    { num: 3, title: 'Menu Import', icon: FileSpreadsheet },
    { num: 4, title: 'Printer & Launch', icon: Printer },
  ] as const;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950 text-white flex items-center justify-between border-b border-slate-800">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              Production Branch Onboarding
            </p>
            <h2 className="text-base font-bold mt-0.5">
              Provision Clean Production Branch (Zero Demo Data)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Close wizard"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Bar */}
        <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50">
          {stepLabels.map(({ num, title, icon: Icon }) => {
            const active = step === num;
            const completed = step > num;
            return (
              <button
                key={num}
                type="button"
                onClick={() => {
                  if (num < step) {
                    setError(null);
                    setStep(num);
                  }
                }}
                className={`px-3 py-3 text-left border-r last:border-r-0 border-slate-200 flex items-center gap-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-white text-slate-950'
                    : completed
                      ? 'bg-emerald-50/70 text-emerald-800 cursor-pointer'
                      : 'text-slate-400'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-bold shrink-0 ${
                    active
                      ? 'bg-slate-950 text-white'
                      : completed
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {completed ? <Check className="w-3 h-3" /> : num}
                </span>
                <Icon className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
                <span className="truncate">{title}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
              {error}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Restaurant / Brand Name *
                  </label>
                  <input
                    type="text"
                    value={tenantName}
                    onChange={(e) => setTenantName(e.target.value)}
                    placeholder="e.g. Salt & Charcoal Kitchen"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Branch Name *
                  </label>
                  <input
                    type="text"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    placeholder="e.g. DHA Phase 6 Flagship"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Currency
                  </label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="PKR">PKR (Rs)</option>
                    <option value="SAR">SAR (SR)</option>
                    <option value="AED">AED (AED)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="KWD">KWD</option>
                    <option value="BHD">BHD</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Tax Regime
                  </label>
                  <select
                    value={taxRegime}
                    onChange={(e) => setTaxRegime(e.target.value as typeof taxRegime)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="PRA_PK">PRA Punjab (16% Cash / 5% Card)</option>
                    <option value="FBR_PK">FBR Tier-1 POS</option>
                    <option value="ZATCA_SA">ZATCA Saudi VAT (15%)</option>
                    <option value="NONE">Tax Exempt / Custom</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Module Tier
                  </label>
                  <select
                    value={packageTier}
                    onChange={(e) => setPackageTier(e.target.value as typeof packageTier)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="STARTER">Starter (Core Till)</option>
                    <option value="GROWTH">Growth (+KDS, Stock, Pulse)</option>
                    <option value="SCALE">Scale (Full Operations)</option>
                    <option value="ENTERPRISE">Enterprise (All Modules)</option>
                  </select>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                Your new production branch starts completely clean in Cloud SQL: zero sample orders, zero fake accounting entries, and zero default demo PINs.
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Primary Branch Owner (Required)
                  </span>
                  <span className="text-[11px] font-medium text-emerald-700">
                    PIN hashed via scrypt
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Owner Full Name *
                    </label>
                    <input
                      type="text"
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="e.g. Salman Tariq"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Owner 4–6 Digit PIN *
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={ownerPin}
                      onChange={(e) => setOwnerPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter custom PIN"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-mono tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Additional Staff Accounts (Optional)
                  </h3>
                  <button
                    type="button"
                    onClick={addStaffRow}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 hover:text-emerald-700 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Staff
                  </button>
                </div>

                {staffList.map((st, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-lg p-2.5"
                  >
                    <input
                      type="text"
                      value={st.name}
                      onChange={(e) => updateStaff(idx, { name: e.target.value })}
                      placeholder="Staff Name"
                      className="col-span-5 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                    <select
                      value={st.role}
                      onChange={(e) => updateStaff(idx, { role: e.target.value as StaffDraft['role'] })}
                      className="col-span-3 px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    >
                      <option value="MANAGER">Manager</option>
                      <option value="CASHIER">Cashier</option>
                      <option value="CHEF">Head Chef</option>
                      <option value="WAITER">Waiter</option>
                    </select>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={st.pin}
                      onChange={(e) => updateStaff(idx, { pin: e.target.value.replace(/\D/g, '') })}
                      placeholder="4-6 digit PIN"
                      className="col-span-3 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => removeStaffRow(idx)}
                      className="col-span-1 p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Remove staff"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
                  <button
                    type="button"
                    onClick={() => setMenuMode('MANUAL')}
                    className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                      menuMode === 'MANUAL' ? 'bg-slate-950 text-white' : 'text-slate-600'
                    }`}
                  >
                    Manual Menu Entry
                  </button>
                  <button
                    type="button"
                    onClick={() => setMenuMode('CSV')}
                    className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                      menuMode === 'CSV' ? 'bg-slate-950 text-white' : 'text-slate-600'
                    }`}
                  >
                    Bulk CSV Paste
                  </button>
                </div>
                {menuMode === 'CSV' ? (
                  <button
                    type="button"
                    onClick={() => setCsvText(SAMPLE_CSV)}
                    className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                  >
                    Load CSV Template
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={addMenuItem}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 hover:text-emerald-700 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Dish
                  </button>
                )}
              </div>

              {menuMode === 'MANUAL' ? (
                <div className="space-y-2">
                  {manualItems.map((m, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-12 gap-2 items-center bg-slate-50 border border-slate-200 rounded-lg p-2.5"
                    >
                      <input
                        type="text"
                        value={m.name}
                        onChange={(e) => updateMenuItem(idx, { name: e.target.value })}
                        placeholder="Dish Name"
                        className="col-span-4 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <select
                        value={m.category}
                        onChange={(e) =>
                          updateMenuItem(idx, { category: e.target.value as MenuDraftItem['category'] })
                        }
                        className="col-span-3 px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="Burgers">Burgers</option>
                        <option value="BBQ">BBQ</option>
                        <option value="Karahi">Karahi</option>
                        <option value="Sides">Sides</option>
                        <option value="Drinks">Drinks</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={m.priceMajor}
                        onChange={(e) => updateMenuItem(idx, { priceMajor: e.target.value })}
                        placeholder={`Price (${currency})`}
                        className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white tabular-nums"
                      />
                      <select
                        value={m.station}
                        onChange={(e) =>
                          updateMenuItem(idx, { station: e.target.value as MenuDraftItem['station'] })
                        }
                        className="col-span-2 px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="Grill">Grill</option>
                        <option value="Tandoor">Tandoor</option>
                        <option value="Fryer">Fryer</option>
                        <option value="Karahi">Karahi</option>
                        <option value="Drinks">Drinks</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => removeMenuItem(idx)}
                        className="col-span-1 p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        aria-label="Remove dish"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  <p className="text-[11px] text-slate-500">
                    Leave blank if you prefer to configure your menu later from Inventory & Menu Management.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <textarea
                    rows={7}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    placeholder="Name,Category,Price,Station,PrepMinutes"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                  <p className="text-[11px] text-slate-500">
                    Format: Name, Category (Burgers/BBQ/Karahi/Sides/Drinks), Price in {currency}, Station, PrepMinutes.
                  </p>
                </div>
              )}
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Thermal LAN Receipt Printer IP (Optional)
                  </label>
                  <input
                    type="text"
                    value={printerHost}
                    onChange={(e) => setPrinterHost(e.target.value)}
                    placeholder="e.g. 192.168.1.200 (leave blank for OS/USB print)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    ESC/POS Port
                  </label>
                  <input
                    type="number"
                    value={printerPort}
                    onChange={(e) => setPrinterPort(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <p className="font-bold text-slate-900 uppercase tracking-wider text-[11px]">
                  Provisioning Summary
                </p>
                <div className="grid grid-cols-2 gap-y-1.5 text-slate-600">
                  <span>Brand & Branch:</span>
                  <span className="font-semibold text-slate-900">
                    {tenantName} — {branchName}
                  </span>
                  <span>Currency & Tax:</span>
                  <span className="font-semibold text-slate-900">
                    {currency} · {taxRegime}
                  </span>
                  <span>Owner Account:</span>
                  <span className="font-semibold text-slate-900">
                    {ownerName} (Custom PIN hashed)
                  </span>
                  <span>Additional Staff:</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {staffList.filter((s) => s.name.trim() && s.pin.trim()).length} configured
                  </span>
                  <span>External Gateways:</span>
                  <span className="font-semibold text-amber-700">
                    Unconfigured (Add live keys in Integrations after launch)
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            disabled={step === 1 || submitting}
            onClick={() => {
              setError(null);
              setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s));
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Back
          </button>

          {step < 4 ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-950 text-white hover:bg-slate-800 cursor-pointer"
            >
              Continue <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              {submitting ? 'Provisioning Branch...' : 'Launch Production Branch'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
