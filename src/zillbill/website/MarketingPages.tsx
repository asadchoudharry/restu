import React, { useEffect } from 'react';
import {
  ArrowRight,
  Check,
  ChefHat,
  CreditCard,
  ExternalLink,
  Layers,
  LineChart,
  Monitor,
  Smartphone,
} from 'lucide-react';
import { ErrorBanner, LoadingRows, ProductLockupLogo, ResilientImage } from '../components/UiPrimitives';
import { useZillBill } from '../context/ZillBillContext';
import { formatMonthlyPkrFromPaisa, formatPkrFromPaisa } from '../lib/format';
import { useDocumentMeta, useRouter, ZbLink } from '../lib/router';
import {
  HELP_ARTICLES,
  SOLUTIONS,
  SUB_PRODUCTS,
  WHAT_IS_NEW_ENTRIES,
  ZILLBILL_IMAGES,
} from './content';
import { InquiryForm } from './InquiryForm';
import type { PlanId } from '../types';

function ProductIcon({ slug }: { slug: string }) {
  if (slug === 'kitchen') return <ChefHat className="h-5 w-5" aria-hidden="true" />;
  if (slug === 'connect') return <Smartphone className="h-5 w-5" aria-hidden="true" />;
  if (slug === 'pay') return <CreditCard className="h-5 w-5" aria-hidden="true" />;
  if (slug === 'insights') return <LineChart className="h-5 w-5" aria-hidden="true" />;
  return <Monitor className="h-5 w-5" aria-hidden="true" />;
}

function PricingCardsBlock({ compact = false }: { compact?: boolean }) {
  const { packages, packagesLoading, packagesError, reloadPackages, startSignup } = useZillBill();

  if (packagesLoading && !packages) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-2xl border border-[#101820]/10 bg-white p-7">
            <LoadingRows rows={4} />
          </div>
        ))}
      </div>
    );
  }

  if (packagesError && !packages) {
    return <ErrorBanner title="Pricing unavailable" message={packagesError} onRetry={() => void reloadPackages()} />;
  }

  const plans = packages?.plans || [];
  const sendqon = packages?.integrations?.find((i) => i.name.toLowerCase() === 'sendqon');

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        {plans.map((plan) => {
          const isPopular = Boolean(plan.popular);
          return (
            <article
              key={plan.id}
              className={`rounded-2xl p-7 flex flex-col justify-between transition-colors ${
                isPopular
                  ? 'bg-[#101820] text-[#F7F8F3] border border-[#101820] zb-dark-surface'
                  : 'bg-white text-[#101820] border border-[#101820]/12'
              }`}
            >
              <div>
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-xl font-bold">{plan.name}</h3>
                  {isPopular && (
                    <span className="text-xs font-semibold text-[#C8F546]">Most Popular</span>
                  )}
                </div>

                <p className={`mt-1 text-xs ${isPopular ? 'text-[#F7F8F3]/70' : 'text-[#64748B]'}`}>
                  {plan.branches === 1 ? '1 branch' : `Up to ${plan.branches} branches`} · {plan.users} · {plan.trial_days}-day free trial
                </p>

                <div className="mt-6 pb-6 border-b border-current/10">
                  <div className="text-3xl font-extrabold font-mono-tabular tracking-tight">
                    {formatPkrFromPaisa(plan.monthly_paisa)}
                    <span className={`text-sm font-sans font-medium ${isPopular ? 'text-[#F7F8F3]/70' : 'text-[#64748B]'}`}>
                      /month
                    </span>
                  </div>
                  <p className={`mt-1.5 text-xs ${isPopular ? 'text-[#F7F8F3]/70' : 'text-[#64748B]'}`}>
                    Launch first with a {plan.trial_days}-day trial — first invoice verified afterwards.
                  </p>
                </div>

                <ul className="mt-6 space-y-3 text-sm">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <Check
                        className={`h-4 w-4 shrink-0 mt-0.5 ${isPopular ? 'text-[#C8F546]' : 'text-[#101820]'}`}
                        aria-hidden="true"
                      />
                      <span className={isPopular ? 'text-[#F7F8F3]/90' : 'text-[#101820]/85'}>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-8 pt-6 border-t border-current/10 space-y-2.5">
                <button
                  type="button"
                  onClick={() => void startSignup({ preferredPlan: plan.id as PlanId })}
                  className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl text-sm font-bold transition-colors ${
                    isPopular
                      ? 'bg-[#C8F546] text-[#101820] hover:bg-[#B8E635]'
                      : 'bg-[#101820] text-[#F7F8F3] hover:bg-[#1E2B38]'
                  }`}
                >
                  Start free trial
                </button>
                {!compact && (
                  <p className={`text-center text-xs ${isPopular ? 'text-[#F7F8F3]/60' : 'text-[#64748B]'}`}>
                    {formatMonthlyPkrFromPaisa(plan.monthly_paisa)} after trial
                  </p>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Sendqon Integration Mention — NEVER show Sendqon pricing */}
      {sendqon && (
        <div className="rounded-2xl border border-[#101820]/12 bg-white p-6 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-[#64748B]">Optional Integration · Billed Separately</p>
            <h3 className="mt-1 text-base font-bold text-[#101820]">{sendqon.name} WhatsApp Integration</h3>
            <p className="mt-1.5 text-sm text-[#64748B] leading-relaxed">
              {sendqon.description} Opting in during Zill Bill onboarding does not change your Zill Bill invoice.
            </p>
          </div>
          <a
            href={sendqon.website}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl border border-[#101820]/15 bg-[#F7F8F3] text-sm font-semibold text-[#101820] hover:bg-[#101820]/[0.06] transition-colors whitespace-nowrap shrink-0"
          >
            Visit Sendqon
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// HOME PAGE (/)
// ============================================================================
export function HomePage() {
  const { startSignup } = useZillBill();
  useDocumentMeta({
    title: 'Zill Bill — Every Order. One System.',
    description:
      'Unified Restaurant Operating System uniting Zill Bill POS, Kitchen, Connect, Pay, and Insights. Start your 3-day free trial.',
    canonicalPath: '/',
  });

  return (
    <div>
      {/* Hero Section */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-sm font-semibold text-[#64748B]">
              Unified Restaurant Operating System · Beyond Billing.
            </p>
            <h1 className="mt-4 text-[clamp(2.35rem,4.4vw,3.75rem)] font-extrabold tracking-tight leading-[1.06] text-[#101820]">
              Every Order. One System.
            </h1>
            <p className="mt-5 text-base sm:text-lg text-[#64748B] leading-relaxed max-w-xl">
              Zill Bill brings counter billing, kitchen routing, tableside service, settlement, and owner oversight into a single restaurant workspace. Launch in minutes with a 3-day free trial.
            </p>

            <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5">
              <button
                type="button"
                onClick={() => void startSignup()}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635] transition-colors whitespace-nowrap"
              >
                Start free trial
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <ZbLink
                to="/book-demo"
                className="inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-xl border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820] hover:bg-[#101820]/[0.04] transition-colors whitespace-nowrap"
              >
                Book a Demo
              </ZbLink>
            </div>

            <div className="mt-8 pt-6 border-t border-[#101820]/10 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-[#64748B]">
              <span>3-day free trial on every plan</span>
              <span aria-hidden="true">·</span>
              <span>Unlimited staff users</span>
              <span aria-hidden="true">·</span>
              <span>Dedicated restaurant subdomain</span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[300px] lg:min-h-[440px] rounded-2xl overflow-hidden border border-[#101820]/10 bg-[#101820]">
              <ResilientImage
                src={ZILLBILL_IMAGES.heroCounter}
                alt="Restaurant front-of-house counter operating with a sleek countertop POS system"
                fallbackTitle="Zill Bill Front-of-House Counter"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Five Sub-Products Asymmetric Grid */}
      <section className="border-t border-[#101820]/10 bg-white py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-[#64748B]">The Zill Bill Suite</p>
            <h2 className="mt-2 text-3xl sm:text-4xl font-extrabold tracking-tight text-[#101820]">
              Five focused surfaces, one restaurant record.
            </h2>
            <p className="mt-3 text-base text-[#64748B] leading-relaxed">
              Every role opens its own dedicated surface on your restaurant subdomain — no cluttered all-in-one menus, no shared owner passwords.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-6 gap-5">
            {SUB_PRODUCTS.map((product, idx) => {
              const spanClass = idx < 2 ? 'md:col-span-3' : 'md:col-span-2';
              return (
                <ZbLink
                  key={product.slug}
                  to={`/products/${product.slug}`}
                  className={`${spanClass} group rounded-2xl border border-[#101820]/10 bg-[#F7F8F3] p-6 sm:p-7 flex flex-col justify-between hover:border-[#101820]/30 transition-colors`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="inline-flex items-center justify-center h-10 w-10 rounded-xl bg-[#101820] text-[#C8F546]">
                        <ProductIcon slug={product.slug} />
                      </div>
                      <span className="text-xs font-medium text-[#64748B]">{product.roleLabel}</span>
                    </div>
                    <div className="mt-5">
                      <ProductLockupLogo
                        product={product.slug as 'pos' | 'kitchen' | 'connect' | 'pay' | 'insights'}
                        className="h-6 w-auto"
                      />
                    </div>
                    <p className="mt-3 text-sm text-[#64748B] leading-relaxed">{product.summary}</p>
                  </div>
                  <div className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-[#101820] group-hover:gap-2.5 transition-all">
                    <span>Explore {product.shortName}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </div>
                </ZbLink>
              );
            })}
          </div>
        </div>
      </section>

      {/* How It Works Flow */}
      <section className="border-t border-[#101820]/10 bg-[#F7F8F3] py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-5 space-y-6">
              <div>
                <p className="text-xs font-semibold text-[#64748B]">Launch First, Pay After</p>
                <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-[#101820]">
                  From signup to dedicated restaurant subdomain in four clear steps.
                </h2>
              </div>

              <ol className="space-y-5">
                {[
                  {
                    n: '01.',
                    title: 'Create your account via Keycloak',
                    body: 'Start your 3-day free trial with secure PKCE authentication — no redundant website password forms.',
                  },
                  {
                    n: '02.',
                    title: 'Complete one-time branch setup',
                    body: 'Pick Starter, Growth, or Pro, enter your restaurant name, branch, tables, starter menu items, and a 4–6 digit staff PIN.',
                  },
                  {
                    n: '03.',
                    title: 'Launch your five role surfaces',
                    body: 'Your Customer Dashboard unlocks https://<slug>.zillbill.com with one-click Open and Copy links for POS, Kitchen, Connect, Pay, and Insights.',
                  },
                  {
                    n: '04.',
                    title: 'Verify billing when ready',
                    body: 'Your first invoice is created unpaid at onboarding and verified via bank transfer with zero surprise charges.',
                  },
                ].map((item) => (
                  <li key={item.n} className="flex gap-4">
                    <span className="font-mono-tabular text-sm font-bold text-[#101820] pt-0.5">{item.n}</span>
                    <div>
                      <h3 className="text-base font-bold text-[#101820]">{item.title}</h3>
                      <p className="mt-1 text-sm text-[#64748B] leading-relaxed">{item.body}</p>
                    </div>
                  </li>
                ))}
              </ol>

              <ZbLink
                to="/how-it-works"
                className="inline-flex items-center gap-2 text-sm font-bold text-[#101820] underline underline-offset-4 hover:text-[#64748B]"
              >
                Read the full launch walkthrough
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </ZbLink>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="rounded-2xl overflow-hidden border border-[#101820]/10 bg-[#101820] aspect-[4/3]">
                <ResilientImage
                  src={ZILLBILL_IMAGES.kitchenPass}
                  alt="Chef plating dishes at a kitchen pass beneath an order display"
                  fallbackTitle="Zill Bill Kitchen"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="rounded-2xl overflow-hidden border border-[#101820]/10 bg-[#101820] aspect-[4/3]">
                <ResilientImage
                  src={ZILLBILL_IMAGES.diningRoom}
                  alt="Restaurant server using a tablet at a table in a contemporary dining room"
                  fallbackTitle="Zill Bill Connect"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="sm:col-span-2 rounded-2xl overflow-hidden border border-[#101820]/10 bg-[#101820] aspect-[16/9]">
                <ResilientImage
                  src={ZILLBILL_IMAGES.hardwareSuite}
                  alt="Matte-black countertop POS terminal, thermal printer, and card reader"
                  fallbackTitle="Zill Bill Hardware Readiness"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Pricing Section */}
      <section className="border-t border-[#101820]/10 bg-white py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold text-[#64748B]">Transparent PKR Pricing</p>
              <h2 className="mt-2 text-3xl sm:text-4xl font-extrabold tracking-tight text-[#101820]">
                Three straightforward plans. Unlimited staff users.
              </h2>
            </div>
            <ZbLink
              to="/pricing"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#101820] hover:text-[#64748B] whitespace-nowrap"
            >
              Compare full plan details
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </ZbLink>
          </div>

          <PricingCardsBlock compact />
        </div>
      </section>

      {/* Bottom CTA Band */}
      <section className="bg-[#101820] text-[#F7F8F3] py-20 zb-dark-surface">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-[#C8F546]">Beyond Billing.</p>
            <h2 className="mt-2 text-3xl sm:text-4xl font-extrabold tracking-tight">
              Ready to see Zill Bill running for your restaurant?
            </h2>
            <p className="mt-3 text-base text-[#F7F8F3]/75">
              Start a 3-day free trial immediately or book a live walkthrough with our onboarding team.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void startSignup()}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635] transition-colors whitespace-nowrap"
            >
              Start free trial
            </button>
            <ZbLink
              to="/book-demo"
              className="inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-xl border border-white/20 text-sm font-semibold text-[#F7F8F3] hover:bg-white/5 transition-colors whitespace-nowrap"
            >
              Book a Demo
            </ZbLink>
          </div>
        </div>
      </section>
    </div>
  );
}

// ============================================================================
// PRICING PAGE (/pricing)
// ============================================================================
export function PricingPage() {
  useDocumentMeta({
    title: 'Pricing — Zill Bill',
    description:
      'Transparent PKR pricing for Zill Bill: Starter Rs 6,000/month, Growth Rs 12,000/month, and Pro Rs 24,000/month. 3-day free trial on all plans.',
    canonicalPath: '/pricing',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-16">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold text-[#64748B]">Pricing · Fetched Live From Zill Bill Engine</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
          Simple monthly plans in PKR.
        </h1>
        <p className="mt-4 text-base text-[#64748B] leading-relaxed">
          Every plan includes unlimited staff users and a 3-day free trial. Launch your restaurant workspace first; your initial invoice is created unpaid and settled afterwards via bank transfer.
        </p>
      </div>

      <PricingCardsBlock />

      {/* Plan Comparison Matrix */}
      <div className="rounded-2xl border border-[#101820]/12 bg-white overflow-hidden">
        <div className="px-6 py-5 border-b border-[#101820]/10">
          <h2 className="text-lg font-bold text-[#101820]">Plan comparison</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#101820]/10 bg-[#F7F8F3] text-xs font-semibold text-[#64748B]">
                <th className="px-6 py-3.5">Capability</th>
                <th className="px-6 py-3.5">Starter</th>
                <th className="px-6 py-3.5">Growth</th>
                <th className="px-6 py-3.5">Pro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101820]/8">
              {[
                ['Monthly price', 'Rs 6,000/month', 'Rs 12,000/month', 'Rs 24,000/month'],
                ['Free trial', '3 days', '3 days', '3 days'],
                ['Branches included', '1 branch', '1 branch', 'Up to 3 branches'],
                ['Staff users', 'Unlimited', 'Unlimited', 'Unlimited'],
                ['Zill Bill POS + Pay', 'Included', 'Included', 'Included'],
                ['Zill Bill Kitchen + Connect', '—', 'Included', 'Included'],
                ['Zill Bill Insights', 'Basic reports', 'Included', 'Advanced multi-branch'],
                ['Support level', 'Standard', 'Standard', 'Priority support'],
              ].map(([cap, starter, growth, pro]) => (
                <tr key={cap}>
                  <td className="px-6 py-3.5 font-medium text-[#101820]">{cap}</td>
                  <td className="px-6 py-3.5 text-[#64748B] font-mono-tabular">{starter}</td>
                  <td className="px-6 py-3.5 font-semibold text-[#101820] font-mono-tabular">{growth}</td>
                  <td className="px-6 py-3.5 text-[#64748B] font-mono-tabular">{pro}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Billing Clarity FAQ */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {[
          {
            q: 'How does the 3-day free trial work?',
            a: 'Sign up via Keycloak, complete onboarding, and receive your tenant subdomain immediately. Your first invoice is created unpaid so you can test before paying.',
          },
          {
            q: 'How are invoices paid?',
            a: 'Online payment gateways (such as PayFast) are not live yet. Today invoices are settled via bank transfer and verified by Zill Bill Admin.',
          },
          {
            q: 'What about Sendqon?',
            a: 'Sendqon is an optional messaging integration with its own separate plans on sendqon.rektrs.com. Opting in never changes your Zill Bill invoice.',
          },
        ].map((item) => (
          <div key={item.q} className="rounded-2xl border border-[#101820]/10 bg-white p-6">
            <h3 className="text-base font-bold text-[#101820]">{item.q}</h3>
            <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{item.a}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// PRODUCT DETAIL & OVERVIEW PAGES
// ============================================================================
export function ProductsOverviewPage() {
  useDocumentMeta({
    title: 'Products — Zill Bill',
    description: 'Explore Zill Bill POS, Kitchen, Connect, Pay, and Insights — one unified restaurant operating system.',
    canonicalPath: '/products',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-12">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold text-[#64748B]">Products</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
          Five purpose-built products. One shared system.
        </h1>
        <p className="mt-4 text-base text-[#64748B] leading-relaxed">
          Each surface runs under your restaurant’s dedicated subdomain with role-appropriate access for cashiers, chefs, waiters, settlement staff, and owners.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {SUB_PRODUCTS.map((p) => (
          <div key={p.slug} className="rounded-2xl border border-[#101820]/12 bg-white p-7 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-3">
                <div className="h-10 w-10 rounded-xl bg-[#101820] text-[#C8F546] inline-flex items-center justify-center">
                  <ProductIcon slug={p.slug} />
                </div>
                <span className="text-xs font-medium text-[#64748B]">{p.roleLabel}</span>
              </div>
              <div className="mt-5">
                <ProductLockupLogo
                  product={p.slug as 'pos' | 'kitchen' | 'connect' | 'pay' | 'insights'}
                  className="h-7 w-auto"
                />
              </div>
              <p className="mt-3 text-sm text-[#64748B] leading-relaxed">{p.description}</p>
              <p className="mt-4 text-xs font-medium text-[#101820]">{p.planAvailability}</p>
            </div>
            <div className="mt-6 pt-5 border-t border-[#101820]/10">
              <ZbLink
                to={`/products/${p.slug}`}
                className="inline-flex items-center gap-2 text-sm font-bold text-[#101820] hover:text-[#64748B]"
              >
                Inspect {p.name}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </ZbLink>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProductDetailPage({ slug }: { slug: string }) {
  const { startSignup } = useZillBill();
  const product = SUB_PRODUCTS.find((p) => p.slug === slug);

  useDocumentMeta({
    title: product ? `${product.name} — Zill Bill` : 'Product Not Found — Zill Bill',
    description: product?.summary || 'Zill Bill Unified Restaurant Operating System.',
    canonicalPath: `/products/${slug}`,
  });

  if (!product) return <NotFoundPage />;

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-16">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center">
          <div className="flex items-center gap-3">
            <ProductLockupLogo
              product={product.slug as 'pos' | 'kitchen' | 'connect' | 'pay' | 'insights'}
              className="h-7 w-auto"
            />
            <span className="text-xs font-semibold text-[#64748B]">· {product.roleLabel}</span>
          </div>
          <h1 className="mt-4 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
            {product.headline}
          </h1>
          <p className="mt-4 text-base text-[#64748B] leading-relaxed">{product.description}</p>
          <p className="mt-4 text-sm font-semibold text-[#101820]">{product.planAvailability}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void startSignup()}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635]"
            >
              Start free trial
            </button>
            <ZbLink
              to="/pricing"
              className="inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-xl border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820]"
            >
              View pricing
            </ZbLink>
          </div>
        </div>
        <div className="lg:col-span-6">
          <div className="h-full min-h-[280px] rounded-2xl overflow-hidden border border-[#101820]/10 bg-[#101820]">
            <ResilientImage
              src={product.image}
              alt={product.imageAlt}
              fallbackTitle={product.name}
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {product.capabilities.map((cap) => (
          <div key={cap.title} className="rounded-2xl border border-[#101820]/10 bg-white p-6">
            <h2 className="text-lg font-bold text-[#101820]">{cap.title}</h2>
            <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{cap.detail}</p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-[#101820]/12 bg-white p-7 sm:p-8">
        <h2 className="text-xl font-bold text-[#101820]">How it launches on your tenant subdomain</h2>
        <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
          {product.workflowSteps.map((s) => (
            <div key={s.step}>
              <span className="font-mono-tabular text-xs font-bold text-[#64748B]">{s.step}</span>
              <h3 className="mt-1 text-base font-bold text-[#101820]">{s.title}</h3>
              <p className="mt-1.5 text-sm text-[#64748B] leading-relaxed">{s.detail}</p>
            </div>
          ))}
        </div>
        <p className="mt-6 pt-5 border-t border-[#101820]/10 text-xs text-[#64748B] leading-relaxed">
          <strong className="text-[#101820]">Current release note:</strong> {product.launcherNote}
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// PLATFORM, HOW IT WORKS, MODULES, INTEGRATIONS, HARDWARE, ENTERPRISE
// ============================================================================
export function PlatformPage() {
  useDocumentMeta({
    title: 'Platform — Zill Bill',
    description: 'Architecture of the Zill Bill Unified Restaurant Operating System across website, customer panel, API engine, and tenant subdomains.',
    canonicalPath: '/platform',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-14">
      <div className="max-w-3xl">
        <p className="text-xs font-semibold text-[#64748B]">Platform Architecture</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
          One system spanning four clean hosts.
        </h1>
        <p className="mt-4 text-base text-[#64748B] leading-relaxed">
          Zill Bill separates public discovery, owner administration, API execution, and restaurant operations into cleanly isolated hosts — keeping staff terminals focused and owner controls secure.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {[
          {
            host: 'zillbill.com',
            title: 'Public Marketing & Pricing',
            body: 'Live pricing sourced directly from the Zill Bill Engine, product guides, and verified demo intake with clean URLs.',
          },
          {
            host: 'app.zillbill.com',
            title: 'Customer Dashboard, Onboarding & Admin',
            body: 'Keycloak PKCE S256 sign-in, one-time branch onboarding wizard, subscription visibility, and the five-surface app launcher.',
          },
          {
            host: 'api.zillbill.com',
            title: 'Zill Bill Engine API',
            body: 'Integer-paisa billing, idempotent tenant provisioning, rate-limited lead intake, and HttpOnly cookie session management.',
          },
          {
            host: '<slug>.zillbill.com',
            title: 'Dedicated Restaurant Subdomains',
            body: 'Every restaurant gets its own isolated subdomain with staff PIN access and entry launchers for /pos, /kitchen, /waiter, /pay, and /owner.',
          },
        ].map((item) => (
          <div key={item.host} className="rounded-2xl border border-[#101820]/12 bg-white p-7">
            <p className="font-mono-tabular text-xs font-semibold text-[#64748B]">{item.host}</p>
            <h2 className="mt-2 text-xl font-bold text-[#101820]">{item.title}</h2>
            <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{item.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HowItWorksPage() {
  const { startSignup } = useZillBill();
  useDocumentMeta({
    title: 'How It Works — Zill Bill',
    description: 'See the exact Zill Bill customer journey from live pricing to Keycloak signup, onboarding, dashboard, and tenant surface launchers.',
    canonicalPath: '/how-it-works',
  });

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-12">
      <div>
        <p className="text-xs font-semibold text-[#64748B]">How It Works</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
          Straight from free trial to a live restaurant workspace.
        </h1>
        <p className="mt-4 text-base text-[#64748B] leading-relaxed">
          No extra registration loops, no website password forms, and no upfront card required to test your setup.
        </p>
      </div>

      <div className="space-y-4">
        {[
          {
            step: '01',
            title: 'Compare live plans on /pricing',
            body: 'Review Starter (Rs 6,000/month), Growth (Rs 12,000/month), and Pro (Rs 24,000/month) — all fetched directly from the Zill Bill Engine with a 3-day free trial.',
          },
          {
            step: '02',
            title: 'Sign up directly with Keycloak PKCE',
            body: 'Clicking Start free trial takes you straight to Keycloak registration using S256 PKCE. After verification you return to app.zillbill.com with a server-managed HttpOnly session.',
          },
          {
            step: '03',
            title: 'Complete one-time onboarding',
            body: 'Choose your plan, enter your restaurant name, primary branch, table count, starter menu items, and a 4–6 digit staff PIN. Onboarding never repeats once your tenant exists.',
          },
          {
            step: '04',
            title: 'Open your five role launchers from Dashboard',
            body: 'Returning visits land straight on /dashboard showing your plan, trial days left, invoice status, subdomain link, and five operational launcher cards.',
          },
        ].map((item) => (
          <div key={item.step} className="rounded-2xl border border-[#101820]/10 bg-white p-6 sm:p-7 flex gap-5">
            <span className="font-mono-tabular text-sm font-bold text-[#101820] shrink-0 pt-0.5">{item.step}</span>
            <div>
              <h2 className="text-lg font-bold text-[#101820]">{item.title}</h2>
              <p className="mt-1.5 text-sm text-[#64748B] leading-relaxed">{item.body}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void startSignup()}
          className="min-h-[48px] px-6 py-3 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635]"
        >
          Start free trial
        </button>
        <ZbLink
          to="/t/rektrs"
          className="inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-xl border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820]"
        >
          Inspect Rektrs Demo Tenant
        </ZbLink>
      </div>
    </div>
  );
}

export function ModulesPage() {
  useDocumentMeta({
    title: 'Modules — Zill Bill',
    description: 'All five Zill Bill restaurant modules mapped cleanly across Starter, Growth, and Pro plans.',
    canonicalPath: '/modules',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-12">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold text-[#64748B]">Modules</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
          Modular by role, unified under one roof.
        </h1>
        <p className="mt-4 text-base text-[#64748B] leading-relaxed">
          Start with POS and Pay on Starter or run all five operational modules across dine-in, kitchen, and multi-branch teams.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {SUB_PRODUCTS.map((p) => (
          <div key={p.slug} className="rounded-2xl border border-[#101820]/12 bg-white p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <Layers className="h-5 w-5 text-[#101820]" aria-hidden="true" />
                <span className="font-mono-tabular text-xs text-[#64748B]">/{p.slug === 'connect' ? 'waiter' : p.slug === 'insights' ? 'owner' : p.slug}</span>
              </div>
              <h2 className="mt-4 text-xl font-bold text-[#101820]">{p.name}</h2>
              <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{p.summary}</p>
              <p className="mt-4 text-xs font-semibold text-[#101820]">{p.planAvailability}</p>
            </div>
            <div className="mt-5 pt-4 border-t border-[#101820]/10">
              <ZbLink to={`/products/${p.slug}`} className="text-sm font-semibold text-[#101820] hover:text-[#64748B]">
                View details →
              </ZbLink>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function IntegrationsPage() {
  const { packages } = useZillBill();
  const sendqon = packages?.integrations?.find((i) => i.name.toLowerCase() === 'sendqon');

  useDocumentMeta({
    title: 'Integrations — Zill Bill',
    description: 'Connect Zill Bill with Sendqon messaging and standard restaurant hardware. Clear visibility into what is live and what is in progress.',
    canonicalPath: '/integrations',
  });

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-12">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold text-[#64748B]">Integrations</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
          Built to connect cleanly with your stack.
        </h1>
        <p className="mt-4 text-base text-[#64748B] leading-relaxed">
          We keep integration claims concrete and honest — showing what is ready today and what is scheduled next.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-[#101820]/15 bg-white p-7 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-emerald-700">Available Integration Opt-In</p>
            <h2 className="mt-2 text-2xl font-bold text-[#101820]">Sendqon</h2>
            <p className="mt-3 text-sm text-[#64748B] leading-relaxed">
              {sendqon?.description ||
                'Connect Zill Bill with Sendqon for automated WhatsApp customer notifications and messaging workflows.'}
            </p>
            <p className="mt-3 text-xs text-[#64748B]">
              Opting into Sendqon during Zill Bill onboarding does not affect your Zill Bill monthly invoice. Sendqon plans and billing live exclusively on its own website.
            </p>
          </div>
          <div className="mt-6">
            <a
              href="https://sendqon.rektrs.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#101820] text-[#F7F8F3] text-sm font-semibold hover:bg-[#1E2B38]"
            >
              Visit sendqon.rektrs.com
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="rounded-2xl border border-[#101820]/12 bg-white p-7 space-y-4">
          <p className="text-xs font-semibold text-[#64748B]">Identity & Deployment Status</p>
          <h2 className="text-2xl font-bold text-[#101820]">Platform Transparency</h2>
          <ul className="space-y-3 text-sm text-[#64748B]">
            <li>
              <strong className="text-[#101820]">Keycloak OIDC (Live):</strong> Owner authentication uses PKCE S256 with server-side token exchange. Social login buttons are not enabled yet.
            </li>
            <li>
              <strong className="text-[#101820]">Offline/Bank-Transfer Billing (Live):</strong> Online payment gateways (such as PayFast) are not active yet; invoices are verified via bank transfer.
            </li>
            <li>
              <strong className="text-[#101820]">Outbound Email Relay (Pending Allowlist):</strong> Automated email verification and invoice reminders are paused until the server IP allowlist step completes.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}

export function HardwarePage() {
  useDocumentMeta({
    title: 'Hardware — Zill Bill',
    description: 'Run Zill Bill in modern browsers across countertop terminals, mounted kitchen displays, and waiter handheld tablets.',
    canonicalPath: '/hardware',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-12">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-5">
          <p className="text-xs font-semibold text-[#64748B]">Hardware</p>
          <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
            Bring modern web-ready hardware to every station.
          </h1>
          <p className="mt-4 text-base text-[#64748B] leading-relaxed">
            Zill Bill is engineered as a responsive web platform (320px–1920px) with 44px touch targets, so your front counter, kitchen pass, and dining room run cleanly on standard touchscreens and tablets without proprietary lock-in.
          </p>
          <div className="mt-7">
            <ZbLink
              to="/book-demo"
              className="inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635]"
            >
              Ask about hardware sizing
            </ZbLink>
          </div>
        </div>
        <div className="lg:col-span-7">
          <div className="rounded-2xl overflow-hidden border border-[#101820]/10 bg-[#101820] aspect-[16/9]">
            <ResilientImage
              src={ZILLBILL_IMAGES.hardwareSuite}
              alt="Countertop POS terminal, thermal receipt printer, and contactless reader"
              fallbackTitle="Zill Bill Hardware Kit"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {[
          {
            title: 'Front Counter Terminal',
            detail: 'Desktop or 13–15 inch touch display running Chromium/Safari for Zill Bill POS and Pay.',
          },
          {
            title: 'Kitchen Pass Display',
            detail: 'Wall- or arm-mounted 11–22 inch screen bookmarked directly to https://<slug>.zillbill.com/kitchen.',
          },
          {
            title: 'Tableside Handhelds',
            detail: 'Any modern Android or iOS phone/tablet sized cleanly for Zill Bill Connect at /waiter.',
          },
        ].map((card) => (
          <div key={card.title} className="rounded-2xl border border-[#101820]/10 bg-white p-6">
            <h2 className="text-lg font-bold text-[#101820]">{card.title}</h2>
            <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{card.detail}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function EnterprisePage() {
  useDocumentMeta({
    title: 'Enterprise — Zill Bill',
    description: 'Multi-branch restaurant rollouts beyond 3 locations with guided onboarding and dedicated support.',
    canonicalPath: '/enterprise',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        <div className="lg:col-span-5 space-y-6">
          <p className="text-xs font-semibold text-[#64748B]">Enterprise</p>
          <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
            Built for restaurant groups expanding past three branches.
          </h1>
          <p className="text-base text-[#64748B] leading-relaxed">
            Our Pro plan covers up to 3 branches at Rs 24,000/month. If your hospitality group operates 4 or more branches or requires staged rollout planning, connect directly with our onboarding team.
          </p>
          <ul className="space-y-3 text-sm text-[#101820]">
            {[
              'Dedicated subdomain isolation per brand or group',
              'Structured branch onboarding and staff PIN setup',
              'Consolidated invoice administration',
              'Priority engineering and rollout coordination',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <Check className="h-4 w-4 text-[#101820] shrink-0 mt-0.5" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="lg:col-span-7">
          <InquiryForm
            inquiryType="enterprise"
            sourcePath="/enterprise"
            defaultPlan="enterprise"
            submitLabel="Request Enterprise Consultation"
          />
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// SOLUTIONS PAGES (/solutions & /solutions/:slug)
// ============================================================================
export function SolutionsIndexPage() {
  useDocumentMeta({
    title: 'Solutions — Zill Bill',
    description: 'Tailored Zill Bill workflows for dine-in restaurants, quick service, cafes, cloud kitchens, and multi-branch groups.',
    canonicalPath: '/solutions',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-12">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold text-[#64748B]">Solutions</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
          Shaped around how your dining room and kitchen actually run.
        </h1>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {SOLUTIONS.map((sol) => (
          <ZbLink
            key={sol.slug}
            to={`/solutions/${sol.slug}`}
            className="group rounded-2xl border border-[#101820]/12 bg-white p-7 flex flex-col justify-between hover:border-[#101820]/30 transition-colors"
          >
            <div>
              <h2 className="text-xl font-bold text-[#101820]">{sol.name}</h2>
              <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{sol.summary}</p>
            </div>
            <div className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-[#101820]">
              <span>Explore solution</span>
              <ArrowRight className="h-4 w-4 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
            </div>
          </ZbLink>
        ))}
      </div>
    </div>
  );
}

export function SolutionDetailPage({ slug }: { slug: string }) {
  const { startSignup } = useZillBill();
  const sol = SOLUTIONS.find((s) => s.slug === slug);

  useDocumentMeta({
    title: sol ? `${sol.name} — Zill Bill Solutions` : 'Solution Not Found — Zill Bill',
    description: sol?.summary || 'Zill Bill restaurant operating solutions.',
    canonicalPath: `/solutions/${slug}`,
  });

  if (!sol) return <NotFoundPage />;

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-12">
      <div className="max-w-3xl">
        <p className="text-xs font-semibold text-[#64748B]">Solutions · {sol.name}</p>
        <h1 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">{sol.tagline}</h1>
        <p className="mt-4 text-base text-[#64748B] leading-relaxed">{sol.summary}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-[#101820]/10 bg-white p-7">
          <h2 className="text-lg font-bold text-[#101820]">Common operational friction</h2>
          <ul className="mt-4 space-y-3 text-sm text-[#64748B]">
            {sol.challenges.map((c) => (
              <li key={c} className="leading-relaxed">• {c}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl border border-[#101820]/10 bg-white p-7">
          <h2 className="text-lg font-bold text-[#101820]">How Zill Bill fits</h2>
          <div className="mt-4 space-y-4">
            {sol.howZillBillHelps.map((h) => (
              <div key={h.title}>
                <h3 className="text-sm font-bold text-[#101820]">{h.title}</h3>
                <p className="mt-1 text-sm text-[#64748B] leading-relaxed">{h.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-[#101820] text-[#F7F8F3] p-8 flex flex-col md:flex-row md:items-center justify-between gap-6 zb-dark-surface">
        <div>
          <p className="text-xs font-semibold text-[#C8F546]">Recommended Plan: {sol.recommendedPlan.toUpperCase()}</p>
          <p className="mt-2 text-sm text-[#F7F8F3]/80">
            Products: {sol.productsUsed.join(' · ')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void startSignup({ preferredPlan: sol.recommendedPlan })}
          className="min-h-[48px] px-6 py-3 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635] whitespace-nowrap"
        >
          Start 3-day free trial
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// RESOURCES, PRODUCT TOURS, HELP, WHATS NEW, ABOUT
// ============================================================================
export function ResourcesPage() {
  useDocumentMeta({
    title: 'Resources — Zill Bill',
    description: 'Product tours, help center articles, platform release notes, and onboarding documentation for Zill Bill.',
    canonicalPath: '/resources',
  });

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-10">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold text-[#64748B]">Resources</p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight text-[#101820]">
          Everything your team needs to evaluate and launch.
        </h1>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {[
          { to: '/product-tours', title: 'Product Tours', desc: 'Visual walkthrough of POS, Kitchen, Connect, Pay, and Insights plus the Rektrs Demo Tenant.' },
          { to: '/help', title: 'Help Center', desc: 'Clear answers on 3-day free trials, Keycloak PKCE login, staff PINs, and bank-transfer billing.' },
          { to: '/whats-new', title: "What's New", desc: 'Chronological updates on live capabilities and honest rollout milestones.' },
          { to: '/support', title: 'Support', desc: 'Get direct help from our onboarding team or submit a support inquiry.' },
        ].map((card) => (
          <ZbLink
            key={card.to}
            to={card.to}
            className="rounded-2xl border border-[#101820]/12 bg-white p-7 hover:border-[#101820]/30 transition-colors"
          >
            <h2 className="text-xl font-bold text-[#101820]">{card.title}</h2>
            <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{card.desc}</p>
            <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#101820]">
              Open <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </ZbLink>
        ))}
      </div>
    </div>
  );
}

export function ProductToursPage() {
  useDocumentMeta({
    title: 'Product Tours — Zill Bill',
    description: 'Walk through Zill Bill POS, Kitchen, Connect, Pay, Insights, and preview the Rektrs Demo Restaurant workspace.',
    canonicalPath: '/product-tours',
  });

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-12">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-[#64748B]">Product Tours</p>
          <h1 className="mt-2 text-4xl font-extrabold tracking-tight text-[#101820]">
            Tour the five Zill Bill surfaces.
          </h1>
          <p className="mt-3 text-base text-[#64748B]">
            Inspect how each operational surface launches from your Customer Dashboard, or open the Rektrs Demo Tenant directly.
          </p>
        </div>
        <ZbLink
          to="/t/rektrs"
          className="inline-flex items-center justify-center min-h-[48px] px-5 py-2.5 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold hover:bg-[#B8E635] whitespace-nowrap"
        >
          Open Rektrs Demo Tenant
        </ZbLink>
      </div>

      <div className="space-y-6">
        {SUB_PRODUCTS.map((p, idx) => (
          <div key={p.slug} className="rounded-2xl border border-[#101820]/12 bg-white p-6 sm:p-8 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            <div className="md:col-span-7">
              <p className="font-mono-tabular text-xs font-semibold text-[#64748B]">0{idx + 1}. {p.roleLabel}</p>
              <h2 className="mt-1.5 text-2xl font-bold text-[#101820]">{p.name}</h2>
              <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{p.description}</p>
              <p className="mt-3 text-xs text-[#64748B]">{p.launcherNote}</p>
            </div>
            <div className="md:col-span-5 rounded-xl overflow-hidden border border-[#101820]/10 aspect-[4/3] bg-[#101820]">
              <ResilientImage src={p.image} alt={p.imageAlt} fallbackTitle={p.name} className="w-full h-full object-cover" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function HelpPage() {
  useDocumentMeta({
    title: 'Help Center — Zill Bill',
    description: 'Answers on Zill Bill trials, Keycloak PKCE authentication, staff PINs, tenant launchers, and bank-transfer billing.',
    canonicalPath: '/help',
  });

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-10">
      <div>
        <p className="text-xs font-semibold text-[#64748B]">Help Center</p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight text-[#101820]">
          Straight answers on setup, auth, and billing.
        </h1>
      </div>
      <div className="space-y-4">
        {HELP_ARTICLES.map((article) => (
          <article key={article.title} className="rounded-2xl border border-[#101820]/10 bg-white p-6 sm:p-7">
            <p className="text-xs font-semibold text-[#64748B]">{article.category}</p>
            <h2 className="mt-1 text-lg font-bold text-[#101820]">{article.title}</h2>
            <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{article.body}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

export function WhatsNewPage() {
  useDocumentMeta({
    title: "What's New — Zill Bill",
    description: 'Latest releases and transparent engineering milestones for Zill Bill.',
    canonicalPath: '/whats-new',
  });

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-10">
      <div>
        <p className="text-xs font-semibold text-[#64748B]">What&apos;s New</p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight text-[#101820]">Platform updates</h1>
      </div>
      <div className="space-y-5">
        {WHAT_IS_NEW_ENTRIES.map((entry) => (
          <article key={entry.title} className="rounded-2xl border border-[#101820]/10 bg-white p-6 sm:p-7">
            <div className="text-xs font-medium text-[#64748B]">
              <span>{entry.date}</span>
              <span className="mx-2" aria-hidden="true">·</span>
              <span>{entry.area}</span>
            </div>
            <h2 className="mt-2 text-xl font-bold text-[#101820]">{entry.title}</h2>
            <p className="mt-2 text-sm text-[#64748B] leading-relaxed">{entry.detail}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

export function AboutPage() {
  const { runtimeConfig } = useZillBill();
  useDocumentMeta({
    title: 'About — Zill Bill',
    description: 'Zill Bill is a Unified Restaurant Operating System built by Rektrs to take hospitality operations beyond billing.',
    canonicalPath: '/about',
  });

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-8">
      <p className="text-xs font-semibold text-[#64748B]">About Zill Bill</p>
      <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
        Built to take restaurants beyond billing.
      </h1>
      <p className="text-base text-[#64748B] leading-relaxed">
        Zill Bill is a Unified Restaurant Operating System designed around a simple premise: every order — whether rung at the counter, entered tableside, routed to the kitchen pass, or settled at the end of a shift — belongs in one coherent system.
      </p>
      <p className="text-base text-[#64748B] leading-relaxed">
        We prioritize straightforward PKR pricing, clear multi-tenant isolation, standards-based authentication, and transparent communication about every capability we ship.
      </p>
      <div className="rounded-2xl border border-[#101820]/10 bg-white p-6">
        <h2 className="text-base font-bold text-[#101820]">Direct Contact</h2>
        <p className="mt-1.5 text-sm text-[#64748B]">
          Reach our team anytime at{' '}
          <a href={`mailto:${runtimeConfig.publicContactEmail}`} className="font-semibold text-[#101820] underline underline-offset-4">
            {runtimeConfig.publicContactEmail}
          </a>{' '}
          or request a live walkthrough via <ZbLink to="/book-demo" className="font-semibold text-[#101820] underline underline-offset-4">Book a Demo</ZbLink>.
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// BOOK DEMO, CONTACT, PARTNERS, SUPPORT
// ============================================================================
export function BookDemoPage() {
  const { runtimeConfig } = useZillBill();
  useDocumentMeta({
    title: 'Book a Demo — Zill Bill',
    description: 'Schedule a live Zill Bill walkthrough for your restaurant, cafe, or multi-branch hospitality group.',
    canonicalPath: '/book-demo',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        <div className="lg:col-span-5 space-y-6">
          <p className="text-xs font-semibold text-[#64748B]">Book a Demo</p>
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#101820]">
            See Zill Bill tailored to your floor plan.
          </h1>
          <p className="text-base text-[#64748B] leading-relaxed">
            Share your branch count and service model. Our team will walk you through Starter, Growth, and Pro plans, tenant subdomain provisioning, and staff PIN access.
          </p>
          <div className="rounded-2xl border border-[#101820]/10 bg-white p-6 space-y-2 text-sm text-[#64748B]">
            <p className="font-semibold text-[#101820]">Prefer direct email?</p>
            <p>
              Write to{' '}
              <a href={`mailto:${runtimeConfig.publicContactEmail}`} className="font-semibold text-[#101820] underline underline-offset-4">
                {runtimeConfig.publicContactEmail}
              </a>
            </p>
          </div>
        </div>
        <div className="lg:col-span-7">
          <InquiryForm inquiryType="demo" sourcePath="/book-demo" submitLabel="Book a Demo" />
        </div>
      </div>
    </div>
  );
}

export function ContactPage() {
  const { runtimeConfig } = useZillBill();
  useDocumentMeta({
    title: 'Contact — Zill Bill',
    description: 'Contact the Zill Bill team for sales, onboarding, or general questions.',
    canonicalPath: '/contact',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        <div className="lg:col-span-5 space-y-5">
          <p className="text-xs font-semibold text-[#64748B]">Contact</p>
          <h1 className="text-4xl font-extrabold tracking-tight text-[#101820]">Get in touch with Zill Bill.</h1>
          <p className="text-base text-[#64748B] leading-relaxed">
            Questions about plans, multi-branch deployments, or Sendqon integration? Send us a message or email{' '}
            <a href={`mailto:${runtimeConfig.publicContactEmail}`} className="font-semibold text-[#101820] underline underline-offset-4">
              {runtimeConfig.publicContactEmail}
            </a>.
          </p>
        </div>
        <div className="lg:col-span-7">
          <InquiryForm inquiryType="contact" sourcePath="/contact" submitLabel="Send Message" />
        </div>
      </div>
    </div>
  );
}

export function PartnersPage() {
  useDocumentMeta({
    title: 'Partners — Zill Bill',
    description: 'Partner with Zill Bill to bring unified restaurant operations to hospitality businesses.',
    canonicalPath: '/partners',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        <div className="lg:col-span-5 space-y-5">
          <p className="text-xs font-semibold text-[#64748B]">Partners</p>
          <h1 className="text-4xl font-extrabold tracking-tight text-[#101820]">
            Hardware resellers, consultants, and hospitality partners.
          </h1>
          <p className="text-base text-[#64748B] leading-relaxed">
            Help restaurant owners deploy Zill Bill POS, Kitchen, Connect, Pay, and Insights across single-branch and multi-branch venues.
          </p>
        </div>
        <div className="lg:col-span-7">
          <InquiryForm inquiryType="partners" sourcePath="/partners" submitLabel="Apply to Partner" />
        </div>
      </div>
    </div>
  );
}

export function SupportPage() {
  const { runtimeConfig } = useZillBill();
  useDocumentMeta({
    title: 'Support — Zill Bill',
    description: 'Reach Zill Bill support for onboarding help, invoice verification, or staff PIN questions.',
    canonicalPath: '/support',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        <div className="lg:col-span-5 space-y-5">
          <p className="text-xs font-semibold text-[#64748B]">Support</p>
          <h1 className="text-4xl font-extrabold tracking-tight text-[#101820]">Onboarding & operational support.</h1>
          <p className="text-base text-[#64748B] leading-relaxed">
            Need help confirming a bank-transfer invoice, setting up a new branch, or troubleshooting a tenant launcher? Contact{' '}
            <a href={`mailto:${runtimeConfig.publicContactEmail}`} className="font-semibold text-[#101820] underline underline-offset-4">
              {runtimeConfig.publicContactEmail}
            </a>{' '}
            or submit your request here.
          </p>
          <ZbLink to="/help" className="inline-flex items-center gap-1.5 text-sm font-bold text-[#101820] underline underline-offset-4">
            Browse Help Center articles →
          </ZbLink>
        </div>
        <div className="lg:col-span-7">
          <InquiryForm inquiryType="support" sourcePath="/support" submitLabel="Submit Support Request" />
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// PRIVACY, TERMS, AUTH REDIRECTS (/login & /get-started), 404
// ============================================================================
export function LegalPage({ kind }: { kind: 'privacy' | 'terms' }) {
  const { runtimeConfig } = useZillBill();
  const isPrivacy = kind === 'privacy';
  useDocumentMeta({
    title: isPrivacy ? 'Privacy Policy — Zill Bill' : 'Terms of Service — Zill Bill',
    description: isPrivacy
      ? 'How Zill Bill handles account, tenant, and inquiry data.'
      : 'Service terms, 3-day free trial policy, and billing rules for Zill Bill.',
    canonicalPath: isPrivacy ? '/privacy' : '/terms',
  });

  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-14 lg:py-20 space-y-8">
      <div>
        <p className="text-xs font-semibold text-[#64748B]">Legal</p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight text-[#101820]">
          {isPrivacy ? 'Privacy Policy' : 'Terms of Service'}
        </h1>
      </div>
      {isPrivacy ? (
        <div className="space-y-6 text-sm text-[#64748B] leading-relaxed">
          <p>
            Zill Bill collects only the operational information required to provision your restaurant workspace, authenticate owners through Keycloak OIDC (login.rektrs.com), verify staff PIN sessions on your restaurant subdomain, and respond to demo or support inquiries.
          </p>
          <p>
            Authentication tokens are exchanged server-side and stored exclusively in HttpOnly session cookies (zillbill_session and tenant-scoped zillbill_staff). Browser JavaScript never receives raw OAuth tokens.
          </p>
          <p>
            For privacy or data removal inquiries, email{' '}
            <a href={`mailto:${runtimeConfig.publicContactEmail}`} className="font-semibold text-[#101820] underline">
              {runtimeConfig.publicContactEmail}
            </a>.
          </p>
        </div>
      ) : (
        <div className="space-y-6 text-sm text-[#64748B] leading-relaxed">
          <p>
            Every Zill Bill plan (Starter Rs 6,000/month, Growth Rs 12,000/month, Pro Rs 24,000/month) begins with a 3-day free trial. An initial unpaid invoice is generated at onboarding and settled via offline/bank transfer.
          </p>
          <p>
            If an invoice remains unpaid after the 3-day trial period expires, the subscription transitions to expired and tenant access is suspended until payment is verified and marked paid, restoring active service for a one-month billing period.
          </p>
          <p>
            Optional Sendqon integration is governed and billed separately by Sendqon at sendqon.rektrs.com.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * /login and /get-started trigger Keycloak PKCE S256 immediately with zero intermediate website form.
 */
export function DirectAuthRedirectPage({ mode }: { mode: 'login' | 'signup' }) {
  const { startLogin, startSignup } = useZillBill();
  const { navigate } = useRouter();

  useEffect(() => {
    if (mode === 'signup') {
      void startSignup();
    } else {
      void startLogin();
    }
  }, [mode, startLogin, startSignup]);

  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center space-y-4">
      <h1 className="text-xl font-bold text-[#101820]">
        {mode === 'signup' ? 'Opening Keycloak registration...' : 'Opening Keycloak sign-in...'}
      </h1>
      <p className="text-sm text-[#64748B]">
        Preparing secure PKCE S256 parameters. If you are not redirected automatically, click below.
      </p>
      <div className="flex items-center justify-center gap-3 pt-2">
        <button
          type="button"
          onClick={() => (mode === 'signup' ? void startSignup() : void startLogin())}
          className="min-h-[44px] px-5 py-2 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold"
        >
          Continue to Keycloak
        </button>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820]"
        >
          Back home
        </button>
      </div>
    </div>
  );
}

export function NotFoundPage() {
  useDocumentMeta({
    title: 'Page Not Found — Zill Bill',
    description: 'The requested page could not be found on Zill Bill.',
    canonicalPath: '/404',
  });

  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center space-y-5">
      <p className="font-mono-tabular text-sm font-bold text-[#64748B]">404</p>
      <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#101820]">
        This page does not exist.
      </h1>
      <p className="text-sm text-[#64748B]">
        Check the URL or head back to Zill Bill home, live pricing, or book a demo.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <ZbLink
          to="/"
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C8F546] text-[#101820] text-sm font-bold"
        >
          Go to Home
        </ZbLink>
        <ZbLink
          to="/pricing"
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl border border-[#101820]/15 bg-white text-sm font-semibold text-[#101820]"
        >
          View Pricing
        </ZbLink>
      </div>
    </div>
  );
}
