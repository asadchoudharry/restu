export interface RouteSEO {
  path: string;
  title: string;
  description: string;
  indexable: boolean;
  changefreq?: 'weekly' | 'monthly';
  priority?: string;
  breadcrumbLabel: string;
  parentPath?: string;
}

export const SITE_META = {
  brandName: 'Zill Bill',
  tagline: 'Every Order. One System.',
  campaignHeadline: 'Beyond Billing.',
  descriptor: 'Unified Restaurant Operating System',
  companyLegal: 'Rektrs (Private) Limited',
  defaultDescription:
    'Run your counter, kitchen, staff, payments, and multi-branch restaurant operations through Zill Bill—a modular restaurant POS and vertical ERP platform.',
} as const;

export const ROUTE_REGISTRY: RouteSEO[] = [
  {
    path: '/',
    title: 'Zill Bill — Every Order. One System. | Unified Restaurant Operating System',
    description:
      'Run your counter, kitchen, staff, payments, and multi-branch restaurant operations through one connected modular restaurant POS and vertical ERP platform.',
    indexable: true,
    changefreq: 'weekly',
    priority: '1.0',
    breadcrumbLabel: 'Home',
  },
  {
    path: '/platform',
    title: 'Platform Overview — Modular Restaurant Operating System | Zill Bill',
    description:
      'Discover how Zill Bill combines a zero-bloat Core POS with optional operational modules, fiscal and payment integrations, and enterprise controls.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Platform',
    parentPath: '/',
  },
  {
    path: '/products',
    title: 'Products — POS, Connect, Pay, Kitchen & Insights | Zill Bill',
    description:
      'Explore all five Zill Bill product families designed to synchronize every counter, floor, kitchen, payment, and back-office workflow.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Products',
    parentPath: '/',
  },
  {
    path: '/products/pos',
    title: 'Zill Bill POS — Touchscreen Restaurant Point of Sale & Shift Control',
    description:
      'Fast counter billing, modifiers, hold/recall, blind Close-Z denomination counts, customer udhaar, and local Edge Bridge offline continuity.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Zill Bill POS',
    parentPath: '/products',
  },
  {
    path: '/products/connect',
    title: 'Zill Bill Connect — Waiter App, Floor Plan, QR Ordering & Delivery Dispatch',
    description:
      'Coordinate dine-in tables, mobile waiter ordering, guest QR table carts, direct storefronts, and in-house delivery riders on one live system.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Zill Bill Connect',
    parentPath: '/products',
  },
  {
    path: '/products/pay',
    title: 'Zill Bill Pay — Multi-Tender Checkout, Split Billing & Ledger Reconciliation',
    description:
      'Settle cash, recorded card terminals, split checks by item, seat, or equal shares, corporate khata, and direct digital wallet integrations with balanced journals.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Zill Bill Pay',
    parentPath: '/products',
  },
  {
    path: '/products/kitchen',
    title: 'Zill Bill Kitchen — Dark-Mode Kitchen Display System (KDS) & Smart Prep',
    description:
      'Keep grill, tandoor, fryer, drinks, and expo stations synchronized with prep-time firing, All-Day production counters, and bilingual modifier clarity.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Zill Bill Kitchen',
    parentPath: '/products',
  },
  {
    path: '/products/insights',
    title: 'Zill Bill Insights — Restaurant ERP, Recipe Inventory & Owner Pulse',
    description:
      'Track real-time branch sales, recipe depletion, Mandi cash purchases, balanced double-entry accounting, staff payroll, and anti-fraud exception alerts.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Zill Bill Insights',
    parentPath: '/products',
  },
  {
    path: '/how-it-works',
    title: 'How It Works — Connected Restaurant Order Walkthrough | Zill Bill',
    description:
      'Follow a single restaurant order step by step across guest ordering, POS counter, dark-mode KDS, fulfillment, multi-tender checkout, and owner reporting.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'How It Works',
    parentPath: '/',
  },
  {
    path: '/modules',
    title: 'Modules & Operqon App Store — À La Carte Restaurant Capabilities | Zill Bill',
    description:
      'Browse Core POS capabilities, 14 operational modules, 9 fiscal and payment integrations, and 8 enterprise extensions inside the Operqon App Store.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Modules & App Store',
    parentPath: '/platform',
  },
  {
    path: '/pricing',
    title: 'Pricing & Modular Packages — Starter, Growth, Scale & Enterprise | Zill Bill',
    description:
      'Configure your restaurant modules across Starter, Growth, Scale, À La Carte, and Enterprise packages and request tailored commercial pricing.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Pricing',
    parentPath: '/',
  },
  {
    path: '/integrations',
    title: 'Integrations — Fiscal, Payment, Messaging & Delivery Plugins | Zill Bill',
    description:
      'Connect direct merchant integrations including PRA e-IMS, FBR, JazzCash, Easypaisa, Raast/PayFast, Sendqon WhatsApp/SMS, Foodpanda, and ZATCA.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.8',
    breadcrumbLabel: 'Integrations',
    parentPath: '/platform',
  },
  {
    path: '/hardware',
    title: 'Hardware Compatibility — POS Terminals, KDS Monitors & Printers | Zill Bill',
    description:
      'Hardware specifications for countertop POS terminals, tablets, waiter smartphones, 58/80mm thermal printers, dark-mode KDS displays, and local Edge Bridge.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.7',
    breadcrumbLabel: 'Hardware Compatibility',
    parentPath: '/resources',
  },
  {
    path: '/enterprise',
    title: 'Enterprise & Multi-Branch Chains — Central Kitchen & Franchise Control | Zill Bill',
    description:
      'Multi-branch command center, strict tenant isolation, central kitchen requisitions, franchise royalty accounting, and role-based audit visibility.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Enterprise',
    parentPath: '/',
  },
  {
    path: '/solutions',
    title: 'Restaurant Industry Solutions — Built for Every Service Format | Zill Bill',
    description:
      'Explore tailored Zill Bill configurations for full-service restaurants, cafés, QSRs, fine dining, cloud kitchens, bakeries, food courts, chains, and catering.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.8',
    breadcrumbLabel: 'Solutions',
    parentPath: '/',
  },
  {
    path: '/solutions/restaurants',
    title: 'Full-Service Restaurants — Dine-In POS, Floor Plan & KDS | Zill Bill',
    description:
      'Coordinate dine-in tables, course firing, station-routed KDS, split checks, recipe costing, and blind Close-Z shifts for busy full-service restaurants.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Restaurants',
    parentPath: '/solutions',
  },
  {
    path: '/solutions/cafes',
    title: 'Cafés & Coffee Shops — Compact Counter POS & Repeat Orders | Zill Bill',
    description:
      'Start with zero-bloat counter billing, drink modifiers, fast cash and digital wallet recording, and instant 86 availability controls.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Cafés & Coffee Shops',
    parentPath: '/solutions',
  },
  {
    path: '/solutions/quick-service',
    title: 'Quick-Service Restaurants (QSR) — High-Throughput Counter & Combos | Zill Bill',
    description:
      'Accelerate peak counter queues with combo deals, rapid multi-tender settlement, prep-synced KDS boards, and expo bagging verification.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Quick-Service (QSR)',
    parentPath: '/solutions',
  },
  {
    path: '/solutions/fine-dining',
    title: 'Fine Dining — Table Service, Course Firing & Split Checks | Zill Bill',
    description:
      'Deliver attentive hospitality with mobile waiter ordering, hold/fire course pacing, seat-based bill splitting, and reservation overlap detection.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Fine Dining',
    parentPath: '/solutions',
  },
  {
    path: '/solutions/cloud-kitchens',
    title: 'Cloud & Dark Kitchens — Omnichannel Orders & Multi-Brand Control | Zill Bill',
    description:
      'Unify delivery channels, kitchen station production, in-house rider dispatch, and multi-brand virtual kitchen workflows on one operational core.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Cloud Kitchens',
    parentPath: '/solutions',
  },
  {
    path: '/solutions/bakeries',
    title: 'Bakeries & Dessert Shops — Fast Counter Till, Barcodes & Stock | Zill Bill',
    description:
      'Handle barcode counter sales, shift denomination accountability, recipe ingredient depletion, and wastage controls without software bloat.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Bakeries & Dessert Shops',
    parentPath: '/solutions',
  },
  {
    path: '/solutions/food-courts',
    title: 'Food Courts & Kiosks — Compact Offline-Ready Counter POS | Zill Bill',
    description:
      'Keep compact counter kiosks moving during mall Wi-Fi drops with local LAN queuing, rapid thermal token printing, and clear shift reconciliation.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Food Courts & Kiosks',
    parentPath: '/solutions',
  },
  {
    path: '/solutions/chains',
    title: 'Chains & Franchises — Multi-Branch ERP & Central Kitchen | Zill Bill',
    description:
      'Standardize menus, monitor live branch performance via Owner Pulse, and manage central kitchen transfers and franchise royalty automation.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Chains & Franchises',
    parentPath: '/solutions',
  },
  {
    path: '/solutions/catering',
    title: 'Catering & Banquets — Corporate Khata, Recipes & Event Control | Zill Bill',
    description:
      'Manage bulk recipe costing, corporate client billing, and structured event catering booking and installment workflows on Zill Bill.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Catering & Banquets',
    parentPath: '/solutions',
  },
  {
    path: '/resources',
    title: 'Resources — Product Tours, Help Guides, Hardware & Updates | Zill Bill',
    description:
      'Access interactive product walkthroughs, operational help guides, hardware specifications, and platform release highlights.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.7',
    breadcrumbLabel: 'Resources',
    parentPath: '/',
  },
  {
    path: '/product-tours',
    title: 'Product Tours — Interactive Interface Walkthroughs | Zill Bill',
    description:
      'Explore Zill Bill POS, Connect, Pay, Kitchen, Insights, and Operqon screens in an interactive role-by-role product gallery.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.8',
    breadcrumbLabel: 'Product Tours',
    parentPath: '/resources',
  },
  {
    path: '/live-sandbox',
    title: 'Live POS & KDS Sandbox — Try Zill Bill in Your Browser',
    description:
      'Test Zill Bill POS, live station-routed Kitchen Display tickets, and 80mm fiscal receipts across Pakistan and GCC presets directly in your browser.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.9',
    breadcrumbLabel: 'Live POS & KDS Sandbox',
    parentPath: '/product-tours',
  },
  {
    path: '/help',
    title: 'Help Center — Operational Guides & Setup Documentation | Zill Bill',
    description:
      'Step-by-step operational guides for shift opening, blind Close-Z, KDS prep sync, offline Edge Bridge recovery, and integration setup.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.7',
    breadcrumbLabel: 'Help Center',
    parentPath: '/resources',
  },
  {
    path: '/whats-new',
    title: "What's New — Platform Suites & Product Highlights | Zill Bill",
    description:
      'Explore Zill Bill platform suites across Core POS, Kitchen & Inventory, Omnichannel & Workforce, and Enterprise multi-branch operations.',
    indexable: true,
    changefreq: 'weekly',
    priority: '0.7',
    breadcrumbLabel: "What's New",
    parentPath: '/resources',
  },
  {
    path: '/about',
    title: 'About Zill Bill — Built by Rektrs for Modern Hospitality Operations',
    description:
      'Learn why Zill Bill is engineered as a modular restaurant operating system starting in Pakistan and architected for GCC and international expansion.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.7',
    breadcrumbLabel: 'About',
    parentPath: '/',
  },
  {
    path: '/book-demo',
    title: 'Book a Demo — See Your Restaurant Running on Zill Bill',
    description:
      'Schedule a tailored walkthrough of Zill Bill POS, Connect, Pay, Kitchen, and Insights configured for your service model and branch count.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.9',
    breadcrumbLabel: 'Book a Demo',
    parentPath: '/',
  },
  {
    path: '/contact',
    title: 'Contact Zill Bill — Sales, Onboarding & General Inquiries',
    description:
      'Reach the Zill Bill team for restaurant onboarding, commercial pricing requests, hardware consultation, and partnership discussions.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.7',
    breadcrumbLabel: 'Contact',
    parentPath: '/',
  },
  {
    path: '/partners',
    title: 'Become a Partner — Hardware, Payments & Hospitality Resellers | Zill Bill',
    description:
      'Collaborate with Zill Bill across POS hardware supply, payment and fiscal connectivity, and regional restaurant implementation services.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.7',
    breadcrumbLabel: 'Partners',
    parentPath: '/',
  },
  {
    path: '/support',
    title: 'Support — Restaurant Operations Assistance & Technical Escalation | Zill Bill',
    description:
      'Submit an operational support inquiry, browse shift and offline continuity guides, or reach our technical support team.',
    indexable: true,
    changefreq: 'monthly',
    priority: '0.7',
    breadcrumbLabel: 'Support',
    parentPath: '/resources',
  },
  {
    path: '/privacy',
    title: 'Privacy Policy & Data Governance | Zill Bill',
    description:
      'Learn how Zill Bill by Rektrs (Private) Limited protects restaurant operational data, enforces tenant isolation, and handles inquiries.',
    indexable: false,
    breadcrumbLabel: 'Privacy Policy',
    parentPath: '/',
  },
  {
    path: '/terms',
    title: 'Terms of Service | Zill Bill',
    description:
      'Commercial terms, service usage policies, and intellectual property guidelines for Zill Bill by Rektrs (Private) Limited.',
    indexable: false,
    breadcrumbLabel: 'Terms of Service',
    parentPath: '/',
  },
  {
    path: '/login',
    title: 'Log In to Zill Bill Workspace | Rektrs ID Portal',
    description:
      'Authorized entry point for restaurant owners, managers, and administrators accessing their Zill Bill workspace via Rektrs ID.',
    indexable: false,
    breadcrumbLabel: 'Log in',
    parentPath: '/',
  },
  {
    path: '/get-started',
    title: 'Get Started — Workspace Onboarding & Access | Zill Bill',
    description:
      'Begin your Zill Bill restaurant setup by requesting workspace onboarding or connecting to your Rektrs ID account.',
    indexable: false,
    breadcrumbLabel: 'Get Started',
    parentPath: '/',
  },
];

export const ROUTE_MAP: Record<string, RouteSEO> = Object.fromEntries(
  ROUTE_REGISTRY.map((entry) => [entry.path, entry])
);

export const KNOWN_PATHS = new Set(ROUTE_REGISTRY.map((entry) => entry.path));
