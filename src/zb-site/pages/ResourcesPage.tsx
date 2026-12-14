import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ConversionPanel } from '@zb/components/ConversionPanel';

const RESOURCE_HUBS = [
  {
    category: 'Interactive Visuals',
    title: 'Product Tours',
    description: 'Explore Zill Bill POS, KDS, Waiter, Owner Pulse, Finance ERP, and Operqon screens by operating surface.',
    to: '/product-tours',
    cta: 'Open Product Tours',
  },
  {
    category: 'Walkthrough',
    title: 'How It Works',
    description: 'Trace a complete order end to end across ordering, kitchen preparation, payment splitting, and ledger posting.',
    to: '/how-it-works',
    cta: 'Explore Workflow',
  },
  {
    category: 'Architecture',
    title: 'Modules & Operqon App Store',
    description: 'Browse core hospitality tools, operational modules, local integrations, and multi-branch enterprise extensions.',
    to: '/modules',
    cta: 'Browse Modules',
  },
  {
    category: 'Connectivity',
    title: 'Integrations Catalog',
    description: 'Explore tax authority, digital wallet, WhatsApp/SMS, and food delivery connectors with direct credential setup.',
    to: '/integrations',
    cta: 'View Integrations',
  },
  {
    category: 'Infrastructure',
    title: 'Hardware Compatibility',
    description: 'Recommended specs for touch tills, 58/80mm thermal printers, dark-mode KDS displays, and local LAN networking.',
    to: '/hardware',
    cta: 'Check Hardware',
  },
  {
    category: 'Documentation',
    title: 'Help Center',
    description: 'Step-by-step operational guides for sequential shifts, blind Close-Z, KDS prep sync, and offline Edge Bridge recovery.',
    to: '/help',
    cta: 'Read Guides',
  },
  {
    category: 'Platform Highlights',
    title: "What's New",
    description: 'Explore the complete Zill Bill suite across core operations, kitchen workflows, finance ERP, and enterprise control.',
    to: '/whats-new',
    cta: 'Explore Highlights',
  },
  {
    category: 'Assistance',
    title: 'Operational Support',
    description: 'Submit an onboarding or technical support request directly to the Zill Bill team.',
    to: '/support',
    cta: 'Contact Support',
  },
];

export default function ResourcesPage() {
  return (
    <div>
      <section className="pt-10 pb-12 lg:pt-14 lg:pb-16 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/resources" />
          <div className="max-w-3xl space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Zill Bill Resources</p>
            <h1 className="text-page-display text-[#101820]">
              Practical documentation, product walkthroughs, and operational guides.
            </h1>
            <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
              Everything your restaurant team needs to evaluate Zill Bill, plan hardware and integrations, and run smooth daily shifts.
            </p>
          </div>
        </div>
      </section>

      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {RESOURCE_HUBS.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="group p-6 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 hover:border-[#101820]/30 flex flex-col justify-between gap-6 transition-colors"
            >
              <div className="space-y-2.5">
                <p className="text-xs font-medium text-[#64748B]">{item.category}</p>
                <h2 className="text-lg font-bold text-[#101820]">{item.title}</h2>
                <p className="text-sm text-[#475569] leading-relaxed">{item.description}</p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101820]">
                <span>{item.cta}</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
              </span>
            </Link>
          ))}
        </div>
      </section>

      <ConversionPanel />
    </div>
  );
}
