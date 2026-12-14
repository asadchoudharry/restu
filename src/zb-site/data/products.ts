import { BRAND_ASSETS } from './assets';

export type ProductId = 'pos' | 'connect' | 'pay' | 'kitchen' | 'insights';

export interface ProductFamily {
  id: ProductId;
  name: string;
  shortName: string;
  slug: string;
  lockupSvg: string;
  navSummary: string;
  heroEyebrow: string;
  heroHeadline: string;
  heroSubheadline: string;
  homepageHeadline: string;
  homepageSummary: string;
  homepageHighlights: string[];
  heroAssetId: string;
  showcaseAssetId: string;
  megaMenuAssetId: string;
  prdLayerNote: string;
  relatedIds: ProductId[];
  faqs: { question: string; answer: string }[];
}

export const PRODUCT_FAMILIES: ProductFamily[] = [
  {
    id: 'pos',
    name: 'Zill Bill POS',
    shortName: 'POS',
    slug: '/products/pos',
    lockupSvg: BRAND_ASSETS.lockups.pos,
    navSummary: 'Point of sale and restaurant operations',
    heroEyebrow: 'Zill Bill POS · Counter Operations',
    heroHeadline: 'Built for the busiest hours at your counter.',
    heroSubheadline:
      'High-contrast daylight touch ordering, instant 86 availability controls, sequential shift accountability, blind Close-Z counts, and local LAN continuity when internet connectivity drops.',
    homepageHeadline: 'Built for the busiest hours.',
    homepageSummary:
      'Cashiers ring up dine-in, takeaway, and delivery orders in seconds with required modifiers, hold/recall queues, barcode search, and strict shift cash control.',
    homepageHighlights: [
      'Touch-first daylight order entry with category tabs, barcode search, and required/optional modifiers',
      'Sequential Shift #N opening float, mid-shift X-reports, and anti-fraud blind Close-Z denomination counts',
      'Customer directory with enforced individual udhaar credit limits and standalone due collection',
      'Local Edge Bridge offline queue keeps counter billing running smoothly during internet interruptions',
    ],
    heroAssetId: 'J02',
    showcaseAssetId: 'J02',
    megaMenuAssetId: 'J02',
    prdLayerNote: 'Included in Zill Bill Core',
    relatedIds: ['kitchen', 'pay', 'connect'],
    faqs: [
      {
        question: 'Does Zill Bill POS work if our restaurant internet goes down?',
        answer:
          'Yes. The Local Edge Bridge offline queue allows your counter terminal to keep taking orders, printing local thermal tickets, and settling cash during internet outages. Outbox events synchronize cleanly in sequence as soon as connectivity returns.',
      },
      {
        question: 'How does blind Close-Z prevent cash drawer discrepancies?',
        answer:
          'At shift end, cashiers count physical notes and coins by denomination without seeing expected system cash totals. Only after submission does Zill Bill reveal the variance, require a manager reason code for discrepancies, and lock an immutable Z-report snapshot linked to a balanced double-entry journal.',
      },
      {
        question: 'Can we manage customer udhaar without spreadsheets?',
        answer:
          'Yes. Zill Bill includes a customer directory with configurable individual credit limits. When settling to udhaar, the system enforces existing due plus new due against the limit and logs standalone due collections directly to the ledger.',
      },
      {
        question: 'What POS hardware do we need to run Zill Bill POS?',
        answer:
          'Zill Bill POS runs on commercial touchscreens, Windows/Linux counter terminals, and modern tablets paired with standard 58mm or 80mm thermal receipt printers and cash drawers. See our Hardware Compatibility guide for recommended specifications.',
      },
    ],
  },
  {
    id: 'connect',
    name: 'Zill Bill Connect',
    shortName: 'Connect',
    slug: '/products/connect',
    lockupSvg: BRAND_ASSETS.lockups.connect,
    navSummary: 'Connected ordering and staff experiences',
    heroEyebrow: 'Zill Bill Connect · Floor, Guest & Delivery',
    heroHeadline: 'Keep the floor, counter, and customer connected.',
    heroSubheadline:
      'Synchronize interactive dine-in floor plans, waiter smartphones, table QR carts, branded direct storefronts, and in-house delivery riders into one live order stream.',
    homepageHeadline: 'Keep the floor, counter and customer connected.',
    homepageSummary:
      'Waiters fire courses from the table, guests scan into shared table carts, and riders receive route pins and COD collection targets—all synced back to the counter and kitchen.',
    homepageHighlights: [
      'Interactive drag-and-drop floor plan with live Free, Occupied, Food Ready, and Billed states',
      'Dedicated Waiter mobile app for table ordering, course Hold/Fire, Send & Stay, and ready alerts',
      'Guest QR table access via 4-digit table PIN or one-tap waiter session approval with shared table cart',
      'In-house rider dispatch with WhatsApp location pins, COD float tracking, and pre-Close-Z settlement',
    ],
    heroAssetId: 'J03',
    showcaseAssetId: 'J03',
    megaMenuAssetId: 'J03',
    prdLayerNote: 'Floor, QR Ordering, Storefront & Dispatch',
    relatedIds: ['pos', 'kitchen', 'pay'],
    faqs: [
      {
        question: 'How does Zill Bill stop unauthorized QR orders from outside the restaurant?',
        answer:
          'Table QR sessions unlock through either a rotating 4-digit rate-limited table PIN or a one-tap Waiter Session Approval right from the floor app before guests can submit items to the kitchen.',
      },
      {
        question: 'Does moving a table update the kitchen automatically?',
        answer:
          'Yes. In-place table transfers on the floor plan immediately update active KDS ticket headers so runners deliver dishes to the correct table without verbal confusion.',
      },
      {
        question: 'Can we manage both in-house riders and delivery platforms together?',
        answer:
          'Yes. Zill Bill Connect unifies dine-in, takeaway, QR table orders, direct webstore orders, in-house rider dispatch, and connected delivery platforms in a single live queue.',
      },
    ],
  },
  {
    id: 'pay',
    name: 'Zill Bill Pay',
    shortName: 'Pay',
    slug: '/products/pay',
    lockupSvg: BRAND_ASSETS.lockups.pay,
    navSummary: 'Payments, billing and checkout',
    heroEyebrow: 'Zill Bill Pay · Settlement, Splitting & Ledger',
    heroHeadline: 'Make every payment accountable.',
    heroSubheadline:
      'Settle cash, recorded external card terminals, gift cards, and split checks with integer minor-unit precision, balanced double-entry journals, and bring-your-own-credentials digital wallet plugins.',
    homepageHeadline: 'Make every payment accountable.',
    homepageSummary:
      'Every rupee is calculated on the server in integer minor units, split accurately by item, seat, or equal shares, and mapped to clearing accounts for zero-guesswork reconciliation.',
    homepageHighlights: [
      'Multi-tender checkout supporting cash with change math, external card recording, and gift card redemption',
      'Flexible check splitting by item, by seat, and equal N-way shares with exact remainder handling',
      'Direct merchant payment connectors for JazzCash Merchant, Easypaisa, and Raast / PayFast QR',
      'Dual-tax fiscal calculation (16% cash / 8% digital proportional split) with PRA e-IMS and regional fiscal plugins',
    ],
    heroAssetId: 'J04',
    showcaseAssetId: 'J04',
    megaMenuAssetId: 'J04',
    prdLayerNote: 'Multi-Tender Settlement & Fiscal Plugins',
    relatedIds: ['pos', 'insights', 'connect'],
    faqs: [
      {
        question: 'Does Zill Bill process card payments directly or record external card terminals?',
        answer:
          'Zill Bill records external bank POS card terminal transactions cleanly against dedicated card-clearing ledger accounts. Direct digital wallet settlement (JazzCash Merchant, Easypaisa, and Raast/PayFast) runs via direct merchant integrations using your own credentials.',
      },
      {
        question: 'How does dual-rate tax work on mixed cash and digital payments?',
        answer:
          'With the PRA e-IMS fiscal plugin active, Zill Bill automatically calculates proportional tax across mixed tenders—such as 16% on the cash portion and 8% on the digital portion—using server-computed minor-unit precision.',
      },
      {
        question: 'How are corporate monthly accounts (khata) handled?',
        answer:
          'Standard customer udhaar with enforced credit limits is built into Zill Bill Core. Corporate Khata extends this with authorized employee sub-accounts, department spend caps, consolidated monthly statements, and WHT tracking.',
      },
    ],
  },
  {
    id: 'kitchen',
    name: 'Zill Bill Kitchen',
    shortName: 'Kitchen',
    slug: '/products/kitchen',
    lockupSvg: BRAND_ASSETS.lockups.kitchen,
    navSummary: 'Kitchen display and fulfillment',
    heroEyebrow: 'Zill Bill Kitchen · High-Contrast Dark KDS',
    heroHeadline: 'Keep every station in sync.',
    heroSubheadline:
      'Engineered in high-contrast dark slate (#0B1120) for hot, bright kitchens—routing items to Grill, Tandoor, Fryer, Drinks, and Expo with smart prep-time firing and All-Day production visibility.',
    homepageHeadline: 'Keep every station in sync.',
    homepageSummary:
      'Replace crumpled paper slips with prep-synced digital tickets, amber and red SLA timers, All-Day production counters, and clear Urdu/English modifier instructions.',
    homepageHighlights: [
      'Multi-station routing across Grill, Tandoor, Fryer, Drinks, and Expo with thermal printer fallback',
      'Smart Prep-Time Sync delays fast sides so every dish on an order plates hot together',
      'All-Day production summary bar, 5-second bump undo, and zero price clutter on kitchen cards',
      'Bilingual Urdu/Roman Urdu modifier badges, change highlights, and expo bagging checklists',
    ],
    heroAssetId: 'J05',
    showcaseAssetId: 'J05',
    megaMenuAssetId: 'J05',
    prdLayerNote: 'Multi-Station KDS & Prep Sync',
    relatedIds: ['pos', 'connect', 'insights'],
    faqs: [
      {
        question: 'Why is Zill Bill Kitchen rendered in a dark interface instead of light mode?',
        answer:
          'Commercial kitchens have harsh overhead hoods, steam, and long shifts. Zill Bill Kitchen uses a dedicated high-contrast dark slate environment (#0B1120) with large typography and color-coded SLA timers to reduce eye strain and improve readability from across the line.',
      },
      {
        question: 'How does Prep-Time Sync prevent fries from getting cold before grilled items finish?',
        answer:
          'Each menu item carries a prep duration. Zill Bill automatically holds shorter-prep items by max prep minus item prep so the fryer or cold station fires at the exact moment needed for the entire table to plate together.',
      },
      {
        question: 'Can we still use kitchen thermal printers on specific stations?',
        answer:
          'Yes. Zill Bill Kitchen supports hybrid kitchens with full digital KDS monitors on primary stations alongside thermal kitchen printer fallback where screens are not practical.',
      },
    ],
  },
  {
    id: 'insights',
    name: 'Zill Bill Insights',
    shortName: 'Insights',
    slug: '/products/insights',
    lockupSvg: BRAND_ASSETS.lockups.insights,
    navSummary: 'Analytics and business management',
    heroEyebrow: 'Zill Bill Insights · ERP, Inventory & Owner Pulse',
    heroHeadline: 'See your whole restaurant, at a glance.',
    heroSubheadline:
      'Unify balanced double-entry accounting, ingredient-level recipe depletion, Mandi cash purchases, staff rosters, multi-branch rollups, and mobile anti-fraud telemetry in one clear view.',
    homepageHeadline: 'See your whole restaurant, at a glance.',
    homepageSummary:
      'Know what sold, what it cost in ingredients, where variances appeared, and how every branch is performing—from your desk or via Owner Pulse on your phone.',
    homepageHighlights: [
      'Automated balanced double-entry Close-Z journals (SUM debit = SUM credit) and daily sales reports',
      'Ingredient-level recipe depletion, physical stock counts, wastage logs, and Mandi petty-cash purchasing',
      'Owner Live Pulse mobile alerts for high-value voids, repeated no-sale drawer opens, and long-open bills',
      'Staff shift rosters, attendance verification, peshgi salary advances, and multi-branch executive rollups',
    ],
    heroAssetId: 'J06',
    showcaseAssetId: 'J06',
    megaMenuAssetId: 'J06',
    prdLayerNote: 'Finance ERP, Recipe Inventory & Owner Pulse',
    relatedIds: ['pay', 'pos', 'kitchen'],
    faqs: [
      {
        question: 'Does Zill Bill include real double-entry accounting or just basic sales totals?',
        answer:
          'Zill Bill includes a chart of accounts and automated balanced Close-Z journal posting where every debit equals every credit before commit. Every module emits structured domain events straight to the core accounting ledger.',
      },
      {
        question: 'How does Zill Bill handle cash market (Mandi) ingredient purchases without formal vendor invoices?',
        answer:
          'The Quick Mandi / Petty-Cash Purchase workflow is built specifically for daily fresh produce and meat runs—updating ingredient stock, moving-average unit cost, and till pay-out records in a single audited step.',
      },
      {
        question: 'Can multi-branch owners monitor all locations from one account?',
        answer:
          'Yes. Zill Bill is architected with strict multi-tenant isolation and branch-level visibility so owners can compare daily sales, tender clearing, stock alerts, and shift closures across branches from one workspace.',
      },
    ],
  },
];

export const PRODUCT_MAP: Record<ProductId, ProductFamily> = Object.fromEntries(
  PRODUCT_FAMILIES.map((p) => [p.id, p])
) as Record<ProductId, ProductFamily>;
