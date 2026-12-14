import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { INTEGRATION_PLUGINS } from '@zb/data/modules';
import type { ProductId } from '@zb/data/products';

const PRODUCT_DISPLAY: Record<ProductId, string> = {
  pos: 'Zill Bill POS',
  connect: 'Zill Bill Connect',
  pay: 'Zill Bill Pay',
  kitchen: 'Zill Bill Kitchen',
  insights: 'Zill Bill Insights',
};

const GROUPS = [
  {
    id: 'fiscal',
    title: 'Fiscal & Tax Reporting',
    description: 'Revenue authority connectors engineered with idempotency safeguards to prevent duplicate tax filings.',
    codes: ['P-01', 'P-02', 'P-03', 'P-09'],
  },
  {
    id: 'payments',
    title: 'Digital Wallets & Payments',
    description: 'Direct merchant wallet connectors reconciled automatically against dedicated clearing ledger accounts.',
    codes: ['P-04', 'P-05', 'P-06'],
  },
  {
    id: 'messaging-delivery',
    title: 'Messaging & Delivery Channels',
    description: 'Own your guest WhatsApp identity and unify external delivery platforms into one order stream.',
    codes: ['P-07', 'P-08'],
  },
];

export default function IntegrationsPage() {
  return (
    <div>
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 zb-hero-backdrop">
        <div className="zb-container">
          <Breadcrumbs currentPath="/integrations" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-xs font-medium text-[#64748B]">Operqon Integrations · Merchant-Owned Credentials</p>
              <h1 className="text-page-display text-[#101820]">
                Connect fiscal authorities, wallets, messaging, and delivery on your own accounts.
              </h1>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">
                Every Zill Bill integration runs through a guided 3-step setup wizard inside Operqon—encrypting your credentials with AES-256-GCM and verifying sandbox connectivity before going live.
              </p>
              <Link
                to="/book-demo?type=demo"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
              >
                <span>Discuss Your Integrations</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
            <div className="lg:col-span-7">
              <ProductVisual assetId="19" priority frame="screen" />
            </div>
          </div>
        </div>
      </section>

      {/* 3-Step Guided Wizard Explanation */}
      <section className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-12">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              { step: 'Step 01', title: 'Enter Your Credentials', body: 'Connect your own merchant IDs, fiscal tokens, or Sendqon keys—stored encrypted at rest via AES-256-GCM.' },
              { step: 'Step 02', title: 'Test Sandbox Connection', body: 'Run an authenticated sandbox test directly inside Operqon to verify credentials, webhooks, and clearing ledger accounts.' },
              { step: 'Step 03', title: 'Activate Per Branch', body: 'Enable live traffic on specific tills or branches with full per-location audit logging.' },
            ].map((s) => (
              <div key={s.step} className="p-6 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 space-y-2">
                <p className="font-mono-tabular text-xs font-semibold text-[#059669]">{s.step}</p>
                <h2 className="text-lg font-bold text-[#101820]">{s.title}</h2>
                <p className="text-sm text-[#475569] leading-relaxed">{s.body}</p>
              </div>
            ))}
          </div>

          {GROUPS.map((group) => {
            const plugins = INTEGRATION_PLUGINS.filter((p) => group.codes.includes(p.code));
            return (
              <div key={group.id} className="space-y-6 pt-6 border-t border-[#101820]/10">
                <div className="max-w-2xl space-y-2">
                  <h2 className="text-subsection-display text-[#101820]">{group.title}</h2>
                  <p className="text-sm sm:text-base text-[#475569]">{group.description}</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {plugins.map((plugin) => (
                    <article
                      key={plugin.code}
                      className="p-6 rounded-2xl bg-[#F7F8F3] border border-[#101820]/10 flex flex-col justify-between gap-5"
                    >
                      <div className="space-y-3">
                        <h3 className="text-lg font-bold text-[#101820]">{plugin.name}</h3>
                        <p className="text-sm text-[#475569] leading-relaxed">{plugin.summary}</p>
                        <ul className="space-y-1.5 pt-2">
                          {plugin.capabilities.map((cap) => (
                            <li key={cap} className="flex items-start gap-2 text-xs text-[#101820]">
                              <Check className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                              <span>{cap}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="pt-3 border-t border-[#101820]/10 flex items-center justify-between text-xs text-[#64748B]">
                        <span>{plugin.billingUnit}</span>
                        <span>{PRODUCT_DISPLAY[plugin.productFamily]}</span>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <ConversionPanel headline="Confirm your branch fiscal and payment integration stack." submitLabel="Talk to Integration Team" />
    </div>
  );
}
