import { BRAND_ASSETS } from './assets';

export type ProductId = 'pos' | 'connect' | 'pay' | 'kitchen' | 'insights';

export interface ProductFaq {
  question: string;
  answer: string;
}

export interface ProductFamily {
  id: ProductId;
  name: string;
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
  relatedIds: ProductId[];
  faqs: ProductFaq[];
}

export const PRODUCT_FAMILIES: ProductFamily[] = [
  {
    id: 'pos',
    name: 'Zill Bill POS',
    slug: '/products/pos',
    lockupSvg: BRAND_ASSETS.lockupPos,
    navSummary: 'Counter till, floor plans, hold/recall, and offline-first order execution.',
    heroEyebrow: 'Counter & Floor Point of Sale',
    heroHeadline: 'A counter till engineered for peak-hour speed and zero billing errors.',
    heroSubheadline: 'Handle dine-in, takeaway, delivery, phone, QR, and aggregator tickets from one unified cashier workspace with server-verified pricing and instant 86 sync.',
    homepageHeadline: 'Fast counter POS that never slows down during rush hour.',
    homepageSummary: 'Built for touchscreens and keyboard power users with quick keys, live modifiers, hold/recall, and automatic dual-tax calculation.',
    homepageHighlights: ['Sub-10-second order entry with quick keys & barcode search', 'Interactive multi-floor table plan with transfer & merge', 'Server-enforced pricing, manager overrides & 86 sync'],
    heroAssetId: 'J02',
    showcaseAssetId: '01',
    megaMenuAssetId: '01',
    relatedIds: ['kitchen', 'pay', 'connect'],
    faqs: [
      { question: 'Does Zill Bill POS work with existing thermal printers?', answer: 'Yes. Standard 58mm and 80mm ESC/POS USB, network, and serial printers are supported via our hardware hub and local edge bridge.' },
      { question: 'Can cashiers hold, edit, and split active table bills?', answer: 'Yes. Orders can be held, recalled, amended with kitchen diff tickets, transferred between tables, merged, or split by item, seat, or equal shares.' },
    ],
  },
  {
    id: 'connect',
    name: 'Zill Bill Connect',
    slug: '/products/connect',
    lockupSvg: BRAND_ASSETS.lockupConnect,
    navSummary: 'Waiter handhelds, guest QR ordering, storefront, and delivery dispatch.',
    heroEyebrow: 'Omnichannel Service & Delivery',
    heroHeadline: 'Connect waiters, guests, riders, and delivery aggregators in real time.',
    heroSubheadline: 'Eliminate paper pads and re-keyed aggregator tablets. Every table order, QR cart, and Foodpanda ticket lands cleanly in one operational flow.',
    homepageHeadline: 'Every dining and delivery channel synced in one queue.',
    homepageSummary: 'Equip waiters with handhelds, give guests PIN-isolated QR menus, and dispatch in-house riders with COD float protection.',
    homepageHighlights: ['Waiter handheld with course firing & kitchen-ready alerts', 'PIN-isolated guest QR menus & direct branded storefront', 'In-house rider dispatch & Foodpanda webhook integration'],
    heroAssetId: 'J03',
    showcaseAssetId: '14',
    megaMenuAssetId: 'J03',
    relatedIds: ['pos', 'kitchen', 'pay'],
    faqs: [
      { question: 'How does guest QR ordering prevent prank orders?', answer: 'Each table QR session is isolated to the active table and branch with optional table PIN verification and rate throttling.' },
      { question: 'Are external aggregator riders separated from in-house rider cash floats?', answer: 'Yes. External aggregator orders bypass in-house rider COD float tracking while still routing cleanly to KDS and payout reconciliation.' },
    ],
  },
  {
    id: 'pay',
    name: 'Zill Bill Pay',
    slug: '/products/pay',
    lockupSvg: BRAND_ASSETS.lockupPay,
    navSummary: 'Mixed tenders, split checks, blind Close-Z, Raast QR, and Khata ledgers.',
    heroEyebrow: 'Checkout, Cash Control & Reconciliation',
    heroHeadline: 'Tight cash control from opening float to blind Close-Z.',
    heroSubheadline: 'Accept cash, card, Raast QR, mobile wallets, and customer Khata on a single check while enforcing manager approvals and immutable double-entry journals.',
    homepageHeadline: 'Zero unrecorded cash drops and exact paisa reconciliation.',
    homepageSummary: 'Denomination-wise blind shift closing, unsettled rider float blocks, and automatic proportional dual-tax posting.',
    homepageHighlights: ['Mixed cash + digital tenders with exact dual-tax split', 'Blind Close-Z denomination count & variance tracking', 'Customer Khata/Udhaar limits & corporate WHT invoicing'],
    heroAssetId: 'J04',
    showcaseAssetId: '06',
    megaMenuAssetId: '06',
    relatedIds: ['pos', 'insights', 'connect'],
    faqs: [
      { question: 'Can a cashier close a shift if a delivery rider has unsettled cash?', answer: 'No. Zill Bill blocks shift Close-Z until all in-house rider COD floats are settled or explicitly reconciled.' },
      { question: 'How are partial refunds and voids protected?', answer: 'Voids and partial line-item refunds require manager authorization, capture a reason code, and post exact tax-reversal journals.' },
    ],
  },
  {
    id: 'kitchen',
    name: 'Zill Bill Kitchen',
    slug: '/products/kitchen',
    lockupSvg: BRAND_ASSETS.lockupKitchen,
    navSummary: 'Station KDS, Expo board, cook timers, recipe SOPs, and allergen alerts.',
    heroEyebrow: 'Production Kitchen Display System',
    heroHeadline: 'A calm, high-visibility kitchen screen built for line cooks and Expo.',
    heroSubheadline: 'Route items to Grill, Karahi, Fry, and Drinks stations with live cook timers, delayed-order alerts, all-day prep totals, and tap-to-view recipe SOPs.',
    homepageHeadline: 'Keep every station in sync from fire to pass.',
    homepageSummary: 'Replace lost paper KOTs with station tabs, Expo bagging boards, hold/fire course controls, and kitchen intercom alerts.',
    homepageHighlights: ['Station routing, Expo pass board & all-day batch totals', 'Color-coded cook timers, priority/rush flags & delayed alerts', 'Built-in recipe cards, plating guides, portions & allergen badges'],
    heroAssetId: 'J05',
    showcaseAssetId: '03',
    megaMenuAssetId: '03',
    relatedIds: ['pos', 'connect', 'insights'],
    faqs: [
      { question: 'Can line cooks bump tickets hands-free?', answer: 'Yes. Zill Bill Kitchen supports USB/Bluetooth HID foot pedals, keyboard shortcuts with focus guards, and large gloved-hand touch targets.' },
      { question: 'Do waiters get notified when Expo bumps an order?', answer: 'Yes. Real-time events immediately update waiter handhelds and the floor plan when tickets move to Ready and Served.' },
    ],
  },
  {
    id: 'insights',
    name: 'Zill Bill Insights',
    slug: '/products/insights',
    lockupSvg: BRAND_ASSETS.lockupInsights,
    navSummary: 'Recipe costing, inventory variance, double-entry ERP, and Owner Pulse.',
    heroEyebrow: 'Restaurant ERP, Costing & Owner Pulse',
    heroHeadline: 'Know your real food cost, cash variance, and branch profit every day.',
    heroSubheadline: 'Every POS sale automatically deducts ingredient recipes, posts balanced general-ledger journals, and updates multi-branch P&L in real time.',
    homepageHeadline: 'Real-time financial truth across every branch.',
    homepageSummary: 'Track mandi rate spikes, theoretical vs. actual stock variance, BCG menu profitability, and audited risk alerts.',
    homepageHighlights: ['Ingredient-level recipe costing with yield, trim & wastage', 'Automated double-entry Trial Balance & branch P&L', 'Owner Pulse KPIs, risk alerts & CSV/PDF exports'],
    heroAssetId: 'J06',
    showcaseAssetId: '12',
    megaMenuAssetId: '12',
    relatedIds: ['pay', 'pos', 'kitchen'],
    faqs: [
      { question: 'Are accounting journals balanced automatically?', answer: 'Yes. Every paid order, refund, cash event, purchase, and aggregator payout posts a balanced double-entry journal verified against the Trial Balance.' },
      { question: 'Can owners compare multiple branches side by side?', answer: 'Yes. Consolidated P&L and branch KPI views let multi-outlet owners monitor revenue, COGS, labor, and variance across locations.' },
    ],
  },
];

export const PRODUCT_MAP: Record<ProductId, ProductFamily> = {
  pos: PRODUCT_FAMILIES[0],
  connect: PRODUCT_FAMILIES[1],
  pay: PRODUCT_FAMILIES[2],
  kitchen: PRODUCT_FAMILIES[3],
  insights: PRODUCT_FAMILIES[4],
};
