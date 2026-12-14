import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ExternalLink, LogOut, Plus, Trash2 } from 'lucide-react';
import { BrandLogo, ErrorBanner, LoadingRows } from '../components/UiPrimitives';
import { useZillBill } from '../context/ZillBillContext';
import { ApiError, zillBillApi } from '../lib/api';
import { PKCE_STORAGE_KEYS } from '../lib/auth';
import { formatMonthlyPkrFromPaisa, rupeesInputToPaisa } from '../lib/format';
import { useDocumentMeta, useRouter, ZbLink } from '../lib/router';
import type { PlanId } from '../types';

interface DraftMenuRow {
  id: string;
  name: string;
  priceRupees: string;
}

export function OnboardingPage() {
  const { navigate } = useRouter();
  const { session, sessionLoading, packages, packagesLoading, startLogin, logout, notify } = useZillBill();

  const [checkingExisting, setCheckingExisting] = useState(true);
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [plan, setPlan] = useState<PlanId>(() => {
    const saved = sessionStorage.getItem(PKCE_STORAGE_KEYS.preferredPlan);
    if (saved === 'starter' || saved === 'growth' || saved === 'pro') return saved;
    return 'growth';
  });
  const [sendqonAddon, setSendqonAddon] = useState(false);

  const [restaurantName, setRestaurantName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [branchName, setBranchName] = useState('Main Branch');
  const [tablesCount, setTablesCount] = useState('12');

  const [menuRows, setMenuRows] = useState<DraftMenuRow[]>([
    { id: 'm1', name: 'Signature Dish', priceRupees: '1450' },
    { id: 'm2', name: 'House Beverage', priceRupees: '350' },
  ]);
  const [staffPin, setStaffPin] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useDocumentMeta({
    title: 'Workspace Setup — Zill Bill',
    description: 'Configure your Zill Bill restaurant plan, branch, tables, starter menu items, and staff PIN.',
    canonicalPath: '/onboarding',
  });

  useEffect(() => {
    if (sessionLoading) return;
    if (!session.authenticated) {
      setCheckingExisting(false);
      return;
    }
    if (session.name && !ownerName) {
      setOwnerName(session.name);
    }
    let active = true;
    void zillBillApi
      .getDashboard()
      .then((dash) => {
        if (!active) return;
        // Onboarding NEVER repeats once a tenant exists
        if (dash.onboarded) {
          navigate('/dashboard', { replace: true });
        } else {
          setCheckingExisting(false);
        }
      })
      .catch(() => {
        if (active) setCheckingExisting(false);
      });
    return () => {
      active = false;
    };
  }, [navigate, ownerName, session.authenticated, session.name, sessionLoading]);

  const addMenuRow = () => {
    setMenuRows((prev) => [
      ...prev,
      { id: `m_${Date.now()}_${prev.length}`, name: '', priceRupees: '' },
    ]);
  };

  const removeMenuRow = (id: string) => {
    setMenuRows((prev) => prev.filter((r) => r.id !== id));
  };

  const updateMenuRow = (id: string, field: 'name' | 'priceRupees', value: string) => {
    setMenuRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const validateStep2 = (): boolean => {
    if (restaurantName.trim().length < 2) {
      setError('Enter your restaurant name (at least 2 characters).');
      return false;
    }
    if (branchName.trim().length < 2) {
      setError('Enter your primary branch name.');
      return false;
    }
    const tables = Number.parseInt(tablesCount, 10);
    if (!Number.isInteger(tables) || tables < 0 || tables > 500) {
      setError('Tables count must be a whole number between 0 and 500.');
      return false;
    }
    setError(null);
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validateStep2()) {
      setStep(2);
      return;
    }
    if (!/^\d{4,6}$/.test(staffPin.trim())) {
      setError('Staff PIN must be 4 to 6 numeric digits.');
      return;
    }

    const menuItems = menuRows
      .map((r) => ({
        name: r.name.trim(),
        price_paisa: rupeesInputToPaisa(r.priceRupees),
      }))
      .filter((item) => item.name.length > 0);

    setSubmitting(true);
    try {
      await zillBillApi.submitOnboarding({
        restaurant_name: restaurantName.trim(),
        plan,
        sendqon_addon: sendqonAddon,
        onboarding: {
          owner_name: ownerName.trim() || undefined,
          branch_name: branchName.trim(),
          tables_count: Number.parseInt(tablesCount, 10) || 0,
          menu_items: menuItems,
          staff_pin: staffPin.trim(),
        },
      });
      sessionStorage.removeItem(PKCE_STORAGE_KEYS.preferredPlan);
      notify('Your Zill Bill restaurant workspace is ready.', 'success');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to complete workspace setup.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8F3] text-[#101820] flex flex-col">
      {/* Header: Dashboard + Log out when logged in; Log in + Book a Demo when logged out */}
      <header className="border-b border-[#101820]/10 bg-white">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 h-[68px] flex items-center justify-between gap-6">
          <ZbLink to="/" ariaLabel="Zill Bill Home" className="inline-flex items-center min-h-[44px]">
            <BrandLogo variant="dark" className="h-7 w-auto" />
          </ZbLink>
          <div className="flex items-center gap-3">
            {session.authenticated ? (
              <>
                <ZbLink
                  to="/dashboard"
                  className="inline-flex items-center min-h-[44px] px-3.5 text-sm font-semibold text-[#101820] hover:text-[#64748B] whitespace-nowrap"
                >
                  Dashboard
                </ZbLink>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-lg border border-[#101820]/15 text-sm font-semibold text-[#101820] hover:bg-[#F7F8F3] whitespace-nowrap"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Log out
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void startLogin({ returnTo: '/onboarding' })}
                  className="min-h-[44px] px-4 text-sm font-semibold text-[#101820] whitespace-nowrap"
                >
                  Log in
                </button>
                <ZbLink
                  to="/book-demo"
                  className="inline-flex items-center min-h-[44px] px-4 rounded-lg bg-[#C8F546] text-sm font-bold text-[#101820] whitespace-nowrap"
                >
                  Book a Demo
                </ZbLink>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-3xl px-4 sm:px-6 py-10 sm:py-14">
        {sessionLoading || checkingExisting ? (
          <div className="rounded-2xl border border-[#101820]/10 bg-white p-8">
            <LoadingRows rows={5} />
          </div>
        ) : !session.authenticated ? (
          <div className="rounded-2xl border border-[#101820]/12 bg-white p-8 sm:p-10 text-center space-y-4">
            <h1 className="text-2xl font-bold text-[#101820]">Sign in to set up your restaurant</h1>
            <p className="text-sm text-[#64748B] max-w-md mx-auto">
              Onboarding requires an active Keycloak session so your tenant workspace links straight to your owner account.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => void startLogin({ returnTo: '/onboarding' })}
                className="min-h-[48px] px-6 py-3 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635]"
              >
                Continue to Keycloak Sign-In
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <p className="text-xs font-semibold text-[#64748B]">
                One-Time Workspace Setup · Signed in as {session.email}
              </p>
              <h1 className="mt-1.5 text-3xl font-extrabold tracking-tight text-[#101820]">
                Configure your Zill Bill restaurant
              </h1>
              <p className="mt-2 text-sm text-[#64748B]">
                Launch first with a 3-day free trial. Your first invoice is created unpaid and settled afterwards.
              </p>
            </div>

            {/* Step Indicator */}
            <nav aria-label="Onboarding steps" className="grid grid-cols-3 gap-2">
              {[
                { num: 1 as const, label: '01. Choose plan' },
                { num: 2 as const, label: '02. Restaurant & branch' },
                { num: 3 as const, label: '03. Menu & staff PIN' },
              ].map((s) => (
                <button
                  key={s.num}
                  type="button"
                  onClick={() => {
                    if (s.num <= step || (s.num === 3 && validateStep2())) {
                      setError(null);
                      setStep(s.num);
                    }
                  }}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    step === s.num
                      ? 'border-[#101820] bg-[#101820] text-[#C8F546]'
                      : step > s.num
                        ? 'border-[#101820]/20 bg-white text-[#101820]'
                        : 'border-[#101820]/10 bg-white/60 text-[#64748B]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </nav>

            {error && <ErrorBanner title="Check your setup details" message={error} />}

            {/* STEP 1: Choose Plan */}
            {step === 1 && (
              <div className="rounded-2xl border border-[#101820]/12 bg-white p-6 sm:p-7 space-y-6">
                <div>
                  <h2 className="text-lg font-bold text-[#101820]">Select your plan</h2>
                  <p className="text-sm text-[#64748B] mt-1">
                    All three plans include unlimited staff users and a 3-day free trial.
                  </p>
                </div>

                {packagesLoading && !packages ? (
                  <LoadingRows rows={3} />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {(packages?.plans || []).map((p) => {
                      const selected = plan === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setPlan(p.id as PlanId)}
                          aria-pressed={selected}
                          className={`rounded-xl border p-5 text-left transition-colors flex flex-col justify-between ${
                            selected
                              ? 'border-[#101820] bg-[#101820] text-[#F7F8F3]'
                              : 'border-[#101820]/12 bg-[#F7F8F3] text-[#101820] hover:border-[#101820]/30'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-base font-bold">{p.name}</span>
                              {selected && <Check className="h-4 w-4 text-[#C8F546]" aria-hidden="true" />}
                            </div>
                            <p className={`mt-2 text-lg font-extrabold font-mono-tabular ${selected ? 'text-[#C8F546]' : 'text-[#101820]'}`}>
                              {formatMonthlyPkrFromPaisa(p.monthly_paisa)}
                            </p>
                            <p className={`mt-1 text-xs ${selected ? 'text-[#F7F8F3]/75' : 'text-[#64748B]'}`}>
                              {p.branches === 1 ? '1 branch' : `Up to ${p.branches} branches`} · {p.trial_days}-day trial
                            </p>
                          </div>
                          <p className={`mt-4 text-xs leading-relaxed ${selected ? 'text-[#F7F8F3]/80' : 'text-[#64748B]'}`}>
                            {p.products.join(', ')}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="rounded-xl border border-[#101820]/10 bg-[#F7F8F3] p-4">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sendqonAddon}
                      onChange={(e) => setSendqonAddon(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-[#101820]/30 accent-[#101820]"
                    />
                    <span className="text-sm text-[#101820]">
                      <span className="font-semibold">Indicate interest in Sendqon WhatsApp integration</span>
                      <span className="block text-xs text-[#64748B] mt-1">
                        Does not change your Zill Bill invoice. Sendqon plans and billing are managed separately at{' '}
                        <a
                          href="https://sendqon.rektrs.com"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline font-medium text-[#101820] inline-flex items-center gap-0.5"
                        >
                          sendqon.rektrs.com
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                        .
                      </span>
                    </span>
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-2 min-h-[48px] px-6 py-2.5 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635]"
                  >
                    Continue to Restaurant Details
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2: Restaurant & Branch */}
            {step === 2 && (
              <div className="rounded-2xl border border-[#101820]/12 bg-white p-6 sm:p-7 space-y-5">
                <div>
                  <h2 className="text-lg font-bold text-[#101820]">Restaurant & branch details</h2>
                  <p className="text-sm text-[#64748B] mt-1">
                    Your restaurant name provisions your dedicated subdomain (<span className="font-mono-tabular">&lt;slug&gt;.zillbill.com</span>).
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label htmlFor="ob-restaurant" className="block text-xs font-semibold text-[#101820] mb-1.5">
                      Restaurant name *
                    </label>
                    <input
                      id="ob-restaurant"
                      type="text"
                      required
                      value={restaurantName}
                      onChange={(e) => setRestaurantName(e.target.value)}
                      placeholder="e.g. Copper Kettle Bistro"
                      className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 px-3.5 text-sm text-[#101820]"
                    />
                  </div>

                  <div>
                    <label htmlFor="ob-owner" className="block text-xs font-semibold text-[#101820] mb-1.5">
                      Owner name
                    </label>
                    <input
                      id="ob-owner"
                      type="text"
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="Full name"
                      className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 px-3.5 text-sm text-[#101820]"
                    />
                  </div>

                  <div>
                    <label htmlFor="ob-branch" className="block text-xs font-semibold text-[#101820] mb-1.5">
                      Primary branch name *
                    </label>
                    <input
                      id="ob-branch"
                      type="text"
                      required
                      value={branchName}
                      onChange={(e) => setBranchName(e.target.value)}
                      placeholder="e.g. Gulberg Main Branch"
                      className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 px-3.5 text-sm text-[#101820]"
                    />
                  </div>

                  <div>
                    <label htmlFor="ob-tables" className="block text-xs font-semibold text-[#101820] mb-1.5">
                      Dining tables count *
                    </label>
                    <input
                      id="ob-tables"
                      type="number"
                      min={0}
                      max={500}
                      required
                      value={tablesCount}
                      onChange={(e) => setTablesCount(e.target.value)}
                      className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 px-3.5 text-sm font-mono-tabular text-[#101820]"
                    />
                    <p className="mt-1 text-xs text-[#64748B]">Enter 0 for takeaway or cloud-kitchen counters.</p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setStep(1);
                    }}
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#101820]/15 text-sm font-semibold text-[#101820]"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (validateStep2()) setStep(3);
                    }}
                    className="inline-flex items-center gap-2 min-h-[48px] px-6 py-2.5 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635]"
                  >
                    Continue to Menu & PIN
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: Menu Items & Staff PIN (NO password step) */}
            {step === 3 && (
              <div className="rounded-2xl border border-[#101820]/12 bg-white p-6 sm:p-7 space-y-6">
                <div>
                  <h2 className="text-lg font-bold text-[#101820]">Starter menu items & floor staff PIN</h2>
                  <p className="text-sm text-[#64748B] mt-1">
                    Add a few initial menu items (entered in PKR, stored in exact integer paisa) and choose a 4–6 digit PIN for staff terminal access.
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#101820]">Starter menu items</span>
                    <button
                      type="button"
                      onClick={addMenuRow}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-[#101820]/15 text-xs font-semibold text-[#101820] hover:bg-[#F7F8F3]"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add item
                    </button>
                  </div>

                  {menuRows.map((row, idx) => (
                    <div key={row.id} className="grid grid-cols-12 gap-2.5 items-center">
                      <div className="col-span-7">
                        <input
                          type="text"
                          aria-label={`Menu item ${idx + 1} name`}
                          value={row.name}
                          onChange={(e) => updateMenuRow(row.id, 'name', e.target.value)}
                          placeholder="Item name (e.g. Chicken Karahi)"
                          className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 px-3 text-sm text-[#101820]"
                        />
                      </div>
                      <div className="col-span-4">
                        <input
                          type="number"
                          min={0}
                          step="1"
                          aria-label={`Menu item ${idx + 1} price in PKR`}
                          value={row.priceRupees}
                          onChange={(e) => updateMenuRow(row.id, 'priceRupees', e.target.value)}
                          placeholder="PKR"
                          className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 px-3 text-sm font-mono-tabular text-[#101820]"
                        />
                      </div>
                      <div className="col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => removeMenuRow(row.id)}
                          disabled={menuRows.length <= 1}
                          aria-label={`Remove menu item ${idx + 1}`}
                          className="min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:text-red-700 disabled:opacity-30"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="pt-4 border-t border-[#101820]/10">
                  <label htmlFor="ob-pin" className="block text-xs font-semibold text-[#101820] mb-1.5">
                    Floor staff PIN (4–6 digits) *
                  </label>
                  <input
                    id="ob-pin"
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]{4,6}"
                    maxLength={6}
                    required
                    value={staffPin}
                    onChange={(e) => setStaffPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="e.g. 2468"
                    className="w-full max-w-xs min-h-[48px] rounded-lg border border-[#101820]/15 px-4 text-base font-mono-tabular tracking-[0.25em] text-[#101820]"
                  />
                  <p className="mt-1.5 text-xs text-[#64748B]">
                    Used by cashiers, chefs, and waiters to unlock your restaurant subdomain surfaces. Never replaces your Keycloak owner account.
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setStep(2);
                    }}
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#101820]/15 text-sm font-semibold text-[#101820]"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635] disabled:opacity-60"
                  >
                    {submitting ? 'Creating workspace...' : 'Launch My Restaurant Workspace'}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
      </main>
    </div>
  );
}
