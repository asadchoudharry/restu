import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import { AppShell } from './AppShell';
import { useAuth } from '@zb/context/AuthContext';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  ApiError,
  getDashboard,
  getPackages,
  submitOnboarding,
  checkSlugAvailability,
  type SlugAvailability,
  type PackagePlan,
  type PlanId,
} from '@zb/lib/api';
import { formatMonthlyPaisa, pkrInputToPaisa } from '@zb/lib/money';

interface MenuDraftRow {
  id: string;
  name: string;
  pricePkr: string;
}

const STEP_LABELS = ['Choose Plan', 'Restaurant & Branch', 'Starter Menu', 'Staff PIN & Launch'] as const;

const SAMPLE_MENU_TEMPLATES: Record<string, Array<{ name: string; pricePkr: string }>> = {
  'Desi BBQ & Karahi': [
    { name: 'Charcoal Chicken Karahi (Full)', pricePkr: '2450' },
    { name: 'Mutton Shinwari Handi', pricePkr: '3200' },
    { name: 'Malai Boti Platter (8 pcs)', pricePkr: '1350' },
    { name: 'Garlic Naan', pricePkr: '140' },
    { name: 'Fresh Mint Margarita', pricePkr: '420' },
  ],
  'Fast Food & Burger': [
    { name: 'Double Smash Beef Burger', pricePkr: '1190' },
    { name: 'Crispy Zinger Fillet Burger', pricePkr: '790' },
    { name: 'Loaded Cheese Fries', pricePkr: '550' },
    { name: 'Crispy Broast (Quarter)', pricePkr: '680' },
    { name: 'Soft Drink (345ml)', pricePkr: '180' },
  ],
  'Cafe & Bakery': [
    { name: 'Iced Spanish Latte', pricePkr: '720' },
    { name: 'Flat White (Double Shot)', pricePkr: '590' },
    { name: 'Butter Croissant', pricePkr: '480' },
    { name: 'Belgian Chocolate Fudge Cake', pricePkr: '650' },
    { name: 'Club Sandwich with Fries', pricePkr: '950' },
  ],
  'Pizza & Pasta': [
    { name: 'Wood-Fired Margherita (12")', pricePkr: '1550' },
    { name: 'Chicken Fajita Supreme (14")', pricePkr: '2150' },
    { name: 'Fettuccine Alfredo Pasta', pricePkr: '1380' },
    { name: 'Garlic Bread with Cheese', pricePkr: '520' },
    { name: 'Peach Iced Tea', pricePkr: '390' },
  ],
};

export function OnboardingPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { session } = useAuth();
  const { toast } = useFeedback();

  const initialPlanParam = searchParams.get('plan');
  const initialPlan: PlanId =
    initialPlanParam === 'starter' || initialPlanParam === 'pro' ? initialPlanParam : 'growth';

  const [checking, setChecking] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [plans, setPlans] = useState<PackagePlan[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [step, setStep] = useState(0);
  const [selectedPlan, setSelectedPlan] = useState<PlanId>(initialPlan);
  const [sendqonAddon, setSendqonAddon] = useState(false);
  const [restaurantName, setRestaurantName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [slugStatus, setSlugStatus] = useState<SlugAvailability | null>(null);
  const [slugChecking, setSlugChecking] = useState(false);
  const [ownerName, setOwnerName] = useState('');
  const [branchName, setBranchName] = useState('Main Branch');
  const [tablesCount, setTablesCount] = useState('12');
  const [menuRows, setMenuRows] = useState<MenuDraftRow[]>([
    { id: 'item-1', name: 'Chicken Karahi (Full)', pricePkr: '2400' },
    { id: 'item-2', name: 'Garlic Naan', pricePkr: '140' },
  ]);
  const [staffPin, setStaffPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const init = async () => {
      setChecking(true);
      setLoadError(null);
      try {
        const [dash, pkg] = await Promise.all([getDashboard(), getPackages()]);
        if (!active) return;
        // Onboarding never repeats once a tenant already exists
        if (dash.onboarded) {
          navigate('/dashboard', { replace: true });
          return;
        }
        setPlans(pkg.plans);
        if (dash.user?.name) {
          setOwnerName(dash.user.name);
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          setAuthRequired(true);
        } else {
          setLoadError(err instanceof Error ? err.message : 'Unable to load onboarding setup.');
        }
      } finally {
        if (active) setChecking(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [navigate]);

  useEffect(() => {
    if (!slugEdited) {
      setSlug(
        restaurantName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 36)
      );
    }
  }, [restaurantName, slugEdited]);

  useEffect(() => {
    if (!slug || slug.length < 3) {
      setSlugStatus(null);
      return;
    }
    setSlugChecking(true);
    const timer = window.setTimeout(() => {
      checkSlugAvailability(slug)
        .then((res) => setSlugStatus(res))
        .catch(() => setSlugStatus(null))
        .finally(() => setSlugChecking(false));
    }, 450);
    return () => window.clearTimeout(timer);
  }, [slug]);

  const addMenuRow = () => {
    setMenuRows((prev) => [...prev, { id: `item-${Date.now()}`, name: '', pricePkr: '' }]);
  };

  const removeMenuRow = (id: string) => {
    setMenuRows((prev) => prev.filter((row) => row.id !== id));
  };

  const updateMenuRow = (id: string, field: 'name' | 'pricePkr', value: string) => {
    setMenuRows((prev) => prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  };

  const validateStep = (targetStep: number): string | null => {
    if (targetStep === 1) {
      if (restaurantName.trim().length < 2) return 'Please enter your restaurant name (at least 2 characters).';
      if (branchName.trim().length < 2) return 'Please enter your branch name.';
      if (slugStatus && !slugStatus.available) return slugStatus.message + ' Pick an available address below.';
      const tables = Number(tablesCount);
      if (!Number.isInteger(tables) || tables < 0 || tables > 500) {
        return 'Enter a valid table count (0 for takeaway-only up to 500).';
      }
    }
    if (targetStep === 2) {
      const validItems = menuRows.filter((r) => r.name.trim().length > 0);
      if (validItems.length === 0) return 'Add at least one starter menu item before continuing.';
    }
    if (targetStep === 3) {
      if (!/^\d{4,6}$/.test(staffPin.trim())) {
        return 'Staff PIN must be 4 to 6 numeric digits (e.g. 1234).';
      }
    }
    return null;
  };

  const handleNext = () => {
    const err = validateStep(step);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setStep((prev) => Math.min(STEP_LABELS.length - 1, prev + 1));
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    for (let s = 1; s <= 3; s += 1) {
      const err = validateStep(s);
      if (err) {
        setFormError(err);
        setStep(s);
        return;
      }
    }

    setFormError(null);
    setSubmitting(true);
    try {
      const cleanedMenu = menuRows
        .filter((r) => r.name.trim().length > 0)
        .map((r) => {
          const pricePaisa = pkrInputToPaisa(r.pricePkr);
          return pricePaisa !== undefined
            ? { name: r.name.trim(), price_paisa: pricePaisa }
            : { name: r.name.trim() };
        });

      const res = await submitOnboarding({
        restaurant_name: restaurantName.trim(),
        slug: slug.trim() || undefined,
        plan: selectedPlan,
        sendqon_addon: sendqonAddon,
        onboarding: {
          owner_name: ownerName.trim() || undefined,
          branch_name: branchName.trim(),
          tables_count: Number(tablesCount) || 0,
          menu_items: cleanedMenu,
          staff_pin: staffPin.trim(),
        },
      });

      toast.success(
        res.existed
          ? 'Your restaurant workspace already exists—opening your dashboard.'
          : 'Your restaurant workspace is provisioned with a 3-day free trial.'
      );
      navigate('/dashboard', { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete onboarding. Please review your details.';
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <AppShell title="Workspace Setup" subtitle="Preparing your restaurant onboarding" hideSidebarNav>
        <div className="max-w-3xl mx-auto py-16 text-center space-y-4">
          <Loader2 className="w-6 h-6 animate-spin text-[#101820] mx-auto" aria-hidden="true" />
          <p className="text-sm text-[#475569]">Checking your account status…</p>
        </div>
      </AppShell>
    );
  }

  if (authRequired) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-white border border-[#101820]/12 p-8 space-y-5 text-center">
          <h1 className="text-xl font-bold text-[#101820]">Sign in to set up your restaurant</h1>
          <p className="text-sm text-[#475569]">
            Log in or create your restaurant owner account with email & password or Google to launch your live Zill Bill workspace.
          </p>
          <div className="space-y-2.5">
            <Link
              to={`/signup?plan=${encodeURIComponent(selectedPlan)}`}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15"
            >
              <span>Create Account & Start Trial</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
            <Link
              to="/login?returnTo=/onboarding"
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] rounded-lg border border-[#101820]/15"
            >
              <span>Already have an account? Log in</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <AppShell title="Workspace Setup" hideSidebarNav>
        <div className="max-w-xl mx-auto rounded-2xl bg-white border border-red-200 p-8 text-center space-y-4">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <h2 className="text-lg font-bold text-[#101820]">Could not load onboarding</h2>
          <p className="text-sm text-[#475569]">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[44px] px-4 py-2.5 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            Retry
          </button>
        </div>
      </AppShell>
    );
  }

  const activePlanObj = plans.find((p) => p.id === selectedPlan);

  return (
    <AppShell
      title="Set up your restaurant workspace"
      subtitle={`Signed in as ${session.email || 'workspace owner'} · 3-day free trial included`}
      hideSidebarNav
    >
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Step Progress Strip */}
        <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Onboarding steps">
          {STEP_LABELS.map((label, idx) => {
            const done = idx < step;
            const current = idx === step;
            return (
              <li key={label}>
                <button
                  type="button"
                  onClick={() => {
                    if (idx < step) {
                      setFormError(null);
                      setStep(idx);
                    }
                  }}
                  disabled={idx > step}
                  className={`w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl border text-xs transition-colors ${
                    current
                      ? 'bg-[#101820] text-white border-[#101820]'
                      : done
                        ? 'bg-white text-[#101820] border-[#101820]/15 hover:border-[#101820]/35 cursor-pointer'
                        : 'bg-[#F7F8F3] text-[#64748B] border-[#101820]/8 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-mono-tabular ${current ? 'text-[#C8F546]' : 'text-[#64748B]'}`}>
                      0{idx + 1}
                    </span>
                    {done && <Check className="w-3.5 h-3.5 text-[#059669]" aria-hidden="true" />}
                  </div>
                  <div className="font-semibold mt-1 truncate">{label}</div>
                </button>
              </li>
            );
          })}
        </ol>

        <form onSubmit={handleLaunch} className="rounded-2xl bg-white border border-[#101820]/12 p-6 sm:p-8 space-y-7">
          {/* STEP 1: Choose Plan */}
          {step === 0 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold text-[#101820]">Choose your Zill Bill plan</h2>
                <p className="text-sm text-[#475569]">
                  Start immediately with a 3-day free trial. Your initial monthly invoice is created unpaid and verified afterwards.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {plans.map((plan) => {
                  const isSelected = selectedPlan === plan.id;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setSelectedPlan(plan.id)}
                      className={`text-left p-5 rounded-xl border transition-all flex flex-col justify-between gap-4 cursor-pointer ${
                        isSelected
                          ? 'bg-[#101820] text-white border-[#101820]'
                          : 'bg-[#F7F8F3] text-[#101820] border-[#101820]/12 hover:border-[#101820]/35'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className={isSelected ? 'text-[#C8F546] font-semibold' : 'text-[#64748B]'}>
                            {plan.popular ? 'Most Popular' : `${plan.trial_days}-day trial`}
                          </span>
                          <span className={isSelected ? 'text-slate-300' : 'text-[#64748B]'}>
                            {plan.branches === 1 ? '1 branch' : `Up to ${plan.branches} branches`}
                          </span>
                        </div>
                        <div className="text-lg font-bold">{plan.name}</div>
                        <div className="font-mono-tabular text-2xl font-bold">
                          {formatMonthlyPaisa(plan.monthly_paisa)}
                        </div>
                      </div>
                      <ul className="space-y-1.5 text-xs">
                        {plan.features.slice(0, 4).map((f) => (
                          <li key={f} className="flex items-start gap-2">
                            <Check
                              className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isSelected ? 'text-[#C8F546]' : 'text-[#059669]'}`}
                              aria-hidden="true"
                            />
                            <span className={isSelected ? 'text-slate-200' : 'text-[#475569]'}>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </button>
                  );
                })}
              </div>

              <label className="flex items-start gap-3 p-4 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendqonAddon}
                  onChange={(e) => setSendqonAddon(e.target.checked)}
                  className="mt-1 w-4 h-4 accent-[#101820]"
                />
                <div className="text-xs sm:text-sm space-y-1">
                  <div className="font-semibold text-[#101820]">
                    Enable Sendqon WhatsApp & SMS integration flag
                  </div>
                  <p className="text-[#475569] leading-relaxed">
                    Opting in flags your tenant for Sendqon messaging. This does not change your Zill Bill invoice—Sendqon plans live separately on{' '}
                    <a
                      href="https://sendqon.rektrs.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#101820] underline inline-flex items-center gap-0.5"
                    >
                      sendqon.rektrs.com
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                    .
                  </p>
                </div>
              </label>
            </div>
          )}

          {/* STEP 2: Restaurant & Branch */}
          {step === 1 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold text-[#101820]">Restaurant & branch details</h2>
                <p className="text-sm text-[#475569]">
                  We will provision your dedicated subdomain (e.g. <span className="font-mono-tabular">your-brand.zillbill.com</span>) from your restaurant name.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="ob-restaurant" className="block text-xs font-semibold text-[#101820] mb-1.5">
                    Restaurant Name *
                  </label>
                  <input
                    id="ob-restaurant"
                    type="text"
                    required
                    value={restaurantName}
                    onChange={(e) => setRestaurantName(e.target.value)}
                    placeholder="e.g. Spice House Kitchen"
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-[#101820]/18 rounded-lg"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="ob-slug" className="block text-xs font-semibold text-[#101820] mb-1.5">
                    Your Zill Bill Address * <span className="font-normal text-[#64748B]">(edit to choose an available one)</span>
                  </label>
                  <div className="flex items-stretch overflow-hidden rounded-lg border border-[#101820]/18 bg-white focus-within:ring-2 focus-within:ring-[#C8F546]">
                    <input
                      id="ob-slug"
                      type="text"
                      value={slug}
                      onChange={(e) => {
                        setSlugEdited(true);
                        setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''));
                      }}
                      placeholder="your-brand"
                      className="min-h-[44px] flex-1 px-3.5 py-2.5 text-sm font-mono outline-none"
                    />
                    <span className="flex items-center bg-[#F7F8F3] px-3 text-sm font-medium text-[#64748B]">.zillbill.com</span>
                  </div>
                  {slugChecking && <p className="mt-1.5 text-xs text-[#64748B]">Checking availability…</p>}
                  {!slugChecking && slugStatus && (
                    <p className={`mt-1.5 text-xs font-semibold ${slugStatus.available ? 'text-emerald-700' : 'text-red-700'}`}>
                      {slugStatus.available ? '✓ ' : '✗ '}{slugStatus.message}
                    </p>
                  )}
                  {!slugChecking && slugStatus && !slugStatus.available && slugStatus.suggestions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <span className="text-xs text-[#64748B]">Available:</span>
                      {slugStatus.suggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onClick={() => { setSlugEdited(true); setSlug(sug); }}
                          className="min-h-[32px] rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 cursor-pointer"
                        >
                          {sug}.zillbill.com
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="ob-owner" className="block text-xs font-semibold text-[#101820] mb-1.5">
                    Owner / Manager Name
                  </label>
                  <input
                    id="ob-owner"
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="Full name"
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-[#101820]/18 rounded-lg"
                  />
                </div>

                <div>
                  <label htmlFor="ob-branch" className="block text-xs font-semibold text-[#101820] mb-1.5">
                    Primary Branch Name *
                  </label>
                  <input
                    id="ob-branch"
                    type="text"
                    required
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    placeholder="e.g. Gulberg Main Branch"
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-[#101820]/18 rounded-lg"
                  />
                </div>

                <div>
                  <label htmlFor="ob-tables" className="block text-xs font-semibold text-[#101820] mb-1.5">
                    Dining Tables Count *
                  </label>
                  <input
                    id="ob-tables"
                    type="number"
                    min={0}
                    max={500}
                    required
                    value={tablesCount}
                    onChange={(e) => setTablesCount(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                  />
                  <p className="text-[11px] text-[#64748B] mt-1">Use 0 for pure takeaway or cloud kitchen setups.</p>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Starter Menu */}
          {step === 2 && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-xl font-bold text-[#101820]">Add starter menu items</h2>
                  <p className="text-sm text-[#475569]">
                    Enter prices in Pakistani Rupees (PKR); Zill Bill stores exact integer paisa in your tenant catalog.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addMenuRow}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] border border-[#101820]/15 rounded-lg cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Add Item</span>
                </button>
              </div>

              {/* 1-Click Sample Menu Templates */}
              <div className="p-3.5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Quick-Load 1-Click Sample Menu Template
                </div>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(SAMPLE_MENU_TEMPLATES).map(([tplName, items]) => (
                    <button
                      key={tplName}
                      type="button"
                      onClick={() => {
                        setMenuRows(
                          items.map((item, idx) => ({
                            id: `tpl-${idx}-${Date.now()}`,
                            name: item.name,
                            pricePkr: item.pricePkr,
                          }))
                        );
                        toast.success(`Loaded "${tplName}" starter menu (${items.length} items).`);
                      }}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-[#101820] bg-white hover:bg-[#C8F546]/40 border border-[#101820]/15 rounded-lg cursor-pointer"
                    >
                      {tplName}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                {menuRows.map((row, index) => (
                  <div
                    key={row.id}
                    className="grid grid-cols-12 gap-2.5 items-center p-3 rounded-xl bg-[#F7F8F3] border border-[#101820]/10"
                  >
                    <div className="col-span-12 sm:col-span-7">
                      <label htmlFor={`menu-name-${row.id}`} className="sr-only">
                        Menu item {index + 1} name
                      </label>
                      <input
                        id={`menu-name-${row.id}`}
                        type="text"
                        value={row.name}
                        onChange={(e) => updateMenuRow(row.id, 'name', e.target.value)}
                        placeholder="Item name (e.g. Chicken Tikka)"
                        className="w-full min-h-[44px] px-3 py-2 text-sm bg-white border border-[#101820]/15 rounded-lg"
                      />
                    </div>
                    <div className="col-span-9 sm:col-span-4">
                      <label htmlFor={`menu-price-${row.id}`} className="sr-only">
                        Menu item {index + 1} price in Rs
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono-tabular text-[#64748B]">
                          Rs
                        </span>
                        <input
                          id={`menu-price-${row.id}`}
                          type="number"
                          min={0}
                          step="1"
                          value={row.pricePkr}
                          onChange={(e) => updateMenuRow(row.id, 'pricePkr', e.target.value)}
                          placeholder="0"
                          className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/15 rounded-lg"
                        />
                      </div>
                    </div>
                    <div className="col-span-3 sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => removeMenuRow(row.id)}
                        disabled={menuRows.length <= 1}
                        aria-label={`Remove item ${index + 1}`}
                        className="w-11 h-11 inline-flex items-center justify-center rounded-lg text-[#64748B] hover:text-red-600 hover:bg-red-50 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* STEP 4: Staff PIN & Launch */}
          {step === 3 && (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold text-[#101820]">Set your branch Staff PIN & launch</h2>
                <p className="text-sm text-[#475569]">
                  No password step needed—your account uses Rektrs ID. Cashiers, kitchen staff, and waiters use this 4 to 6 digit numeric PIN on your restaurant subdomain.
                </p>
              </div>

              <div className="max-w-xs space-y-1.5">
                <label htmlFor="ob-pin" className="block text-xs font-semibold text-[#101820]">
                  Branch Staff PIN (4–6 digits) *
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
                  placeholder="••••"
                  className="w-full min-h-[48px] px-4 py-2.5 text-lg font-mono-tabular tracking-[0.35em] bg-white border border-[#101820]/20 rounded-lg"
                />
                <p className="text-[11px] text-[#64748B]">Numeric digits only (4 to 6 digits).</p>
              </div>

              {/* Clean Review Summary */}
              <div className="p-5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <div className="text-[#64748B]">Selected Plan</div>
                  <div className="font-bold text-[#101820] mt-0.5">
                    {activePlanObj ? `${activePlanObj.name} · ${formatMonthlyPaisa(activePlanObj.monthly_paisa)}` : selectedPlan}
                  </div>
                  <div className="text-[#64748B] mt-0.5">3-day free trial</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Restaurant & Branch</div>
                  <div className="font-bold text-[#101820] mt-0.5">{restaurantName || '—'}</div>
                  <div className="text-[#64748B] mt-0.5">
                    {branchName} · {tablesCount} tables
                  </div>
                </div>
                <div>
                  <div className="text-[#64748B]">Starter Menu</div>
                  <div className="font-bold text-[#101820] font-mono-tabular mt-0.5">
                    {menuRows.filter((r) => r.name.trim()).length} items
                  </div>
                  <div className="text-[#64748B] mt-0.5">
                    Sendqon flag: {sendqonAddon ? 'Enabled' : 'Not enabled'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {formError && (
            <div role="alert" className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          {/* Footer Navigation */}
          <div className="pt-4 border-t border-[#101820]/10 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setStep((prev) => Math.max(0, prev - 1));
              }}
              disabled={step === 0 || submitting}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span>Back</span>
            </button>

            {step < STEP_LABELS.length - 1 ? (
              <button
                type="button"
                onClick={handleNext}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 cursor-pointer"
              >
                <span>Continue</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Launching Workspace…</span>
                  </>
                ) : (
                  <>
                    <span>Launch Restaurant Workspace</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </div>
    </AppShell>
  );
}
