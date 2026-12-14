import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { ModularStackStage } from '@zb/components/three/SceneStage';
import { PRODUCT_FAMILIES } from '@zb/data/products';
import { ROLE_PROFILES } from '@zb/data/solutions';

const ONBOARDING_STEPS = [
  {
    step: '01',
    title: 'Scope & Module Alignment',
    detail: 'Review your service format, branch count, hardware setup, and regional fiscal or wallet integration needs with our onboarding team.',
  },
  {
    step: '02',
    title: 'Workspace Provisioning & Rektrs ID',
    detail: 'Your isolated restaurant workspace is provisioned with strict tenant security, Rektrs ID owner credentials, and Staff PIN roles.',
  },
  {
    step: '03',
    title: 'Menu, Recipes & Integration Setup',
    detail: 'Configure base categories, modifiers, kitchen station routes, and test live connections for your fiscal and payment integrations.',
  },
  {
    step: '04',
    title: 'Shift Training & Go-Live',
    detail: 'Verify sequential shifts, printer and KDS routing, Local Edge Bridge offline continuity, and balanced daily Close-Z journals across your team.',
  },
];

export default function PlatformPage() {
  const [viewMode, setViewMode] = useState<'3d' | 'visual'>('3d');

  return (
    <div>
      {/* Hero */}
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 zb-hero-backdrop">
        <div className="zb-container">
          <Breadcrumbs currentPath="/platform" />
          <div className="max-w-4xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Platform Architecture · Beyond Billing</p>
            <h1 className="text-page-display text-[#101820]">
              A modular restaurant operating system built on one provably accurate core.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed max-w-2xl">
              Zill Bill combines a fast, uncluttered Core POS with optional operational modules, merchant-owned fiscal and payment integrations, and multi-branch enterprise controls—unified across five connected product families.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/book-demo"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>Book a Platform Demo</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/modules"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>Explore Operqon Modules</span>
              </Link>
            </div>
          </div>

          <div className="mt-10 lg:mt-14 space-y-4">
            <div className="flex justify-end">
              <div
                role="tablist"
                aria-label="Platform visualization mode"
                className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#101820]/6 border border-[#101820]/10"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === '3d'}
                  onClick={() => setViewMode('3d')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    viewMode === '3d' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  Interactive 3D Stack
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'visual'}
                  onClick={() => setViewMode('visual')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    viewMode === 'visual' ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
                  }`}
                >
                  Suite Overview
                </button>
              </div>
            </div>

            {viewMode === '3d' ? (
              <ModularStackStage heightClass="h-[440px] sm:h-[520px] lg:h-[560px]" />
            ) : (
              <ProductVisual assetId="J07" priority frame="editorial" />
            )}
          </div>
        </div>
      </section>

      {/* Four Architectural Layers */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Layered Modular Design</p>
            <h2 className="text-section-display text-[#101820]">
              How Zill Bill Core, Operqon modules, and integrations work together.
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {[
              {
                tag: '01 · Core Platform',
                title: 'Core POS & Double-Entry Accounting Ledger',
                points: [
                  'Rektrs ID sign-in for owners and managers paired with fast Staff PINs on counter tills',
                  'Counter billing, base menu, modifiers, instant sold-out toggle, sequential shifts, and blind Close-Z',
                  'Server-verified minor-unit totals and automated balanced double-entry journals',
                  'Local Edge Bridge offline queue and strict database-level tenant isolation',
                ],
              },
              {
                tag: '02 · Operational Modules',
                title: '14 Optional Operational Suites',
                points: [
                  'Dynamic interface hides inactive modules completely so staff screens stay fast and clean',
                  'Kitchen Display System, Dine-In Floor & Waiter App, Advanced Check Splitting, Recipe & Mandi Inventory, and Combos',
                  'In-House Rider Dispatch, Corporate Khata, Owner Live Pulse, QR Table Ordering, Aggregator Hub, Direct Storefront, Payroll, Digital Menu Boards, and Review Interceptor',
                  'Every module posts structured accounting events directly into the core financial ledger',
                ],
              },
              {
                tag: '03 · Integrations',
                title: 'Fiscal, Payment & Messaging Connectors',
                points: [
                  'Connect PRA e-IMS, FBR, JazzCash, Easypaisa, Raast/PayFast, Sendqon WhatsApp & SMS, and Foodpanda using your own merchant credentials',
                  'AES-256-GCM encrypted credential storage with a guided 3-step sandbox connection test',
                  'Built-in idempotency protection prevents duplicate fiscal filings or webhook retries',
                  'Per-branch and per-till activation for multi-region restaurant operations',
                ],
              },
              {
                tag: '04 · Enterprise',
                title: 'Multi-Branch, AI & International Scale',
                points: [
                  'Central Kitchen commissary requisitions, dispatch challans, GRNs, and inter-branch transfer pricing',
                  'Automated Franchise Royalty accounting and Dark Kitchen Multi-Brand separation',
                  'Event Catering & Banquets, AI Prep Forecasting & Kitchen Scale IoT, Supplier Auto-PO & Loyalty',
                  'Multi-Terminal LAN Mesh failover and configurable 2- and 3-decimal currencies for GCC expansion',
                ],
              },
            ].map((layer) => (
              <div key={layer.tag} className="p-7 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 space-y-4">
                <p className="font-mono-tabular text-xs font-semibold text-[#64748B]">{layer.tag}</p>
                <h3 className="text-xl font-bold text-[#101820]">{layer.title}</h3>
                <ul className="space-y-2.5 text-sm text-[#475569]">
                  {layer.points.map((pt) => (
                    <li key={pt} className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Five Product Families */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-8">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Connected Product Suite</p>
            <h2 className="text-section-display text-[#101820]">Five surfaces, one shared source of truth.</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
            {PRODUCT_FAMILIES.map((p) => (
              <Link
                key={p.id}
                to={p.slug}
                className="group p-5 rounded-2xl bg-white border border-[#101820]/10 hover:border-[#101820]/30 flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="space-y-2">
                  <div className="text-sm font-bold text-[#101820]">{p.name}</div>
                  <p className="text-xs text-[#64748B] leading-relaxed">{p.navSummary}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#101820]">
                  <span>View</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Role-Specific Experiences */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Role-Specific Surfaces</p>
            <h2 className="text-section-display text-[#101820]">Every team member sees only what helps them execute faster.</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {ROLE_PROFILES.slice(0, 6).map((role) => (
              <div key={role.id} className="p-6 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 space-y-3">
                <p className="text-xs font-medium text-[#64748B]">{role.surface}</p>
                <h3 className="text-lg font-bold text-[#101820]">{role.role}</h3>
                <p className="text-sm text-[#475569] leading-relaxed">{role.summary}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Onboarding Journey */}
      <section className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-5 space-y-4">
            <p className="text-xs font-medium text-[#64748B]">Structured Onboarding</p>
            <h2 className="text-section-display text-[#101820]">From first walkthrough to verified Close-Z.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Our onboarding team helps you configure menus, permissions, fiscal connectors, and local counter hardware so every branch launches smoothly without service interruption.
            </p>
          </div>
          <div className="lg:col-span-7 divide-y divide-[#101820]/10 border-t border-[#101820]/10">
            {ONBOARDING_STEPS.map((s) => (
              <div key={s.step} className="py-6 grid grid-cols-1 sm:grid-cols-12 gap-3 sm:gap-6">
                <div className="sm:col-span-2 font-mono-tabular text-xs font-semibold text-[#64748B] pt-1">
                  {s.step}
                </div>
                <div className="sm:col-span-10 space-y-1.5">
                  <h3 className="text-base font-bold text-[#101820]">{s.title}</h3>
                  <p className="text-sm text-[#475569] leading-relaxed">{s.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <ConversionPanel headline="Architect Zill Bill around your restaurant." />
    </div>
  );
}
