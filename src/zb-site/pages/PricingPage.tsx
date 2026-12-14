import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Check, ExternalLink, RefreshCw } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { FAQAccordion } from '@zb/components/FAQAccordion';
import { RevealSection } from '@zb/components/RevealSection';
import { RoiCalculator } from '@zb/components/RoiCalculator';
import { getPackages, type PackagesResponse } from '@zb/lib/api';
import { getAppHref } from '@zb/lib/host';
import { formatMonthlyPaisa } from '@zb/lib/money';

const PRICING_FAQS = [
  {
    question: 'How does the 3-day free trial work?',
    answer:
      'Every Zill Bill plan starts with a full 3-day free trial. Create your account with email & password or Google Sign-In, complete restaurant onboarding in a few minutes, and launch your live workspace immediately. Your initial monthly invoice is created unpaid so you can settle via bank transfer after verifying your setup.',
  },
  {
    question: 'What happens if our trial ends before payment is verified?',
    answer:
      'When the 3-day trial window closes without a settled invoice, the subscription moves to expired and tenant access pauses cleanly until payment is verified. Once our billing team marks the invoice paid, your workspace reactivates immediately for a full month.',
  },
  {
    question: 'Is Sendqon WhatsApp & SMS pricing included in Zill Bill plans?',
    answer:
      'No. Sendqon is an optional messaging integration that connects directly to your restaurant workspace. Sendqon plans and messaging usage are billed separately on sendqon.rektrs.com and never change your Zill Bill monthly invoice.',
  },
  {
    question: 'Can we upgrade from Starter to Growth or Pro as we open branches?',
    answer:
      'Yes. You can begin with Starter (1 branch, POS + Pay) and move to Growth (all five products) or Pro (up to 3 branches, advanced Insights, and priority support) without migrating your menu or tenant URL.',
  },
];

export default function PricingPage() {
  const navigate = useNavigate();

  const [data, setData] = useState<PackagesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await getPackages();
      try {
        const liveRes = await fetch('/api/v1/super-admin/plans/public', {credentials: 'include' });
        if (liveRes.ok) {
          const liveData = await liveRes.json();
          const liveMap = new Map(
            (liveData.plans || []).map((lp: { id: string; name: string; monthlyPaisa: number; maxBranches: number; features: string[]; highlighted: boolean }) => [lp.id, lp])
          );
          response.plans = response.plans.map((pl) => {
            const ov = liveMap.get(pl.id) as { name: string; monthlyPaisa: number; maxBranches: number; features: string[]; highlighted: boolean } | undefined;
            if (!ov) return pl;
            return {
              ...pl,
              name: ov.name || pl.name,
              monthly_paisa: typeof ov.monthlyPaisa === 'number' ? ov.monthlyPaisa : pl.monthly_paisa,
              branches: typeof ov.maxBranches === 'number' ? ov.maxBranches : pl.branches,
              features: Array.isArray(ov.features) && ov.features.length > 0 ? ov.features : pl.features,
              popular: typeof ov.highlighted === 'boolean' ? ov.highlighted : pl.popular,
            };
          });
        }
      } catch {
        // Fallback silently to default packages
      }
      setData(response);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load current pricing plans from the Zill Bill API right now.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const handleStartTrial = (planId?: string) => {
    const target = getAppHref(planId ? `/signup?plan=${encodeURIComponent(planId)}` : '/signup');
    if (target.startsWith('http')) {
      window.location.assign(target);
      return;
    }
    navigate(target);
  };

  const plans = data?.plans ?? [];
  const sendqonIntegration = data?.integrations?.find((i) => i.name.toLowerCase().includes('sendqon')) ?? {
    name: 'Sendqon',
    description:
      'Optional WhatsApp & SMS customer receipts, order alerts, and notifications powered by Sendqon. Separate plans and billing live on sendqon.rektrs.com.',
    website: 'https://sendqon.rektrs.com',
  };

  return (
    <div>
      {/* Hero */}
      <section className="pt-10 pb-12 lg:pt-14 lg:pb-16 zb-hero-backdrop">
        <div className="zb-container">
          <Breadcrumbs currentPath="/pricing" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">
              Transparent Monthly Plans · 3-Day Free Trial on Every Plan
            </p>
            <h1 className="text-page-display text-[#101820]">
              Simple monthly pricing built for growing restaurants.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Launch your workspace first with a 3-day free trial and unlimited staff users. No credit card required upfront—settle your first monthly invoice after you verify your branch setup.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => handleStartTrial('growth')}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors cursor-pointer"
              >
                <span>Start 3-Day Free Trial</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <a
                href="#roi-calculator"
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>Estimate Operational ROI</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Three Live API Plans */}
      <section className="pb-16 lg:pb-24 bg-[#F7F8F3]">
        <div className="zb-container space-y-8">
          {loading ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" aria-label="Loading pricing plans">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="rounded-2xl bg-white border border-[#101820]/10 p-7 space-y-5 animate-pulse"
                >
                  <div className="h-4 w-24 bg-[#101820]/10 rounded" />
                  <div className="h-8 w-40 bg-[#101820]/10 rounded" />
                  <div className="h-12 w-full bg-[#101820]/8 rounded" />
                  <div className="space-y-2.5 pt-2">
                    <div className="h-4 w-5/6 bg-[#101820]/8 rounded" />
                    <div className="h-4 w-4/6 bg-[#101820]/8 rounded" />
                    <div className="h-4 w-3/4 bg-[#101820]/8 rounded" />
                  </div>
                  <div className="h-11 w-full bg-[#101820]/10 rounded-lg" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="rounded-2xl bg-white border border-red-200 p-8 max-w-2xl mx-auto text-center space-y-4">
              <div className="w-11 h-11 rounded-xl bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <AlertCircle className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-[#101820]">Live pricing could not be loaded</h2>
                <p className="text-sm text-[#475569]">{error}</p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void loadPlans()}
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>Retry Loading Plans</span>
                </button>
                <Link
                  to="/book-demo"
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15"
                >
                  <span>Book a Demo Instead</span>
                </Link>
              </div>
            </div>
          ) : plans.length === 0 ? (
            <div className="rounded-2xl bg-white border border-[#101820]/12 p-8 max-w-xl mx-auto text-center space-y-3">
              <h2 className="text-lg font-bold text-[#101820]">No plans returned</h2>
              <p className="text-sm text-[#475569]">
                Please contact our sales team for current plan availability.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
              {plans.map((plan) => {
                const isPopular = Boolean(plan.popular);
                const branchLabel =
                  plan.branches === 1 ? '1 branch' : `Up to ${plan.branches} branches`;
                const userLabel =
                  typeof plan.users === 'string' ? `${plan.users} users` : `${plan.users} users`;

                return (
                  <article
                    key={plan.id}
                    className={`zb-card-lift rounded-2xl p-7 flex flex-col justify-between gap-6 border ${
                      isPopular
                        ? 'dark-surface bg-[#101820] text-white border-[#101820]'
                        : 'bg-white text-[#101820] border-[#101820]/12'
                    }`}
                  >
                    <div className="space-y-5">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs font-medium">
                          <span className={isPopular ? 'text-[#C8F546]' : 'text-[#64748B]'}>
                            {isPopular ? 'Most Popular' : `${plan.trial_days}-day free trial`}
                          </span>
                          <span className={isPopular ? 'text-slate-300' : 'text-[#64748B]'}>
                            {branchLabel} · {userLabel}
                          </span>
                        </div>
                        <h2 className={`text-2xl font-bold ${isPopular ? 'text-white' : 'text-[#101820]'}`}>
                          {plan.name}
                        </h2>
                      </div>

                      <div className={`py-4 border-y ${isPopular ? 'border-white/12' : 'border-[#101820]/10'}`}>
                        <div className="font-mono-tabular text-3xl font-bold tracking-tight">
                          {formatMonthlyPaisa(plan.monthly_paisa)}
                        </div>
                        <p className={`text-xs mt-1.5 ${isPopular ? 'text-slate-300' : 'text-[#64748B]'}`}>
                          {plan.trial_days}-day free trial · Launch first, invoice verified afterwards
                        </p>
                      </div>

                      {plan.products.length > 0 && (
                        <div className="space-y-1.5">
                          <p className={`text-xs font-medium ${isPopular ? 'text-slate-400' : 'text-[#64748B]'}`}>
                            Included products
                          </p>
                          <p className={`text-xs leading-relaxed ${isPopular ? 'text-slate-200' : 'text-[#101820]'}`}>
                            {plan.products.join(' · ')}
                          </p>
                        </div>
                      )}

                      <ul className="space-y-2.5 text-sm">
                        {plan.features.map((feature) => (
                          <li key={feature} className="flex items-start gap-2.5">
                            <Check
                              className={`w-4 h-4 shrink-0 mt-0.5 ${isPopular ? 'text-[#C8F546]' : 'text-[#059669]'}`}
                              aria-hidden="true"
                            />
                            <span className={isPopular ? 'text-slate-200' : 'text-[#101820]'}>{feature}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="space-y-2.5 pt-2">
                      <button
                        type="button"
                        onClick={() => handleStartTrial(plan.id)}
                        className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                          isPopular
                            ? 'bg-[#C8F546] text-[#101820] hover:bg-[#D4FA63]'
                            : 'bg-[#101820] text-white hover:bg-[#1e2c3a]'
                        }`}
                      >
                        <span>Start Free Trial</span>
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <p className={`text-[11px] text-center ${isPopular ? 'text-slate-400' : 'text-[#64748B]'}`}>
                        Instant account signup · No card required
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Sendqon Integration Mention Only — Never Show Sendqon Pricing */}
          <div className="rounded-2xl bg-white border border-[#101820]/12 p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-medium text-[#64748B]">Optional Messaging Integration</p>
              <h2 className="text-xl font-bold text-[#101820]">
                {sendqonIntegration.name} — WhatsApp & SMS Integration
              </h2>
              <p className="text-sm text-[#475569] leading-relaxed">
                {sendqonIntegration.description}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <a
                href={sendqonIntegration.website}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] border border-[#101820]/15 rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Visit sendqon.rektrs.com</span>
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
              </a>
              <Link
                to="/enterprise"
                className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] hover:underline whitespace-nowrap"
              >
                <span>Need 4+ branches?</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ROI Calculator Below Live Plans */}
      <section id="roi-calculator" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container">
          <RevealSection>
            <RoiCalculator />
          </RevealSection>
        </div>
      </section>

      {/* Pricing FAQs */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <RevealSection className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Billing & Trial Questions</p>
            <h2 className="text-section-display text-[#101820]">Clear trial and billing rules.</h2>
          </div>
          <div className="lg:col-span-8">
            <FAQAccordion items={PRICING_FAQS} />
          </div>
        </RevealSection>
      </section>
    </div>
  );
}
