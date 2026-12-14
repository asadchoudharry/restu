import type { ProductId } from './products';

export interface SolutionChallenge {
  title: string;
  detail: string;
}

export interface SolutionWorkflowStep {
  step: string;
  surface: string;
  title: string;
  detail: string;
}

export interface IndustrySolution {
  slug: string;
  name: string;
  shortName: string;
  tagline: string;
  heroHeadline: string;
  heroSummary: string;
  heroAssetId: string;
  secondaryAssetId: string;
  challenges: SolutionChallenge[];
  workflowSteps: SolutionWorkflowStep[];
  modularGuidance: string;
  recommendedProducts: ProductId[];
  recommendedModules: string[];
  faqs: { question: string; answer: string }[];
}

export interface RoleProfile {
  id: string;
  role: string;
  surface: string;
  headline: string;
  summary: string;
  keyJobs: string[];
  targetPath: string;
}

export const INDUSTRY_SOLUTIONS: IndustrySolution[] = [
  {
    slug: 'full-service-dining',
    name: 'Full-Service Dining',
    shortName: 'Full-Service',
    tagline: 'Floor plans, waiter handhelds, course firing, and effortless group split bills.',
    heroHeadline: 'Orchestrate busy dining rooms from hostess stand to final check.',
    heroSummary: 'Give hosts live floor visibility, arm waiters with handheld ordering and course fire, and let cashiers split checks by item, seat, or equal shares in seconds.',
    heroAssetId: '04',
    secondaryAssetId: 'J09',
    challenges: [
      { title: 'Slow table turns', detail: 'Waiters lose minutes walking back and forth to a shared counter terminal during peak dinner service.' },
      { title: 'Missed course timing', detail: 'Starters and mains land together when kitchens lack structured Hold and Fire course controls.' },
      { title: 'Group bill split friction', detail: 'Large family and corporate tables stall checkout when split-by-item and mixed tenders are manual.' },
    ],
    workflowSteps: [
      { step: '01', surface: 'Floor Plan', title: 'Seat & Assign', detail: 'Host seats party from waitlist, sets guest count, and assigns the section waiter.' },
      { step: '02', surface: 'Waiter Handheld', title: 'Table-Side Order & Course Fire', detail: 'Waiter enters modifiers on handheld, fires starters immediately, and holds mains.' },
      { step: '03', surface: 'KDS & POS Till', title: 'Expo Ready & Split Settle', detail: 'KDS Expo alerts waiter when ready; cashier splits bill by seat or item with dual tax.' },
    ],
    modularGuidance: 'Start with POS, Floor & Waiter, and Production KDS, then add Inventory Recipe Costing once daily service is steady.',
    recommendedProducts: ['pos', 'connect', 'kitchen', 'pay'],
    recommendedModules: ['M-01', 'M-02', 'M-03', 'M-04', 'M-08'],
    faqs: [
      { question: 'Can tables be transferred or merged mid-meal?', answer: 'Yes. Active dine-in tickets can be moved to another table or merged cleanly without losing kitchen history.' },
    ],
  },
  {
    slug: 'qsr-fast-casual',
    name: 'QSR & Fast Casual',
    shortName: 'QSR',
    tagline: 'High-speed counter till, combos, self-service kiosks, and rapid KDS bump.',
    heroHeadline: 'Keep lines moving with sub-10-second counter checkout.',
    heroSummary: 'Combine quick keys, barcode scanning, meal deals, and instant KDS routing so every counter and kiosk ticket clears accurately under peak load.',
    heroAssetId: '01',
    secondaryAssetId: '03',
    challenges: [
      { title: 'Counter queue bottlenecks', detail: 'Multi-screen modifier prompts slow down cashiers during lunch and weekend rushes.' },
      { title: 'Shift handover variance', detail: 'High-velocity cash counters leak revenue without blind denomination Close-Z controls.' },
      { title: 'Kitchen prep blind spots', detail: 'Line cooks fall behind without live all-day prep totals and batch cook counts.' },
    ],
    workflowSteps: [
      { step: '01', surface: 'POS Till', title: 'Rapid Order Entry', detail: 'Cashier taps quick keys or scans barcodes with automatic combo pricing.' },
      { step: '02', surface: 'Kitchen KDS', title: 'Station Batch Prep', detail: 'KDS aggregates all-day fry and grill counts so cooks batch ahead of rush.' },
      { step: '03', surface: 'Cash Control', title: 'Blind Close-Z', detail: 'Shift closes with denomination-wise blind count and automatic variance check.' },
    ],
    modularGuidance: 'Start with POS Till, Cash Control, and KDS, then activate Self-Service Kiosk and Loyalty.',
    recommendedProducts: ['pos', 'kitchen', 'pay'],
    recommendedModules: ['M-01', 'M-02', 'M-03', 'M-09'],
    faqs: [
      { question: 'Does Zill Bill support keyboard shortcuts for counter cashiers?', answer: 'Yes. Cashiers can search, hold, recall, and trigger cash/card tenders via dedicated keyboard shortcuts with input focus guards.' },
    ],
  },
  {
    slug: 'cafes-bakeries',
    name: 'Cafes & Bakeries',
    shortName: 'Cafes',
    tagline: 'Modifier-rich counter POS, batch costing, loyalty, and quick shift closes.',
    heroHeadline: 'Precision margins on every cup, pastry, and custom modifier.',
    heroSummary: 'Handle milk swaps, syrups, and bakery combos effortlessly while tracking ingredient yields and repeat guest loyalty.',
    heroAssetId: 'J02',
    secondaryAssetId: '07',
    challenges: [
      { title: 'Unpriced add-ons', detail: 'Custom syrups and milk swaps erode beverage margins when not enforced at the till.' },
      { title: 'Untracked daily wastage', detail: 'End-of-day pastry waste distorts food cost unless logged against real recipes.' },
      { title: 'Manual shift reconciliation', detail: 'Frequent shift handovers require fast, auditable X-reports and blind cash counts.' },
    ],
    workflowSteps: [
      { step: '01', surface: 'POS Till', title: 'Custom Modifiers', detail: 'Enforce server-priced add-ons and instant 86 sold-out alerts for fresh bakes.' },
      { step: '02', surface: 'Inventory ERP', title: 'Recipe & Waste Tracking', detail: 'Deduct milk, beans, and packaging automatically and log end-of-day waste.' },
      { step: '03', surface: 'CRM & Loyalty', title: 'Repeat Guest Loyalty', detail: 'Reward regulars with phone-locked coupons and digital receipts.' },
    ],
    modularGuidance: 'Start with POS, Cash Control, and Inventory Recipe Costing, then add CRM & Loyalty.',
    recommendedProducts: ['pos', 'pay', 'insights'],
    recommendedModules: ['M-01', 'M-02', 'M-05', 'M-10'],
    faqs: [
      { question: 'Can we price items differently for dine-in vs. delivery?', answer: 'Yes. Multiple pricing levels let you apply channel-specific or happy-hour pricing automatically.' },
    ],
  },
  {
    slug: 'cloud-kitchens',
    name: 'Cloud Kitchens & Virtual Brands',
    shortName: 'Cloud Kitchens',
    tagline: 'Multi-brand switching, aggregator webhooks, and payout discrepancy audits.',
    heroHeadline: 'Run multiple virtual brands from one kitchen without tablet chaos.',
    heroSummary: 'Inject Foodpanda and direct storefront orders into one KDS with brand badges, bag checklists, and automated commission reconciliation.',
    heroAssetId: '14',
    secondaryAssetId: '10',
    challenges: [
      { title: 'Aggregator tablet chaos', detail: 'Staff re-keying orders from multiple tablets causes missed items and delayed dispatches.' },
      { title: 'Hidden payout deductions', detail: 'Unchecked commissions, promos, and WHT silently drain net bank payouts.' },
      { title: 'Cross-brand 86 drift', detail: 'Running out of one core ingredient requires instant 86 sync across every virtual brand.' },
    ],
    workflowSteps: [
      { step: '01', surface: 'Aggregator Hub', title: 'Unified Brand Intake', detail: 'Orders arrive tagged by virtual brand and channel directly on KDS.' },
      { step: '02', surface: 'Kitchen Expo', title: 'Bagging & Pickup Handoff', detail: 'Expo verifies items and pickup codes while bypassing in-house rider floats.' },
      { step: '03', surface: 'Accounting ERP', title: 'Payout Audit', detail: 'Upload aggregator CSV statements to flag discrepancies and post balanced journals.' },
    ],
    modularGuidance: 'Combine POS, KDS, Aggregator Hub, and Accounting ERP for full margin visibility.',
    recommendedProducts: ['connect', 'kitchen', 'insights'],
    recommendedModules: ['M-01', 'M-03', 'M-07', 'M-08', 'M-12'],
    faqs: [
      { question: 'Can one branch operate multiple virtual brand menus?', answer: 'Yes. Virtual brand switching stamps every ticket, receipt, and revenue report with its brand identity.' },
    ],
  },
  {
    slug: 'multi-branch-chains',
    name: 'Multi-Branch Chains',
    shortName: 'Chains',
    tagline: 'Consolidated P&L, central commissary transfers, and strict branch governance.',
    heroHeadline: 'Scale from 2 to 50 branches with real-time financial governance.',
    heroSummary: 'Standardize menus, recipes, and staff permissions centrally while monitoring every branch P&L, cash variance, and commissary transfer live.',
    heroAssetId: '15',
    secondaryAssetId: '12',
    challenges: [
      { title: 'Spreadsheet P&L lag', detail: 'Owners wait weeks to consolidate revenue, COGS, and cash variances across outlets.' },
      { title: 'Unverified branch overrides', detail: 'Voids, discounts, and Khata limits need strict dual-actor audit trails.' },
      { title: 'Slow outlet onboarding', detail: 'Opening a new branch should take hours with zero demo-data contamination.' },
    ],
    workflowSteps: [
      { step: '01', surface: 'Onboarding', title: 'Zero-Demo Branch Provisioning', detail: 'Launch new outlets cleanly with CSV menus, floor layouts, and hashed staff PINs.' },
      { step: '02', surface: 'Commissary ERP', title: 'Commissary & Transfers', detail: 'Transfer central kitchen stock with balanced inter-branch accounting.' },
      { step: '03', surface: 'Owner Pulse', title: 'Consolidated Command', detail: 'Compare branch margins, voids, and royalty accruals from Owner Pulse.' },
    ],
    modularGuidance: 'Deploy the full Enterprise suite with role-scoped branch isolation and consolidated accounting.',
    recommendedProducts: ['insights', 'pos', 'kitchen', 'pay'],
    recommendedModules: ['M-01', 'M-02', 'M-05', 'M-08', 'M-11', 'M-12'],
    faqs: [
      { question: 'Are branch staff isolated to their assigned branch?', answer: 'Yes. Row-level security and scoped device sessions prevent cross-tenant and cross-branch data access.' },
    ],
  },
];

export const SOLUTION_MAP: Record<string, IndustrySolution> = Object.fromEntries(
  INDUSTRY_SOLUTIONS.map((s) => [s.slug, s])
);

export const ROLE_PROFILES: RoleProfile[] = [
  { id: 'cashier', role: 'Cashier', surface: 'POS Till & Cash Drawer', headline: 'Fast checkout with built-in guardrails.', summary: 'Ring up dine-in, takeaway, and delivery tickets quickly with keyboard shortcuts, split bills, and blind shift closing.', keyJobs: ['Sub-10-second order entry & hold/recall', 'Split checks by item, seat, or equal shares', 'Opening float, cash events & blind Close-Z'], targetPath: '/products/pos' },
  { id: 'waiter', role: 'Waiter & Host', surface: 'Floor Plan & Waiter Handheld', headline: 'Serve more tables with fewer counter trips.', summary: 'Manage floor occupancy, waitlist, table-side ordering, course holds, and instant kitchen-ready alerts.', keyJobs: ['Seat guests & track table occupancy', 'Fire courses & send modifiers to KDS', 'Request bills & transfer or merge tables'], targetPath: '/products/connect' },
  { id: 'chef', role: 'Chef & Expo', surface: 'Production Kitchen Display (KDS)', headline: 'Clear tickets, accurate timers, zero lost KOTs.', summary: 'Track station queues, all-day prep totals, rush tickets, recipe SOPs, allergens, and Expo handoff.', keyJobs: ['Monitor cook timers & delayed alerts', 'Bump, recall, hold & fire courses', 'View plating guides, portions & allergens'], targetPath: '/products/kitchen' },
  { id: 'owner', role: 'Owner & Finance', surface: 'Owner Pulse & Accounting ERP', headline: 'Live P&L, cash control, and risk visibility.', summary: 'Review real-time revenue mix, recipe margins, balanced Trial Balance, and audited manager overrides.', keyJobs: ['Track branch sales, COGS & variance live', 'Audit voids, refunds & rider cash floats', 'Reconcile aggregator payouts & fiscal tax'], targetPath: '/products/insights' },
];
