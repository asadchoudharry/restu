import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { Breadcrumbs } from '@zb/components/Breadcrumbs';
import { ProductVisual } from '@zb/components/ProductVisual';
import { FAQAccordion } from '@zb/components/FAQAccordion';
import { ConversionPanel } from '@zb/components/ConversionPanel';
import { PRODUCT_MAP } from '@zb/data/products';

const WAITER_SCREENS = [
  { id: '05a', label: '01 · Live Tables', summary: 'Color-coded floor grid showing Available, Occupied, Food Ready, and Billed tables.' },
  { id: '05b', label: '02 · Order Entry', summary: 'One-handed table menu entry syncing live totals straight to Table 08.' },
  { id: '05c', label: '03 · Modifiers & Courses', summary: 'Spice levels, Roman Urdu kitchen notes, and Course Hold / Fire Now pacing.' },
  { id: '05d', label: '04 · Ready Alerts', summary: 'Instant kitchen pickup notifications with service timeline and acknowledgment.' },
];

const QR_SCREENS = [
  { id: '09a', label: 'Table PIN / Approval', caption: 'Unlock via 4-digit table PIN or one-tap waiter approval' },
  { id: '09b', label: 'Guest QR Menu', caption: 'Clean mobile menu synced to branch availability' },
  { id: '09c', label: 'Shared Table Cart', caption: 'Multiple diners add items to one live table cart' },
  { id: '09d', label: 'Pay at Table', caption: 'Self-checkout via connected digital wallets and QR' },
];

export default function ConnectProductPage() {
  const product = PRODUCT_MAP.connect;
  const [waiterIdx, setWaiterIdx] = useState(0);

  return (
    <div>
      {/* 1. Mobile-First Hero */}
      <section className="pt-10 pb-14 lg:pt-14 lg:pb-20 bg-[#F7F8F3]">
        <div className="zb-container">
          <Breadcrumbs currentPath="/products/connect" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <img src={product.lockupSvg} alt={product.name} height={28} className="h-7 w-auto" />
              <h1 className="text-page-display text-[#101820]">{product.heroHeadline}</h1>
              <p className="text-base sm:text-lg text-[#475569] leading-relaxed">{product.heroSubheadline}</p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  to="/book-demo?product=Connect"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Book a Connect Demo</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </Link>
                <a
                  href="#connect-waiter"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
                >
                  <span>Explore Waiter Flow</span>
                </a>
              </div>
            </div>
            <div className="lg:col-span-7">
              <ProductVisual assetId="J03" priority frame="none" />
            </div>
          </div>

          <nav aria-label="Zill Bill Connect sections" className="mt-10 pt-5 border-t border-[#101820]/10 flex flex-wrap gap-x-6 gap-y-2 text-xs font-medium text-[#64748B]">
            <a href="#connect-floor" className="hover:text-[#101820]">Floor & Reservations</a>
            <a href="#connect-waiter" className="hover:text-[#101820]">Waiter App</a>
            <a href="#connect-qr" className="hover:text-[#101820]">Guest QR Ordering</a>
            <a href="#connect-delivery" className="hover:text-[#101820]">Delivery & Riders</a>
            <a href="#connect-omnichannel" className="hover:text-[#101820]">Omnichannel & Storefront</a>
            <a href="#connect-faq" className="hover:text-[#101820]">FAQ</a>
          </nav>
        </div>
      </section>

      {/* 2 & 4. Floor Plan, Tables & Reservations */}
      <section id="connect-floor" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-5">
            <p className="text-xs font-medium text-[#64748B]">Dine-In Floor & Reservations</p>
            <h2 className="text-section-display text-[#101820]">Live visibility across every table, zone, and reservation.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Design your dining room with drag-and-drop tables, track elapsed seating duration, spot Food Ready indicators immediately, and execute in-place table transfers that update KDS ticket headers automatically.
            </p>
            <ul className="space-y-2.5 text-sm text-[#101820]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Live Free, Occupied, Food Ready, and Billed table states.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Reservation overlap detection protects peak dinner seating plans.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Hostess waitlist queue and lobby display with automated WhatsApp Table Ready alerts.</span>
              </li>
            </ul>
          </div>
          <div className="lg:col-span-7">
            <ProductVisual assetId="04" frame="screen" />
          </div>
        </div>
      </section>

      {/* 3. Waiter Application (4-Screen Composition + Interactive Deep Dive) */}
      <section id="connect-waiter" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Dedicated Waiter Mobile App</p>
            <h2 className="text-section-display text-[#101820]">Four focused screens from table greeting to food delivery.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Waiters stop walking back and forth to a crowded counter till. Orders, course holds, Roman Urdu modifiers, and Send & Stay controls run cleanly on staff smartphones.
            </p>
          </div>

          <ProductVisual assetId="J09" frame="editorial" />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center bg-white rounded-2xl border border-[#101820]/10 p-6 sm:p-8">
            <div className="lg:col-span-6 space-y-3">
              {WAITER_SCREENS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setWaiterIdx(idx)}
                  className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                    idx === waiterIdx
                      ? 'bg-[#101820] text-white border-[#101820]'
                      : 'bg-[#F7F8F3] text-[#101820] border-[#101820]/8 hover:border-[#101820]/25'
                  }`}
                >
                  <div className={`text-sm font-semibold ${idx === waiterIdx ? 'text-[#C8F546]' : 'text-[#101820]'}`}>
                    {item.label}
                  </div>
                  <p className={`text-xs mt-1 leading-relaxed ${idx === waiterIdx ? 'text-slate-300' : 'text-[#475569]'}`}>
                    {item.summary}
                  </p>
                </button>
              ))}
            </div>
            <div className="lg:col-span-6">
              <ProductVisual assetId={WAITER_SCREENS[waiterIdx].id} frame="mobile" />
            </div>
          </div>
        </div>
      </section>

      {/* 5. QR Guest Ordering */}
      <section id="connect-qr" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container space-y-10">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-[#64748B]">QR Table Ordering & Self-Checkout</p>
            <h2 className="text-section-display text-[#101820]">Frictionless table QR ordering without fake remote orders.</h2>
            <p className="text-base text-[#475569] leading-relaxed">
              Diners scan the table QR code, unlock the session with a rate-limited 4-digit table PIN or one-tap waiter approval, and build a shared table cart together. Guests can also pay directly at the table through connected digital wallets and QR payments.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {QR_SCREENS.map((item) => (
              <div key={item.id} className="space-y-3">
                <ProductVisual assetId={item.id} frame="mobile" showCaption={false} />
                <div className="text-center px-2">
                  <h3 className="text-sm font-bold text-[#101820]">{item.label}</h3>
                  <p className="text-xs text-[#64748B] mt-1">{item.caption}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6, 7 & 8. Delivery Dispatch, Direct Storefront & Omnichannel Flow (Clearly Labeled Roadmap) */}
      <section id="connect-delivery" className="zb-section bg-[#F7F8F3] border-t border-[#101820]/8">
        <div className="zb-container space-y-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <p className="text-xs font-medium text-[#64748B]">In-House Delivery & Rider Dispatch</p>
              <h2 className="text-section-display text-[#101820]">Account for every rider, route pin, and COD rupee.</h2>
              <p className="text-base text-[#475569] leading-relaxed">
                Designed for restaurants operating their own delivery fleets—combining Caller-ID repeat customer lookup, zone fees, WhatsApp location pins, and mandatory rider cash settlement before shift Close-Z.
              </p>
              <div className="grid grid-cols-2 gap-4 pt-2">
                <ProductVisual assetId="10a" frame="mobile" />
                <ProductVisual assetId="10b" frame="mobile" />
              </div>
            </div>
            <div className="lg:col-span-7">
              <ProductVisual assetId="10" frame="screen" />
            </div>
          </div>

          <div id="connect-omnichannel" className="pt-10 border-t border-[#101820]/10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1">
              <ProductVisual assetId="14" frame="screen" />
            </div>
            <div className="lg:col-span-5 order-1 lg:order-2 space-y-5">
              <p className="text-xs font-medium text-[#64748B]">Omnichannel Orders & Direct Storefront</p>
              <h2 className="text-section-display text-[#101820]">One queue for dine-in, direct webstore, and aggregators.</h2>
              <p className="text-base text-[#475569] leading-relaxed">
                Stop managing four separate tablets on the counter. Unify order intake across Foodpanda and delivery channels, propagate sold-out toggles globally, and convert repeat guests onto your own zero-commission direct storefront powered by Sendqon WhatsApp.
              </p>
              <Link to="/integrations" className="inline-flex items-center gap-2 text-sm font-semibold text-[#101820] hover:underline">
                <span>See connected delivery & messaging integrations</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ & CTA */}
      <section id="connect-faq" className="zb-section bg-white border-t border-[#101820]/8">
        <div className="zb-container grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-xs font-medium text-[#64748B]">Zill Bill Connect FAQ</p>
            <h2 className="text-section-display text-[#101820]">Floor, QR & delivery questions.</h2>
          </div>
          <div className="lg:col-span-8">
            <FAQAccordion items={product.faqs} />
          </div>
        </div>
      </section>

      <ConversionPanel
        headline="See Zill Bill Connect synchronize your floor and orders."
        defaultPlan="Growth (Dine-In / Connect)"
        defaultModules={['Dine-In Floor, Tables & Reservations', 'QR Table Ordering & Self-Checkout']}
        submitLabel="Book a Connect Demo"
      />
    </div>
  );
}
