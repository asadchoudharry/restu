import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { InquiryForm } from '@zb/components/InquiryForm';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { SITE_META } from '@zb/data/routes';
import { NativeAuthPage } from '@zb/pages/auth/NativeAuthPage';

export function AboutPage() {
  return (
    <div>
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/about" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">About Zill Bill · Built by {SITE_META.companyLegal}</p>
            <h1 className="text-page-display text-[#101820]">
              Built so real restaurants never have to choose between global software they cannot localize and legacy tills they cannot trust.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Zill Bill is engineered end-to-end by {SITE_META.companyLegal} as a unified restaurant POS and modular vertical ERP platform. Starting with deep operational realities in Pakistan—Mandi cash runs, dual-rate provincial taxes, blind Close-Z shifts, customer udhaar, and Urdu kitchen clarity—and architected from day one for GCC and international restaurant groups.
            </p>
          </div>
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[
            {
              title: 'Modular Core, Zero Bloat',
              body: 'Every restaurant begins on a clean, fast operational core and activates additional modules on demand via Operqon.',
            },
            {
              title: 'Provably Accurate Money Path',
              body: 'Server-computed exact financial math, idempotent transactions, and balanced double-entry journals keep accounts trustworthy.',
            },
            {
              title: 'Direct Merchant Ownership',
              body: 'Restaurants keep direct ownership of their payment gateways, tax credentials, and WhatsApp business numbers.',
            },
            {
              title: 'Strict Multi-Tenant Isolation',
              body: 'Database-level tenant isolation keeps every restaurant brand’s financial and operational records strictly separated.',
            },
            {
              title: 'Designed for Real Shifts',
              body: 'Daylight touch counters for sunny storefronts, dark-slate KDS displays for hot kitchens, and local Edge Bridge continuity for ISP outages.',
            },
            {
              title: 'Built for Multi-Branch Growth',
              body: 'From a single espresso counter to a 100-branch restaurant group, every branch shares one unified menu, recipe, and accounting architecture.',
            },
          ].map((pillar) => (
            <div key={pillar.title} className="p-6 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 space-y-2.5">
              <h2 className="text-lg font-bold text-[#101820]">{pillar.title}</h2>
              <p className="text-sm text-[#475569] leading-relaxed">{pillar.body}</p>
            </div>
          ))}
        </div>
      </section>

      <ConversionPanel headline="Meet the team behind Zill Bill." />
    </div>
  );
}

export function BookDemoPage() {
  const [params] = useSearchParams();
  const tier = params.get('tier') || params.get('product') || '';
  const typeParam = params.get('type') === 'pricing' ? 'pricing' : 'demo';
  const modulesRaw = params.get('modules') || '';
  const modules = modulesRaw
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);

  return (
    <section className="pt-10 pb-20 lg:pt-14 lg:pb-24 bg-[#F7F8F3]">
      <div className="zb-container">
        <Breadcrumbs currentPath="/book-demo" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          <div className="lg:col-span-5 space-y-6">
            <p className="text-xs font-medium text-[#64748B]">
              {typeParam === 'pricing' ? 'Commercial Pricing Request' : 'Book a Tailored Demo'}
            </p>
            <h1 className="text-page-display text-[#101820]">
              {typeParam === 'pricing'
                ? 'Request a tailored quote for your Zill Bill stack.'
                : 'See your own restaurant running on Zill Bill.'}
            </h1>
            <p className="text-base text-[#475569] leading-relaxed">
              Share your format, branch count, and operational goals. We prepare a focused walkthrough covering counter POS workflows, Operqon modules, hardware setup, and local payment and tax integrations.
            </p>

            <ul className="space-y-3 pt-2 border-t border-[#101820]/10 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Tailored to dine-in, QSR, café, cloud kitchen, or multi-branch workflows.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Live walkthrough of POS, Kitchen KDS, Inventory ERP, and Owner Pulse.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Hardware compatibility check for your existing tills and thermal printers.</span>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-7 rounded-2xl bg-white border border-[#101820]/12 p-6 sm:p-8 lg:p-10">
            <InquiryForm
              inquiryType={typeParam}
              defaultPlan={tier}
              defaultModules={modules}
              submitLabel={typeParam === 'pricing' ? 'Request Pricing Quote' : 'Book a Demo'}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

export function ContactPage() {
  return (
    <section className="pt-10 pb-20 lg:pt-14 lg:pb-24 bg-[#F7F8F3]">
      <div className="zb-container">
        <Breadcrumbs currentPath="/contact" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Contact Zill Bill</p>
            <h1 className="text-page-display text-[#101820]">Speak with our onboarding and commercial team.</h1>
            <p className="text-base text-[#475569] leading-relaxed">
              Reach out for general inquiries, hardware verification, multi-branch rollout planning, or career and partnership introductions.
            </p>
            <div className="p-5 rounded-xl bg-white border border-[#101820]/10 space-y-2 text-sm text-[#475569]">
              <div className="font-semibold text-[#101820]">Direct pathways</div>
              <div className="flex flex-col gap-1.5 text-xs">
                <Link to="/book-demo" className="text-[#101820] hover:underline">Book a product demo →</Link>
                <Link to="/partners" className="text-[#101820] hover:underline">Hardware & reseller partnerships →</Link>
                <Link to="/support" className="text-[#101820] hover:underline">Operational & technical support →</Link>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-2xl bg-white border border-[#101820]/12 p-6 sm:p-8 lg:p-10">
            <InquiryForm inquiryType="contact" submitLabel="Send Inquiry" />
          </div>
        </div>
      </div>
    </section>
  );
}

export function PartnersPage() {
  return (
    <section className="pt-10 pb-20 lg:pt-14 lg:pb-24 bg-[#F7F8F3]">
      <div className="zb-container">
        <Breadcrumbs currentPath="/partners" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Partner Ecosystem</p>
            <h1 className="text-page-display text-[#101820]">Partner with Zill Bill across hardware, payments, and regional rollouts.</h1>
            <p className="text-base text-[#475569] leading-relaxed">
              Zill Bill is owned end-to-end by {SITE_META.companyLegal} and never white-labelled—and we collaborate closely with POS hardware suppliers, hospitality consultants, and payment/fiscal service providers to deliver reliable local deployments.
            </p>
            <ul className="space-y-2.5 text-sm text-[#101820] pt-2">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>POS terminal, thermal printer, and KDS display hardware suppliers</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Restaurant implementation, menu engineering, and accounting advisors</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Regional payment, fiscal, and GCC hospitality expansion partners</span>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-7 rounded-2xl bg-white border border-[#101820]/12 p-6 sm:p-8 lg:p-10">
            <InquiryForm inquiryType="partner" submitLabel="Submit Partner Inquiry" />
          </div>
        </div>
      </div>
    </section>
  );
}

export function SupportPage() {
  return (
    <section className="pt-10 pb-20 lg:pt-14 lg:pb-24 bg-[#F7F8F3]">
      <div className="zb-container">
        <Breadcrumbs currentPath="/support" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Operational Support</p>
            <h1 className="text-page-display text-[#101820]">Get help with shifts, printers, plugins, or workspace access.</h1>
            <p className="text-base text-[#475569] leading-relaxed">
              Before opening a request, check our operational guides for immediate step-by-step instructions on blind Close-Z, offline Edge Bridge recovery, and integration sandbox tests.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link
                to="/help"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-white border border-[#101820]/15 text-[#101820] hover:bg-[#EFF1E9]"
              >
                <span>Open Help Center</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/hardware"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-white border border-[#101820]/15 text-[#101820] hover:bg-[#EFF1E9]"
              >
                <span>Hardware Specs</span>
              </Link>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-2xl bg-white border border-[#101820]/12 p-6 sm:p-8 lg:p-10">
            <InquiryForm inquiryType="support" submitLabel="Submit Support Request" />
          </div>
        </div>
      </div>
    </section>
  );
}

export function PrivacyPage() {
  return (
    <section className="pt-10 pb-20 lg:pt-14 lg:pb-24 bg-[#F7F8F3]">
      <div className="zb-container max-w-3xl space-y-6">
        <Breadcrumbs currentPath="/privacy" />
        <p className="text-xs font-medium text-[#64748B]">Legal · {SITE_META.companyLegal}</p>
        <h1 className="text-page-display text-[#101820]">Privacy Policy</h1>
        <div className="p-6 sm:p-8 rounded-2xl bg-white border border-[#101820]/10 space-y-5 text-sm sm:text-base text-[#475569] leading-relaxed">
          <p>
            <strong>Information We Collect:</strong> When you request a demo, pricing quote, partnership, or operational support through this website, {SITE_META.companyLegal} collects only the business contact and restaurant scope details you submit in our inquiry forms.
          </p>
          <p>
            <strong>How We Use Your Information:</strong> Submitted contact details are used solely to respond to your inquiry, prepare tailored onboarding guidance, and coordinate product support. We do not sell or rent customer contact information to third parties.
          </p>
          <p>
            <strong>Platform Data Isolation:</strong> This public website is strictly isolated from authenticated Zill Bill restaurant workspaces. Tenant orders, receipts, staff credentials, and financial ledgers reside inside dedicated, isolated tenant environments.
          </p>
          <p>
            <strong>Privacy Inquiries:</strong> To request access to, correction of, or deletion of business contact information submitted through this website, please contact our team via the <Link to="/contact" className="text-[#101820] underline">Contact page</Link>.
          </p>
        </div>
      </div>
    </section>
  );
}

export function TermsPage() {
  return (
    <section className="pt-10 pb-20 lg:pt-14 lg:pb-24 bg-[#F7F8F3]">
      <div className="zb-container max-w-3xl space-y-6">
        <Breadcrumbs currentPath="/terms" />
        <p className="text-xs font-medium text-[#64748B]">Legal · {SITE_META.companyLegal}</p>
        <h1 className="text-page-display text-[#101820]">Terms of Service</h1>
        <div className="p-6 sm:p-8 rounded-2xl bg-white border border-[#101820]/10 space-y-5 text-sm sm:text-base text-[#475569] leading-relaxed">
          <p>
            <strong>Platform Access & Accounts:</strong> Use of Zill Bill software, workspaces, and associated Operqon modules is governed by the Master Services Agreement and subscription order executed between your business and {SITE_META.companyLegal}.
          </p>
          <p>
            <strong>Commercial Agreements:</strong> Subscription tiers, branch and terminal entitlements, integration fees, hardware requirements, and onboarding schedules are defined in your signed commercial agreement with {SITE_META.companyLegal}.
          </p>
          <p>
            <strong>Intellectual Property:</strong> All Zill Bill trademarks, logos, software interfaces, and documentation displayed on this website are the exclusive property of {SITE_META.companyLegal}. Unauthorized reproduction or redistribution is prohibited.
          </p>
        </div>
      </div>
    </section>
  );
}

export function WorkspacePortalPage({ mode }: { mode: 'login' | 'get-started' }) {
  return <NativeAuthPage mode={mode === 'login' ? 'login' : 'signup'} />;
}
