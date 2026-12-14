export interface SiteRouteMeta {
  path: string;
  title: string;
  description: string;
  breadcrumbLabel: string;
  parentPath?: string;
  indexable: boolean;
}

export const SITE_META = {
  brandName: 'Zill Bill',
  companyLegal: 'Rektrs Technologies',
  tagline: 'The unified operating system for modern restaurants.',
  defaultDescription:
    'Zill Bill unifies high-speed POS, Kitchen Display Systems, table management, inventory & recipe costing, double-entry accounting, and aggregator delivery on one platform.',
  siteUrl: 'https://zillbill.com',
} as const;

export const ROUTE_MAP: Record<string, SiteRouteMeta> = {
  '/': { path: '/', title: 'Zill Bill — Unified Restaurant Operating System & POS', description: SITE_META.defaultDescription, breadcrumbLabel: 'Home', indexable: true },
  '/platform': { path: '/platform', title: 'Platform Architecture | Zill Bill', description: 'Explore the unified Zill Bill restaurant architecture across POS, Kitchen, Pay, Connect, and Insights.', breadcrumbLabel: 'Platform', parentPath: '/', indexable: true },
  '/products': { path: '/products', title: 'Products Overview | Zill Bill', description: 'Five integrated restaurant software suites built on a single double-entry ledger.', breadcrumbLabel: 'Products', parentPath: '/', indexable: true },
  '/products/pos': { path: '/products/pos', title: 'Zill Bill POS — Counter & Floor Point of Sale', description: 'High-speed counter POS with offline resilience, dual-tax compliance, and floor management.', breadcrumbLabel: 'Zill Bill POS', parentPath: '/products', indexable: true },
  '/products/connect': { path: '/products/connect', title: 'Zill Bill Connect — Waiter, QR & Delivery', description: 'Waiter handhelds, guest QR ordering, branded storefront, and rider dispatch.', breadcrumbLabel: 'Zill Bill Connect', parentPath: '/products', indexable: true },
  '/products/pay': { path: '/products/pay', title: 'Zill Bill Pay — Split Bills, Cash & Raast QR', description: 'Multi-tender checkout, blind Close-Z, Khata ledgers, and digital payment reconciliation.', breadcrumbLabel: 'Zill Bill Pay', parentPath: '/products', indexable: true },
  '/products/kitchen': { path: '/products/kitchen', title: 'Zill Bill Kitchen — Production KDS & Expo', description: 'Real-time station routing, all-day prep totals, cook timers, recipe SOPs, and Expo handoff.', breadcrumbLabel: 'Zill Bill Kitchen', parentPath: '/products', indexable: true },
  '/products/insights': { path: '/products/insights', title: 'Zill Bill Insights — ERP, Costing & Owner Pulse', description: 'Ingredient-level recipe costing, double-entry accounting, and multi-branch P&L.', breadcrumbLabel: 'Zill Bill Insights', parentPath: '/products', indexable: true },
  '/how-it-works': { path: '/how-it-works', title: 'How It Works | Zill Bill', description: 'Follow one restaurant order across POS, Kitchen, Floor, Delivery, and Accounting.', breadcrumbLabel: 'How It Works', parentPath: '/', indexable: true },
  '/modules': { path: '/modules', title: 'Operqon Module Catalog | Zill Bill', description: 'Browse every operational, ERP, growth, and enterprise module available in Zill Bill.', breadcrumbLabel: 'Modules', parentPath: '/', indexable: true },
  '/pricing': { path: '/pricing', title: 'Pricing & Plans | Zill Bill', description: 'Transparent per-branch plans built for cafes, full-service dining, and multi-branch chains.', breadcrumbLabel: 'Pricing', parentPath: '/', indexable: true },
  '/integrations': { path: '/integrations', title: 'Integrations Hub | Zill Bill', description: 'Connect Foodpanda, Raast QR, fiscal authorities, WhatsApp/Sendqon, and hardware bridges.', breadcrumbLabel: 'Integrations', parentPath: '/', indexable: true },
  '/hardware': { path: '/hardware', title: 'Hardware Compatibility | Zill Bill', description: 'Run on commercial touch POS terminals, thermal ESC/POS printers, KDS monitors, and tablets.', breadcrumbLabel: 'Hardware', parentPath: '/', indexable: true },
  '/enterprise': { path: '/enterprise', title: 'Enterprise & Multi-Branch Chains | Zill Bill', description: 'Central commissary, franchise royalties, consolidated P&L, and strict tenant isolation.', breadcrumbLabel: 'Enterprise', parentPath: '/', indexable: true },
  '/solutions': { path: '/solutions', title: 'Restaurant Solutions | Zill Bill', description: 'Tailored configurations for fine dining, QSR, cafes, cloud kitchens, and franchises.', breadcrumbLabel: 'Solutions', parentPath: '/', indexable: true },
  '/solutions/full-service-dining': { path: '/solutions/full-service-dining', title: 'Full-Service Dining | Zill Bill', description: 'Interactive floor plans, waiter handhelds, course firing, and table-side split bills.', breadcrumbLabel: 'Full-Service Dining', parentPath: '/solutions', indexable: true },
  '/solutions/qsr-fast-casual': { path: '/solutions/qsr-fast-casual', title: 'QSR & Fast Casual | Zill Bill', description: 'Sub-10-second counter checkout, combos, KDS speed, and self-service kiosks.', breadcrumbLabel: 'QSR & Fast Casual', parentPath: '/solutions', indexable: true },
  '/solutions/cafes-bakeries': { path: '/solutions/cafes-bakeries', title: 'Cafes & Bakeries | Zill Bill', description: 'Modifier-rich counter POS, batch prep costing, loyalty, and quick shift closes.', breadcrumbLabel: 'Cafes & Bakeries', parentPath: '/solutions', indexable: true },
  '/solutions/cloud-kitchens': { path: '/solutions/cloud-kitchens', title: 'Cloud Kitchens & Virtual Brands | Zill Bill', description: 'Multi-brand menus, aggregator intake, external rider bypass, and payout reconciliation.', breadcrumbLabel: 'Cloud Kitchens', parentPath: '/solutions', indexable: true },
  '/solutions/multi-branch-chains': { path: '/solutions/multi-branch-chains', title: 'Multi-Branch Chains | Zill Bill', description: 'Consolidated P&L, central commissary transfers, and role-scoped branch controls.', breadcrumbLabel: 'Multi-Branch Chains', parentPath: '/solutions', indexable: true },
  '/resources': { path: '/resources', title: 'Resources | Zill Bill', description: 'Guides, ROI calculator, product tours, and live interactive sandbox.', breadcrumbLabel: 'Resources', parentPath: '/', indexable: true },
  '/product-tours': { path: '/product-tours', title: 'Product Tours | Zill Bill', description: 'Visual walkthroughs of Zill Bill POS, KDS, Floor, Cash, and Insights.', breadcrumbLabel: 'Product Tours', parentPath: '/resources', indexable: true },
  '/live-sandbox': { path: '/live-sandbox', title: 'Live Interactive Sandbox | Zill Bill', description: 'Try the live POS-to-KDS order simulator directly in your browser.', breadcrumbLabel: 'Live Sandbox', parentPath: '/resources', indexable: true },
  '/help': { path: '/help', title: 'Help Center | Zill Bill', description: 'Operational setup guides for POS, KDS, Cash Close-Z, and Inventory.', breadcrumbLabel: 'Help Center', parentPath: '/resources', indexable: true },
  '/whats-new': { path: '/whats-new', title: "What's New | Zill Bill", description: 'Platform rollout suites and latest restaurant OS capabilities.', breadcrumbLabel: "What's New", parentPath: '/resources', indexable: true },
  '/about': { path: '/about', title: 'About Zill Bill | Rektrs Technologies', description: 'Built for high-volume hospitality operators across Pakistan and GCC.', breadcrumbLabel: 'About', parentPath: '/', indexable: true },
  '/book-demo': { path: '/book-demo', title: 'Book a Demo | Zill Bill', description: 'Schedule a live walkthrough tailored to your restaurant workflow.', breadcrumbLabel: 'Book Demo', parentPath: '/', indexable: true },
  '/contact': { path: '/contact', title: 'Contact Us | Zill Bill', description: 'Speak with our restaurant onboarding and hardware specialists.', breadcrumbLabel: 'Contact', parentPath: '/', indexable: true },
  '/partners': { path: '/partners', title: 'Partners | Zill Bill', description: 'Hardware resellers, payment providers, and hospitality consultants.', breadcrumbLabel: 'Partners', parentPath: '/', indexable: true },
  '/support': { path: '/support', title: 'Support | Zill Bill', description: '24/7 operational support for live restaurant branches.', breadcrumbLabel: 'Support', parentPath: '/', indexable: true },
  '/privacy': { path: '/privacy', title: 'Privacy Policy | Zill Bill', description: 'How Zill Bill protects restaurant and guest data.', breadcrumbLabel: 'Privacy Policy', parentPath: '/', indexable: true },
  '/terms': { path: '/terms', title: 'Terms of Service | Zill Bill', description: 'Zill Bill subscription and platform terms of service.', breadcrumbLabel: 'Terms of Service', parentPath: '/', indexable: true },
};
