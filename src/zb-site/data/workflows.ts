export interface WorkflowStage {
  id: string;
  stepNumber: string;
  label: string;
  surface: string;
  headline: string;
  description: string;
  demoDetails: string[];
  assetId: string;
  prdReference: string;
}

export interface ServiceExceptionScenario {
  id: string;
  label: string;
  situation: string;
  headline: string;
  howZillBillResponds: string;
  operationalSteps: string[];
  availabilityNote: string;
  assetId: string;
}

export interface HardwareCategory {
  id: string;
  category: string;
  summary: string;
  confirmedGuidance: string[];
  notes: string;
}

export interface HelpGuide {
  id: string;
  category: 'Counter & Shifts' | 'Kitchen & Floor' | 'Offline & Sync' | 'Plugins & Modules';
  title: string;
  summary: string;
  steps: string[];
  prdScope: string;
}

export interface RolloutGate {
  gate: string;
  phase: string;
  title: string;
  summary: string;
  items: string[];
}

export const CONNECTED_WORKFLOW_STAGES: WorkflowStage[] = [
  {
    id: 'customer-ordering',
    stepNumber: '01',
    label: 'Customer Ordering',
    surface: 'Zill Bill Connect · Table 08',
    headline: 'Guests or waiters initiate Order #1042 without manual re-entry.',
    description:
      'At Table 08, a waiter enters 2× Zinger Burger (No onions · Spicy), 1× Masala Fries, and 2× Cola 345ml on the mobile app—or guests unlock a shared QR table cart via table PIN or one-tap waiter approval.',
    demoDetails: [
      'Order #1042 · Table 08 · 2 guests synced instantly across floor and counter',
      'Roman Urdu & English kitchen note attached: Tez Mirch · Pyaaz Nahi',
      'Course timing holds sides while firing main burger preparation',
    ],
    assetId: '05c',
    prdReference: 'Zill Bill Connect · Floor & QR',
  },
  {
    id: 'pos-counter',
    stepNumber: '02',
    label: 'POS Counter',
    surface: 'Zill Bill POS · Daylight Till',
    headline: 'The counter till reflects the live ticket and enforces pricing rules.',
    description:
      'The server computes line subtotals, branch price overrides, and applicable taxes in exact minor units. Cashiers see Order #1042 live alongside takeaway and delivery orders, with hold/recall and 1-tap sold-out controls always within reach.',
    demoDetails: [
      'Subtotal Rs 1,820.00 + 8% tax Rs 145.60 = Rs 1,965.60',
      'Server-verified minor-unit totals prevent calculation drift',
      'Instant availability check prevents ordering sold-out items',
    ],
    assetId: '01',
    prdReference: 'Zill Bill POS · Counter Till',
  },
  {
    id: 'kitchen-kds',
    stepNumber: '03',
    label: 'Kitchen Display',
    surface: 'Zill Bill Kitchen · Dark KDS',
    headline: 'Each station receives only its items, synced to finish together.',
    description:
      'Grill receives the Zinger Burgers immediately with clear modifier notes, Drinks receives the colas, and Fryer delays Masala Fries via Prep-Time Sync so every item for Order #1042 reaches the pass hot at the same moment.',
    demoDetails: [
      'Zero prices shown on KDS cards to eliminate line clutter',
      'All-Day production counter updates totals across all active tickets',
      'Amber/red age timers keep station throughput visible',
    ],
    assetId: '03',
    prdReference: 'Zill Bill Kitchen · Dark KDS',
  },
  {
    id: 'fulfillment',
    stepNumber: '04',
    label: 'Fulfillment',
    surface: 'Zill Bill Connect · Ready Alerts',
    headline: 'Bump triggers instant floor pickup alerts and table status updates.',
    description:
      'When Expo bumps Order #1042, the floor plan transitions Table 08 to Food Ready and pings the assigned waiter’s phone immediately—removing shouting at the pass and cold-food delays.',
    demoDetails: [
      '5-second bump undo protects chefs against accidental taps',
      'Waiter receives structured pickup alert with service timeline',
      'Table transfers automatically update KDS ticket headers',
    ],
    assetId: '05d',
    prdReference: 'Zill Bill Kitchen & Connect',
  },
  {
    id: 'payment',
    stepNumber: '05',
    label: 'Payment & Checkout',
    surface: 'Zill Bill Pay · Multi-Tender',
    headline: 'Settle cleanly in full or split across guests and tender types.',
    description:
      'Guests can pay Rs 1,965.60 in cash (Rs 2,000.00 tendered, Rs 34.40 change due), record an external bank card slip, split the check by item, seat, or equal share, or settle through a connected digital wallet.',
    demoDetails: [
      'Idempotent payment handling prevents duplicate charges or filings',
      'Split check by item, seat, or equal N-way share with exact remainder math',
      'Each tender routes cleanly to its mapped clearing ledger account',
    ],
    assetId: '06',
    prdReference: 'Zill Bill Pay · Settlement',
  },
  {
    id: 'reporting',
    stepNumber: '06',
    label: 'Reporting & Ledger',
    surface: 'Zill Bill Insights · ERP & Pulse',
    headline: 'Sales, recipe stock, and balanced double-entry journals update together.',
    description:
      'At shift end, the cashier submits a blind Close-Z denomination count. Zill Bill posts a balanced double-entry journal, depletes recipe ingredients automatically, and updates the owner’s live dashboard.',
    demoDetails: [
      'Immutable Z-report snapshot and complete audit log traceability',
      'Ingredient recipe depletion feeds daily COGS visibility',
      'Owner Pulse highlights net sales, tender splits, and anomalies',
    ],
    assetId: '02',
    prdReference: 'Zill Bill Insights · Ledger & ERP',
  },
];

export const SERVICE_EXCEPTIONS: ServiceExceptionScenario[] = [
  {
    id: 'sold-out',
    label: 'An item sells out',
    situation: 'Peak dinner rush · Chicken Karahi runs out at 8:40 PM',
    headline: 'Mark an item sold out once—stop bad orders across every surface.',
    howZillBillResponds:
      'Instead of shouting across the dining room while waiters keep promising unavailable dishes, staff toggle 86 / Sold Out from the POS or omnichannel console. Counter tills, mobile waiter menus, and connected delivery channels reflect the block immediately.',
    operationalSteps: [
      'Tap the 86 availability toggle on the sold-out dish in Base Menu or Omnichannel Orders.',
      'Counter POS and Waiter mobile menus immediately prevent new selections of that item.',
      'Connected delivery channels and digital menu boards pause availability automatically.',
    ],
    availabilityNote: '',
    assetId: '14',
  },
  {
    id: 'delayed-order',
    label: 'A kitchen order is delayed',
    situation: 'Grill bottleneck · Order #1038 passes target prep SLA',
    headline: 'Spot station bottlenecks early before guests flag down a manager.',
    howZillBillResponds:
      'Zill Bill Kitchen shifts ticket timers from standard green to amber and red as prep SLA thresholds pass, keeps short-prep sides held via Prep-Time Sync, and surfaces delayed kitchen counts directly in management live operations.',
    operationalSteps: [
      'Station SLA timers highlight aging tickets on the dark-mode KDS monitor.',
      'Prep-Time Sync holds paired quick sides so nothing sits cold at the pass.',
      'Managers see late ticket counts inside the operations dashboard and Owner Pulse feed.',
    ],
    availabilityNote: '',
    assetId: '03',
  },
  {
    id: 'offline-mode',
    label: 'Internet connectivity drops',
    situation: 'ISP outage · Mall or street fiber drops mid-service',
    headline: 'Keep counter billing and local tickets moving on the Local Edge Bridge.',
    howZillBillResponds:
      'During an internet interruption, Zill Bill transitions cleanly to local LAN continuity. Counter cash orders, local sequence IDs, and thermal printing continue uninterrupted, while online-only digital tenders pause safely until connectivity returns.',
    operationalSteps: [
      'Local Edge Bridge captures shifts, orders, and cash settlements in causal local sequence order.',
      'Online-only digital wallets fail closed offline unless recorded via manual fallback with reference ID.',
      'When connectivity resumes, queued outbox events replay idempotently without duplicating orders or journals.',
    ],
    availabilityNote: '',
    assetId: '18',
  },
  {
    id: 'split-billing',
    label: 'A table requests split billing',
    situation: 'Group dinner · Four guests want to split items and pay separately',
    headline: 'Split checks accurately without calculator errors or tax drift.',
    howZillBillResponds:
      'Staff open Split Check directly from the active order and assign items (including fractional quantities), seats, or equal shares to separate guest checks—calculating server-verified minor-unit subtotals and per-tender taxes cleanly.',
    operationalSteps: [
      'Select Split by Item, by Seat, or Equal N-Way directly from checkout.',
      'Assign dishes or shared platters with fractional quantities to individual guest bills.',
      'Settle each guest independently via Cash, External Card recording, or configured wallet connectors.',
    ],
    availabilityNote: '',
    assetId: '06a',
  },
];

export const HARDWARE_CATEGORIES: HardwareCategory[] = [
  {
    id: 'pos-terminals',
    category: 'Countertop POS Terminals',
    summary: 'Primary touch billing station for cashiers and counter service.',
    confirmedGuidance: [
      'Modern touch-enabled Windows, Linux, or commercial Android POS terminals running a current Chromium-class browser or dedicated wrapper',
      'Minimum 1280×800 display resolution recommended (1920×1080 ideal for high-density menu grids)',
      'Ergonomic 48×48 px touch targets (64×64 px primary Pay actions) for fast peak-hour billing',
      'Wired Ethernet recommended for reliable Local Edge Bridge and LAN printer communication',
    ],
    notes: 'Our onboarding team validates peripheral drivers and counter ergonomics for your selected terminal model.',
  },
  {
    id: 'tablets-smartphones',
    category: 'Tablets & Waiter Smartphones',
    summary: 'Portable devices for floor plans, mobile ordering, table-side checkout, and Owner Pulse.',
    confirmedGuidance: [
      'Modern Android or iOS smartphones and 10"+ tablets on stable local restaurant Wi-Fi',
      'Waiter floor ordering optimized for one-handed portrait use and rapid course firing',
      'Dedicated tablet mounts supported for compact cafés, kiosks, and customer-facing pole/tablet displays',
    ],
    notes: 'For reliable floor coverage, ensure commercial Wi-Fi access points cover dining zones and kitchen handoff passes.',
  },
  {
    id: 'thermal-printers',
    category: 'Thermal Receipt & Kitchen Printers',
    summary: 'Customer receipts, shift Z-slips, and optional kitchen station fallback tickets.',
    confirmedGuidance: [
      'Standard 58mm and 80mm thermal receipt printers (ESC/POS compatible)',
      'LAN (Ethernet) printers strongly recommended for kitchen fallback stations exposed to heat and grease',
      'USB or LAN thermal printers supported at counter tills with RJ11 cash drawer kick-out',
    ],
    notes: 'Printer bridge configuration is validated per model during restaurant onboarding.',
  },
  {
    id: 'kds-displays',
    category: 'Kitchen Display Monitors (KDS)',
    summary: 'Dedicated dark-mode screens mounted across Grill, Tandoor, Fryer, Drinks, and Expo stations.',
    confirmedGuidance: [
      '15" to 27" commercial wide monitors or ruggedized touchscreens mounted away from direct open flame',
      'High-contrast dark-slate interface (#0B1120) engineered for bright hoods and long shifts',
      'Supports touchscreen bump bars, standard USB bump inputs, and USB foot-pedal bump controls',
    ],
    notes: 'Thermal printer fallback remains available for stations where screen mounting is impractical.',
  },
  {
    id: 'scanners-drawers',
    category: 'Barcode Scanners & Cash Drawers',
    summary: 'Retail counter speed and physical cash accountability.',
    confirmedGuidance: [
      'Standard USB HID or Bluetooth keyboard-wedge barcode scanners for persistent barcode search',
      'Standard RJ11 cash drawers triggered via compatible thermal receipt printers',
      'No-Sale drawer opens are logged to the immutable audit trail with real-time Owner Pulse alerts',
    ],
    notes: 'Verify cable and voltage compatibility between your cash drawer and receipt printer during setup.',
  },
  {
    id: 'network-edge',
    category: 'Local Network & Edge Bridge',
    summary: 'LAN infrastructure enabling local offline continuity during ISP drops.',
    confirmedGuidance: [
      'Local router/switch keeping POS Till, KDS, Waiter Wi-Fi, and LAN printers on one stable subnet',
      'Local Edge Bridge node runs on the primary counter host for local offline queuing and sync',
      'UPS battery backup strongly recommended for router, primary POS till, and receipt printer in areas with power fluctuations',
    ],
    notes: 'Multi-terminal venues can enable Multi-Terminal LAN Mesh for automatic peer-to-peer primary failover.',
  },
];

export const HELP_GUIDES: HelpGuide[] = [
  {
    id: 'shift-open-blind-close',
    category: 'Counter & Shifts',
    title: 'Opening a sequential shift and completing a blind Close-Z',
    summary: 'How cashiers record opening floats, run mid-shift X-reports, and submit blind denomination counts without viewing expected cash.',
    steps: [
      'Sign into the authorized counter terminal using your personal Staff PIN (Owner and Manager accounts sign in via Rektrs ID).',
      'Enter the counted opening cash float to initiate the next sequential shift after the previous immutable Z-report.',
      'During the shift, record any approved petty-cash payouts or Mandi runs against the till with reason codes.',
      'At shift end, open Blind Close-Z and enter exact physical counts per currency denomination—expected cash remains hidden until submission.',
      'If a variance exists, enter the required reason code (and manager approval where configured) to lock the Z-snapshot and post the balanced double-entry journal.',
    ],
    prdScope: 'Zill Bill POS · Shift Control',
  },
  {
    id: 'offline-edge-bridge',
    category: 'Offline & Sync',
    title: 'Operating on the Local Edge Bridge during internet outages',
    summary: 'What stays operational on LAN, how online tenders are safeguarded, and how outbox events reconcile upon reconnection.',
    steps: [
      'When internet drops, the POS till switches to Local Edge Bridge using pre-synced menu, tax, and customer snapshots.',
      'Continue counter billing, local ticket routing/printing, and cash settlements—each event receives a local sequence ID.',
      'Online-only digital wallets fail closed automatically while offline; if a customer pays externally, record it via manual fallback with a verified reference ID.',
      'Offline udhaar enforces your configured Offline Credit Buffer Cap to protect cash exposure.',
      'Once internet returns, outbox events replay idempotently in causal order (Shift → Orders → Payments → Stock → Close-Z), flagging any stock or credit conflicts for manager review.',
    ],
    prdScope: 'Local Edge Bridge · Offline Sync',
  },
  {
    id: 'kds-prep-sync',
    category: 'Kitchen & Floor',
    title: 'Configuring KDS station routing and Smart Prep-Time Sync',
    summary: 'Assigning menu items to Grill, Tandoor, Fryer, Drinks, and Expo so multi-item orders plate hot together.',
    steps: [
      'Activate Kitchen Display System inside Operqon and assign stations in Admin settings.',
      'Map each menu category or item to its primary prep station and enter realistic average preparation times in minutes.',
      'When an order mixes a 12-minute grilled main with 4-minute fries, KDS holds the fryer ticket for 8 minutes before firing automatically.',
      'Use the All-Day production bar at the top of the screen to monitor aggregate batch quantities during peak service.',
      'If a ticket is bumped accidentally, tap Undo within the 5-second grace window to restore it cleanly.',
    ],
    prdScope: 'Zill Bill Kitchen · KDS',
  },
  {
    id: 'byoc-plugin-wizard',
    category: 'Plugins & Modules',
    title: 'Connecting merchant fiscal and payment plugins',
    summary: 'Using the 3-step Operqon setup wizard to configure PRA e-IMS, JazzCash, Easypaisa, or Sendqon with your own credentials.',
    steps: [
      'Open the Operqon App Store inside your Zill Bill Admin workspace and select the target integration (for example, JazzCash Merchant or PRA e-IMS).',
      'Step 1 — Enter your own merchant or fiscal credentials; Zill Bill encrypts credentials at rest using AES-256-GCM.',
      'Step 2 — Run the live Sandbox Connection Test to verify authentication, webhook/IPN routing, and clearing ledger mapping.',
      'Step 3 — Activate Live mode for the target branch or till. Unconfigured or inactive integrations remain cleanly disabled.',
    ],
    prdScope: 'Operqon · Integrations',
  },
];

export const ROLLOUT_GATES: RolloutGate[] = [
  {
    gate: 'Suite 01',
    phase: 'Core Operations',
    title: 'Core POS, Shifts, KDS & Fiscal Connectivity',
    summary:
      'Production-hardened counter POS, high-contrast kitchen routing, interactive dine-in floor plans, and native fiscal and wallet connectors.',
    items: [
      'Zill Bill Core POS Till, Rektrs ID + Staff PIN auth, sequential shifts, blind Close-Z, multi-tender checkout, customer udhaar, and balanced double-entry ledger',
      'Operqon App Store modular toggle console and zero-clutter dynamic navigation shell',
      'Kitchen Display System (station routing, Prep-Time Sync, All-Day counter) & Dine-In Floor + Waiter App',
      'PRA e-IMS dual-tax fiscal connector, JazzCash Merchant, Easypaisa Merchant, and Sendqon WhatsApp & SMS',
    ],
  },
  {
    gate: 'Suite 02',
    phase: 'Margins & Control',
    title: 'Inventory Depth, Combos, Split Check & Owner Pulse',
    summary:
      'Operational modules deepening food-cost accuracy, flexible table settlement, anti-fraud alerting, and bilingual kitchen ergonomics.',
    items: [
      'Recipe Inventory, manager-approved Wastage/Staff Meals & Quick Mandi Cash Purchasing',
      'Fixed & Tiered Combo/Deal Engine + Happy-Hour scheduling',
      'Complete Check Splitting (by item, by seat, and equal N-way remainder allocation)',
      'Owner Live Pulse mobile telemetry + CCTV event webhooks & Negative-Review Interceptor',
      'Bilingual Urdu/Roman Urdu KDS modifier badges, change highlights, and expo bagging checklists',
    ],
  },
  {
    gate: 'Suite 03',
    phase: 'Omnichannel & Workforce',
    title: 'Direct Ordering, Delivery Dispatch, Payroll & Nationwide Fiscal',
    summary:
      'Expanding restaurant control across every guest ordering channel, in-house rider fleets, staff payroll, and regional revenue authorities.',
    items: [
      'In-House Delivery Rider Dispatch with COD float reconciliation & Caller-ID lookup',
      'Corporate Khata & consolidated monthly invoicing with WHT tracking',
      'QR Self-Checkout pay-at-table, Multi-Platform Aggregator Hub, and Zero-Commission Branded Direct Storefront',
      'Staff Shift Roster, Geo-Fenced Selfie/Biometric Attendance & Peshgi Payroll',
      'Digital Menu Board TV Player + FBR POS (PRAL), SRB/KPRA/BRA, and Raast/PayFast Instant QR',
    ],
  },
  {
    gate: 'Suite 04',
    phase: 'Enterprise & GCC Scale',
    title: 'Multi-Branch Chains, Central Kitchen & International Expansion',
    summary:
      'Enterprise ERP modules, conversational AI ordering, multi-terminal LAN mesh failover, and GCC multi-currency fiscal readiness.',
    items: [
      'WhatsApp AI Order Bot (Urdu/English text & voice ordering via Sendqon)',
      'Central Kitchen Commissary (requisitions, challans, GRNs, transfer pricing) & Franchise Royalty Engine',
      'Dark Kitchen Multi-Brand virtual kitchens & Event Catering & Banquet management',
      'AI Prep Forecasting & Kitchen Scale IoT + Supplier Auto-PO & Loyalty Wallet + Multi-Terminal LAN Mesh',
      'ZATCA Phase-2 (KSA) & UAE/GCC VAT multi-currency fiscal support',
    ],
  },
];

export const HOMEPAGE_FAQS: { question: string; answer: string }[] = [
  {
    question: 'What types of restaurants is Zill Bill built for?',
    answer:
      'Zill Bill’s modular architecture adapts cleanly across independent cafés, bakeries, food court kiosks, quick-service restaurants, full-service dine-in venues, fine dining, cloud kitchens, catering operators, and multi-branch chains. You start with core counter POS and activate only the operational modules your service model uses.',
  },
  {
    question: 'What hardware do we need to get started?',
    answer:
      'A single-counter venue only needs a modern touch POS terminal or tablet running a current browser, a compatible 58mm or 80mm thermal receipt printer, and a cash drawer. Waiters use standard Android/iOS smartphones, and kitchens run on mounted 15"–27" monitors or thermal printer fallback. Check our Hardware Compatibility page for detailed specs.',
  },
  {
    question: 'What happens if our restaurant internet goes down during service?',
    answer:
      'Zill Bill includes a Local Edge Bridge offline queue that keeps counter billing, local printing, and cash settlements running during ISP drops. Online-only digital wallets fail closed safely while offline, and queued transactions synchronize in sequence once connectivity returns.',
  },
  {
    question: 'How does modular activation work in the Operqon App Store?',
    answer:
      'Every workspace starts with a fast, uncluttered Core POS. Inside the Operqon App Store, restaurant owners enable optional operational modules, regional payment and fiscal connectors, or enterprise extensions on demand. Inactive modules stay hidden from staff interfaces.',
  },
  {
    question: 'How does onboarding work for our first branch or multiple branches?',
    answer:
      'Onboarding begins with a tailored demo and configuration review covering your menu structure, modifiers, hardware, shift rules, and required fiscal or payment connectors. Multi-branch groups configure centralized menus with branch-specific price overrides and provincial tax profiles.',
  },
  {
    question: 'Does Zill Bill process payments directly or integrate with local gateways?',
    answer:
      'Zill Bill natively handles cash with change calculation, external bank card terminal recording, and gift cards. For direct digital wallet settlement, Zill Bill connects directly to your own merchant accounts including JazzCash Merchant, Easypaisa, and Raast/PayFast.',
  },
  {
    question: 'How does Zill Bill protect our financial data across multiple branches?',
    answer:
      'Every Zill Bill workspace runs with strict database-level tenant isolation, Rektrs ID authentication for owners and managers, secure Staff PINs on tills, immutable audit logs, and balanced double-entry Close-Z journals.',
  },
  {
    question: 'How is Zill Bill priced, and how do we get a commercial quote?',
    answer:
      'Zill Bill is structured around Starter, Growth, Scale, À La Carte, and Enterprise packages licensed transparently by active branch, module, and station. Use our interactive Pricing Module Selector or Book a Demo form to receive a commercial quote tailored to your exact setup.',
  },
];
