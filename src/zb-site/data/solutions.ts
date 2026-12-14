import type { ProductId } from './products';

export interface IndustrySolution {
  slug: string;
  name: string;
  shortName: string;
  tagline: string;
  heroHeadline: string;
  heroSummary: string;
  heroAssetId: string;
  secondaryAssetId: string;
  challenges: { title: string; detail: string }[];
  recommendedProducts: ProductId[];
  recommendedModules: string[];
  workflowSteps: { step: string; surface: string; detail: string }[];
  modularGuidance: string;
  faqs: { question: string; answer: string }[];
}

export interface RoleProfile {
  id: string;
  role: string;
  surface: string;
  headline: string;
  summary: string;
  keyJobs: string[];
  assetId: string;
  targetPath: string;
}

export const INDUSTRY_SOLUTIONS: IndustrySolution[] = [
  {
    slug: 'restaurants',
    name: 'Full-Service Restaurants',
    shortName: 'Restaurants',
    tagline: 'Coordinated floor, kitchen, and financial control for busy dine-in venues.',
    heroHeadline: 'Synchronize every table, kitchen station, and shift close.',
    heroSummary:
      'Replace verbal runners and disconnected billing terminals with a live floor plan, mobile waiter ordering, prep-synced KDS, flexible bill splitting, and audited blind Close-Z.',
    heroAssetId: '04',
    secondaryAssetId: '03',
    challenges: [
      {
        title: 'Front-of-house and kitchen drift during dinner rush',
        detail: 'Paper KOTs get lost, table transfers never reach the pass, and sides arrive long before grilled mains.',
      },
      {
        title: 'Slow group table checkouts',
        detail: 'Large family or corporate tables asking to split bills by item, seat, or mixed cash/card tenders stall waiters at peak hours.',
      },
      {
        title: 'Opaque daily food cost and cash variances',
        detail: 'Cashier drawer counts happen after viewing system totals, while fresh Mandi produce purchases stay outside inventory.',
      },
    ],
    recommendedProducts: ['pos', 'connect', 'kitchen', 'pay', 'insights'],
    recommendedModules: ['M-01', 'M-02', 'M-03', 'M-04', 'M-08', 'P-01'],
    workflowSteps: [
      { step: '01', surface: 'Waiter App & Floor Plan', detail: 'Host seats Table 08; waiter enters starters and mains with course Hold/Fire and Roman Urdu kitchen notes.' },
      { step: '02', surface: 'Dark-Mode KDS', detail: 'Items route to Grill, Tandoor, and Drinks automatically while Prep-Time Sync holds quick sides until mains are close to plating.' },
      { step: '03', surface: 'Table-Side or Counter Pay', detail: 'Guests split the bill by item, seat, or equal share and settle across cash, recorded card terminals, or connected digital wallets.' },
      { step: '04', surface: 'Blind Close-Z & Insights', detail: 'Each shift closes with physical denomination counts, posting a balanced double-entry journal and recipe COGS depletion.' },
    ],
    modularGuidance:
      'Start with Zill Bill Core, Kitchen Display System, and Floor & Waiter App, then add Check Splitting, Recipe & Mandi Inventory, and Owner Pulse as your dining room scales.',
    faqs: [
      {
        question: 'Can waiters take orders at the table without walking back to a shared counter terminal?',
        answer: 'Yes. Waiters use smartphones on the local network to open tables, apply modifiers, fire courses, and receive instant Food Ready pickup alerts.',
      },
      {
        question: 'What happens if an ingredient runs out halfway through dinner service?',
        answer: 'A manager or cashier marks the dish sold out in one tap. The counter POS, waiter devices, and QR guest menus reflect unavailability immediately.',
      },
    ],
  },
  {
    slug: 'cafes',
    name: 'Cafés & Coffee Shops',
    shortName: 'Cafés',
    tagline: 'Compact, zero-bloat counter POS built for speed and drink customization.',
    heroHeadline: 'Serve morning queues fast without paying for dine-in bloat.',
    heroSummary:
      'Zill Bill gives independent cafés a clean touch counter till for rapid beverage modifiers, hold/recall tabs, customer udhaar, and exact shift cash control—without cluttering screens with unused menus.',
    heroAssetId: 'J02',
    secondaryAssetId: '16',
    challenges: [
      {
        title: 'Bloated legacy POS screens slow down baristas',
        detail: 'Coffee bars do not need banquet calendars or 15 unused tabs blocking espresso and pastry buttons during the morning rush.',
      },
      {
        title: 'Complex drink modifiers get missed',
        detail: 'Milk alternatives, sweetness levels, ice preferences, and extra shots need structured 1-tap modifier groups instead of handwritten cups.',
      },
      {
        title: 'Shift handover discrepancies across part-time baristas',
        detail: 'Without sequential shift floats and blind Z counts, small daily register variances compound unnoticed.',
      },
    ],
    recommendedProducts: ['pos', 'pay', 'insights'],
    recommendedModules: ['CORE-01', 'CORE-02', 'CORE-03', 'M-05', 'P-04', 'P-05'],
    workflowSteps: [
      { step: '01', surface: 'POS Counter Till', detail: 'Barista selects latte + oat milk + extra shot in three taps and prints a clean thermal drink slip or routes to a compact bar KDS.' },
      { step: '02', surface: 'Multi-Tender Checkout', detail: 'Accept cash with instant change math, record external card slips, or connect JazzCash and Easypaisa merchant accounts.' },
      { step: '03', surface: 'Regulars & Udhaar', detail: 'Track neighborhood office regulars with credit-capped udhaar accounts and 1-click due collection.' },
      { step: '04', surface: 'Blind Close-Z', detail: 'Evening barista counts drawer denominations blind and locks the shift straight into daily double-entry sales books.' },
    ],
    modularGuidance:
      'Cafés run cleanly on Starter Core alone, optionally adding Combos & Happy Hour, Recipe Stock Tracking, or QR Counter Ordering whenever needed.',
    faqs: [
      {
        question: 'Do we have to see table floor plans if we only run counter service?',
        answer: 'No. Zill Bill hides inactive modules completely, keeping your barista screen focused strictly on counter ordering and shift control.',
      },
      {
        question: 'Can we run Happy Hour pastry and coffee bundles?',
        answer: 'Yes. The Combos & Deals module unlocks time-scheduled Happy Hour pricing and fixed combo bundles while deducting each bundled item cleanly.',
      },
    ],
  },
  {
    slug: 'quick-service',
    name: 'Quick-Service Restaurants (QSR)',
    shortName: 'Quick-Service',
    tagline: 'High-throughput counter billing, combos, and synchronized kitchen expo.',
    heroHeadline: 'Keep counter lines moving and kitchen stations locked in rhythm.',
    heroSummary:
      'Built for burger joints, fried chicken counters, and fast-casual brands where every second at the till and every missing dip in a takeaway bag affects repeat business.',
    heroAssetId: '01',
    secondaryAssetId: 'J05',
    challenges: [
      {
        title: 'Queue bottlenecks during lunch and weekend peaks',
        detail: 'Multi-item family deals with drink and side swaps slow down cashiers when POS combo rules are rigid.',
      },
      {
        title: 'Cold fries waiting on burgers or chicken',
        detail: 'Without prep-time synchronization, quick fryer items sit under heat lamps while longer grill items finish.',
      },
      {
        title: 'Missing drinks, sauces, and cutlery in packed bags',
        detail: 'High-volume takeaway and delivery bagging errors generate refunds and negative reviews.',
      },
    ],
    recommendedProducts: ['pos', 'kitchen', 'pay', 'connect'],
    recommendedModules: ['M-01', 'M-05', 'M-04', 'M-10', 'M-13', 'P-01'],
    workflowSteps: [
      { step: '01', surface: 'POS Till & Combos', detail: 'Cashier rings up a Family Deal with side swaps, applies optional promo discounts, and accepts fast cash or digital payment.' },
      { step: '02', surface: 'Prep-Synced KDS', detail: 'Grill receives burgers immediately while Fryer delays masala fries by prep differential; All-Day bar tracks total burgers and fries across all orders.' },
      { step: '03', surface: 'Expo & Handover', detail: 'Expeditor verifies order completeness and bumps the ticket for counter pickup or delivery rider handover.' },
      { step: '04', surface: 'Recipe Depletion', detail: 'Every burger patty, bun, drink, and packaging box deducts automatically with Recipe Inventory active.' },
    ],
    modularGuidance:
      'Pair Zill Bill Core with Kitchen Display System and Combos & Deals first. Expand into Aggregator Hub, Branded Direct Storefront, and Digital Menu Boards as volume scales.',
    faqs: [
      {
        question: 'Does the KDS show total counts of burgers or fries needed across all active orders?',
        answer: 'Yes. The All-Day production counter at the top of Zill Bill Kitchen aggregates active item totals across queued tickets so line cooks batch-prepare accurately.',
      },
      {
        question: 'Can we keep serving counter customers if Wi-Fi drops during lunch rush?',
        answer: 'Yes. Counter terminals connected to the Local Edge Bridge continue taking cash orders and printing or routing locally until connectivity returns.',
      },
    ],
  },
  {
    slug: 'fine-dining',
    name: 'Fine Dining',
    shortName: 'Fine Dining',
    tagline: 'Unobtrusive table-side hospitality, course pacing, and precise check splitting.',
    heroHeadline: 'Orchestrate courses, modifiers, and table service with quiet precision.',
    heroSummary:
      'Give floor captains and chefs complete control over seating reservations, multi-course Hold/Fire timing, nuanced guest modifiers, and refined seat-by-seat settlement.',
    heroAssetId: 'J09',
    secondaryAssetId: '06b',
    challenges: [
      {
        title: 'Poor course pacing breaks the dining experience',
        detail: 'Mains arriving while guests are still enjoying appetizers force awkward kitchen holds or rushed service.',
      },
      {
        title: 'Reservation overlaps and table status ambiguity',
        detail: 'Hosts need instant visibility into which tables are billed, turning over, or reserved for upcoming seatings.',
      },
      {
        title: 'Complex guest preferences and split corporate checks',
        detail: 'Dietary notes, spice preferences, and per-seat billing require clear communication from table to pass to receipt.',
      },
    ],
    recommendedProducts: ['connect', 'kitchen', 'pay', 'insights'],
    recommendedModules: ['M-02', 'M-01', 'M-03', 'M-04', 'M-07', 'M-08'],
    workflowSteps: [
      { step: '01', surface: 'Floor & Reservations', detail: 'Host checks reservation overlap status and seats guests at Table 08.' },
      { step: '02', surface: 'Waiter Course Control', detail: 'Waiter enters starters to Fire Now and holds mains with specific guest modifiers until table clearance.' },
      { step: '03', surface: 'Kitchen Pass Sync', detail: 'When the waiter taps Fire Mains, Grill and Sides stations synchronize plating and alert the waiter upon completion.' },
      { step: '04', surface: 'Seat & Item Splitting', detail: 'Guests settle via seat-based or item-based splits with exact per-guest tax breakdowns.' },
    ],
    modularGuidance:
      'Combine Zill Bill Core with Dine-In Floor & Waiter App, Kitchen Display System, and Advanced Check Splitting, adding Recipe Costing and Corporate Khata for VIP corporate hospitality.',
    faqs: [
      {
        question: 'Can waiters hold the main course while firing starters and drinks immediately?',
        answer: 'Yes. The Waiter App course timing controls let staff mark Starters and Drinks to Fire Now while keeping Mains on Hold until the table is ready.',
      },
      {
        question: 'Does Zill Bill support splitting a single table across multiple payment methods and guests?',
        answer: 'Yes. Advanced Check Splitting supports splitting bills by item (including fractional quantities), by seat number, or by equal N-way shares with independent payment methods per guest.',
      },
    ],
  },
  {
    slug: 'cloud-kitchens',
    name: 'Cloud & Dark Kitchens',
    shortName: 'Cloud Kitchens',
    tagline: 'Unified delivery order intake, dark-mode production, and multi-brand control.',
    heroHeadline: 'Consolidate delivery channels and kitchen output without tablet chaos.',
    heroSummary:
      'Replace rows of ringing delivery tablets with a unified omnichannel order queue, station-routed KDS, instant sold-out sync across channels, and multi-brand virtual kitchen management.',
    heroAssetId: '14',
    secondaryAssetId: '10',
    challenges: [
      {
        title: 'Tablet wall chaos and manual re-keying errors',
        detail: 'Copying orders from delivery apps into a counter POS wastes staff minutes and introduces modifier mistakes.',
      },
      {
        title: 'Cancellations caused by delayed out-of-stock updates',
        detail: 'When a popular biryani or burger sells out, failing to pause it across channels creates angry customers and platform penalties.',
      },
      {
        title: 'Managing multiple virtual brands from one kitchen',
        detail: 'Operators running several delivery brands from shared fryers and inventory struggle to separate receipts, tax profiles, and brand P&L.',
      },
    ],
    recommendedProducts: ['kitchen', 'connect', 'insights', 'pos'],
    recommendedModules: ['M-01', 'P-08', 'M-10', 'M-11', 'M-06', 'M-04', 'E-04'],
    workflowSteps: [
      { step: '01', surface: 'Omnichannel Queue', detail: 'Orders from direct webstore, phone dispatch, and connected delivery platforms like Foodpanda flow into one unified intake screen.' },
      { step: '02', surface: 'KDS & Rider Hold', detail: 'Kitchen stations cook by prep time while Expo holds handover packing until rider arrival confirmation.' },
      { step: '03', surface: 'One-Click 86 Sync', detail: 'Marking an item sold out pauses availability across counter and connected digital channels simultaneously.' },
      { step: '04', surface: 'Brand & Commission ERP', detail: 'Platform commissions and ingredient depletion reconcile cleanly inside Zill Bill Finance.' },
    ],
    modularGuidance:
      'Deploy Zill Bill Core with Kitchen Display System, Foodpanda Connector, and Recipe Inventory, and add Aggregator Hub, Branded Direct Storefront, Rider Dispatch, and Dark Kitchen Multi-Brand to run multiple brands from one line.',
    faqs: [
      {
        question: 'Can we run multiple virtual brands from a single kitchen and inventory pool?',
        answer: 'Yes. Dark Kitchen Multi-Brand separates menus, branded receipts, tax profiles, and P&L per virtual brand while sharing your KDS stations and ingredient stock.',
      },
      {
        question: 'Can we convert aggregator buyers into direct commission-free orders?',
        answer: 'Yes. Our Branded Direct Ordering Storefront paired with Sendqon WhatsApp helps you capture repeat guests directly with zero per-order marketplace commissions.',
      },
    ],
  },
  {
    slug: 'bakeries',
    name: 'Bakeries & Dessert Shops',
    shortName: 'Bakeries',
    tagline: 'Barcode retail speed, batch recipe costing, and clean wastage tracking.',
    heroHeadline: 'Pair fast retail counter billing with honest ingredient and wastage control.',
    heroSummary:
      'Handle packed pastries via barcode scan, custom cake counter tickets, daily cash shifts, and transparent ingredient wastage logging without wrestling with complex dine-in menus.',
    heroAssetId: '07',
    secondaryAssetId: '17',
    challenges: [
      {
        title: 'Mixing packaged barcode goods with freshly plated desserts',
        detail: 'Counters need instant barcode scanning for boxed items alongside touch modifiers for warm desserts and beverages.',
      },
      {
        title: 'End-of-day perishable spoilage goes untracked',
        detail: 'Unsold pastries and damaged stock distort food-cost percentages when not logged separately from sales COGS.',
      },
      {
        title: 'Tight shift cash control across multiple cashiers',
        detail: 'High cash transaction counts require structured opening floats and blind denomination closeouts.',
      },
    ],
    recommendedProducts: ['pos', 'insights', 'pay'],
    recommendedModules: ['CORE-02', 'CORE-03', 'M-04', 'M-05', 'P-04', 'P-05'],
    workflowSteps: [
      { step: '01', surface: 'POS Barcode & Touch Till', detail: 'Scan packaged boxes via persistent barcode search and tap fresh counter desserts in the same basket.' },
      { step: '02', surface: 'Multi-Tender Checkout', detail: 'Process rapid cash change, card recordings, and wallet tenders with thermal receipt printing.' },
      { step: '03', surface: 'Recipe & Wastage Control', detail: 'Log end-of-day spoilage with manager PIN approval to dedicated wastage accounts separate from COGS.' },
      { step: '04', surface: 'Blind Close-Z', detail: 'Cashier submits physical note counts blind; ledger posts balanced sales and cash clearing journals.' },
    ],
    modularGuidance:
      'Zill Bill Core covers barcode billing, modifiers, and blind Close-Z out of the box. Add Recipe Inventory & Wastage and Gift/Combo Boxes as SKUs grow.',
    faqs: [
      {
        question: 'Does Zill Bill POS support standard USB barcode scanners for boxed bakery items?',
        answer: 'Yes. Zill Bill POS includes persistent barcode search compatible with standard HID USB and Bluetooth barcode scanners alongside touch menu tiles.',
      },
      {
        question: 'Are wastage and staff meals kept separate from regular recipe COGS?',
        answer: 'Yes. Manager-approved wastage, spoilage, and staff meal adjustments post to dedicated expense accounts rather than skewing recipe COGS.',
      },
    ],
  },
  {
    slug: 'food-courts',
    name: 'Food Courts & Kiosks',
    shortName: 'Food Courts',
    tagline: 'Compact footprint, token speed, and offline LAN resilience in busy malls.',
    heroHeadline: 'Keep kiosk lines moving—even when mall Wi-Fi drops.',
    heroSummary:
      'Designed for tight kiosk counters where hardware footprint is minimal, peak throughput is intense, and shared mall connectivity cannot be trusted during weekend rushes.',
    heroAssetId: '18',
    secondaryAssetId: 'J01',
    challenges: [
      {
        title: 'Unreliable shared mall internet connections',
        detail: 'Cloud-only browser POS tools freeze the queue whenever shopping-center fiber or 4G drops.',
      },
      {
        title: 'Tiny counter space with zero room for bulky towers',
        detail: 'Kiosks need a clean tablet or compact all-in-one touchscreen paired with a single 80mm thermal printer.',
      },
      {
        title: 'Fast token handoff to compact back-line kitchens',
        detail: 'Customers wait right in front of the stall and expect accurate order-ready callouts.',
      },
    ],
    recommendedProducts: ['pos', 'kitchen', 'pay'],
    recommendedModules: ['CORE-03', 'CORE-05', 'M-01', 'M-05', 'M-13'],
    workflowSteps: [
      { step: '01', surface: 'Compact Counter POS', detail: 'Take orders on a single touchscreen or tablet with combo shortcuts and sequential token printing.' },
      { step: '02', surface: 'Local Edge Bridge', detail: 'If mall internet drops, transactions queue in local sequence order and replay cleanly on reconnect.' },
      { step: '03', surface: 'Compact KDS Screen', detail: 'Back-line cooks bump ready orders immediately, syncing cleanly with counter handover.' },
      { step: '04', surface: 'Shift & Owner Visibility', detail: 'Remote owners review shift closures and cash totals from Owner Pulse without visiting every mall kiosk daily.' },
    ],
    modularGuidance:
      'Run Zill Bill Core with Local Edge Bridge for single-counter kiosks, adding Kitchen Display System and Combos & Deals. Multi-counter booths can add Multi-Terminal LAN Mesh for automatic peer-to-peer failover.',
    faqs: [
      {
        question: 'Can we process online wallet payments when the kiosk is offline?',
        answer: 'Online-only digital wallets fail closed while offline to prevent unverified settlement, while cashiers continue settling cash or recording verified manual fallback references.',
      },
      {
        question: 'Does a food court kiosk need a separate server rack?',
        answer: 'No. Single-terminal kiosks run lightweight counter hardware with Local Edge Bridge software rather than bulky server infrastructure.',
      },
    ],
  },
  {
    slug: 'chains',
    name: 'Chains & Franchises',
    shortName: 'Chains & Franchises',
    tagline: 'Multi-branch governance, standardized recipes, and enterprise ERP.',
    heroHeadline: 'Operate every branch from one system without losing local speed.',
    heroSummary:
      'Enforce branch price overrides, centralized menu architecture, live multi-location executive comparisons, central kitchen transfers, and automated franchise royalties.',
    heroAssetId: '15',
    secondaryAssetId: 'J06',
    challenges: [
      {
        title: 'Inconsistent reporting formats across branches',
        detail: 'Consolidating separate local POS databases into weekly spreadsheets delays leadership decisions and hides branch leakage.',
      },
      {
        title: 'Unmonitored voids, discounts, and cash variances across cities',
        detail: 'Regional managers need automated exception alerts instead of manually auditing thousands of receipts.',
      },
      {
        title: 'Commissary dispatch and franchise royalty accounting',
        detail: 'Growing brands outgrow manual Excel dispatch sheets and ad-hoc monthly royalty calculations.',
      },
    ],
    recommendedProducts: ['insights', 'pos', 'kitchen', 'pay', 'connect'],
    recommendedModules: ['M-01', 'M-02', 'M-04', 'M-08', 'M-12', 'E-02', 'E-03', 'E-08'],
    workflowSteps: [
      { step: '01', surface: 'Central Administration', detail: 'Define base menus, recipe BOMs, role permissions, and branch-specific price overrides from one workspace.' },
      { step: '02', surface: 'Branch POS & KDS', detail: 'Each branch runs fast local operations with regional fiscal connectors (PRA, FBR, SRB, KPRA, BRA).' },
      { step: '03', surface: 'Owner Pulse & Audit Log', detail: 'Leadership receives real-time sales comparisons and exception flags for high-value voids or repeated drawer opens.' },
      { step: '04', surface: 'Central Kitchen & Royalties', detail: 'Coordinate Central Kitchen requisitions and GRNs alongside automated Franchise Royalty accounting as your chain expands.' },
    ],
    modularGuidance:
      'Multi-branch operators typically deploy Scale bundles across branches paired with Enterprise modules for Central Kitchen, Franchise Royalty, and Multi-Terminal LAN Mesh.',
    faqs: [
      {
        question: 'Can different branches have different menu prices or provincial tax rules?',
        answer: 'Yes. Zill Bill supports branch-level price overrides and configures fiscal connectors independently per branch and till.',
      },
      {
        question: 'How is data isolated between franchises or distinct legal entities?',
        answer: 'Every workspace enforces strict database-level tenant isolation with role-based permissions and complete audit logging.',
      },
    ],
  },
  {
    slug: 'catering',
    name: 'Catering & Banquets',
    shortName: 'Catering',
    tagline: 'Bulk recipe costing, corporate accounts, and structured event management.',
    heroHeadline: 'Bring structured financial and recipe discipline to event hospitality.',
    heroSummary:
      'Manage bulk ingredient recipes, corporate client receivables, multi-tender installment tracking, and per-head banquet bookings in one unified system.',
    heroAssetId: '12',
    secondaryAssetId: '07',
    challenges: [
      {
        title: 'Estimating bulk raw materials for 300-guest events',
        detail: 'Manual ingredient calculations lead to expensive last-minute market runs or excessive kitchen wastage.',
      },
      {
        title: 'Tracking advance tokens, installments, and corporate balances',
        detail: 'Event payments arrive in stages and require clear audit trails tied to double-entry accounting.',
      },
      {
        title: 'Coordinating banquet staff rosters and kitchen prep',
        detail: 'Large off-site and hall functions require clear shift scheduling and payroll advance tracking.',
      },
    ],
    recommendedProducts: ['insights', 'pay', 'pos'],
    recommendedModules: ['CORE-04', 'CORE-05', 'M-04', 'M-07', 'M-12', 'E-05'],
    workflowSteps: [
      { step: '01', surface: 'Menu & Recipe Costing', detail: 'Structure per-dish ingredient recipes to calculate accurate raw-material needs and food-cost margins.' },
      { step: '02', surface: 'Corporate Khata & Ledger', detail: 'Track corporate client receivables, advances, and settlements cleanly against balanced ledger accounts.' },
      { step: '03', surface: 'Workforce & Advances', detail: 'Schedule event crews and log peshgi cash advances transparently.' },
      { step: '04', surface: 'Event Booking & Forecasting', detail: 'Manage per-head banquet calendars, token and installment receipts, and automated bulk ingredient forecasting sheets.' },
    ],
    modularGuidance:
      'Combine Zill Bill Core and Recipe Inventory with Corporate Khata, Staff Roster & Payroll, and Event Catering & Banquet for end-to-end event control.',
    faqs: [
      {
        question: 'How does Zill Bill track advance tokens and milestone event payments?',
        answer: 'Advance tokens and installment receipts post directly to dedicated ledger accounts linked to the event booking, keeping outstanding balances accurate through final settlement.',
      },
      {
        question: 'Can we record cash market purchases for fresh event produce?',
        answer: 'Yes. The Quick Mandi purchasing workflow is built specifically for fresh produce and meat runs without formal vendor invoices.',
      },
    ],
  },
];

export const SOLUTION_MAP: Record<string, IndustrySolution> = Object.fromEntries(
  INDUSTRY_SOLUTIONS.map((s) => [s.slug, s])
);

export const ROLE_PROFILES: RoleProfile[] = [
  {
    id: 'owners',
    role: 'Restaurant Owners',
    surface: 'Admin Portal · Operqon · Owner Pulse',
    headline: 'Control margins, modules, and risk from anywhere.',
    summary: 'Approve menu pricing, toggle only the modules your restaurant needs, monitor live branch sales, and receive anti-fraud alerts on voids or drawer opens.',
    keyJobs: ['Operqon module toggles & guided plugin setup', 'Balanced Close-Z P&L and COGS visibility', 'Owner Pulse risk & exception digests'],
    assetId: '08a',
    targetPath: '/products/insights',
  },
  {
    id: 'managers',
    role: 'Shift Managers',
    surface: 'Admin + Counter Till',
    headline: 'Approve exceptions cleanly and close shifts with confidence.',
    summary: 'Authorize voids, discount overrides, wastage logs, and peshgi advances with auditable approvals, then review blind Close-Z variances and cash events.',
    keyJobs: ['Manager-PIN approval workflows', 'Blind Close-Z variance verification', 'Rider COD & petty-cash reconciliation'],
    assetId: '02',
    targetPath: '/products/pos',
  },
  {
    id: 'cashiers',
    role: 'Cashiers',
    surface: 'Daylight POS Till',
    headline: 'Fast, glare-free billing with zero screen clutter.',
    summary: 'Open sequential shifts with verified cash floats, ring up orders with clear modifiers, settle split tenders, and complete blind denomination counts at shift end.',
    keyJobs: ['High-speed counter ordering & hold/recall', 'Multi-tender checkout & change math', 'Blind Close-Z cash denomination entry'],
    assetId: '01',
    targetPath: '/products/pos',
  },
  {
    id: 'waiters',
    role: 'Waiters & Hostesses',
    surface: 'Waiter App · Floor Plan',
    headline: 'Stay on the floor instead of queuing at a shared till.',
    summary: 'Manage live tables, fire courses cleanly, approve guest QR table sessions in one tap, receive Food Ready alerts, and handle table-side checkout.',
    keyJobs: ['Live table status & transfers', 'Course Hold/Fire & bilingual kitchen notes', 'One-tap QR session approval & ready alerts'],
    assetId: '05a',
    targetPath: '/products/connect',
  },
  {
    id: 'kitchen',
    role: 'Kitchen & Expo Teams',
    surface: 'Dark-Mode KDS & Printers',
    headline: 'Clear station tickets built for heat, steam, and peak pressure.',
    summary: 'Cook from prep-synced dark-mode station boards with All-Day production counters, color-coded timers, clear modifiers, and expo verification.',
    keyJobs: ['Station routing (Grill, Tandoor, Fryer, Drinks, Expo)', 'Prep-Time Sync & All-Day production counts', '5-second bump undo & expo handover checks'],
    assetId: '03',
    targetPath: '/products/kitchen',
  },
  {
    id: 'finance',
    role: 'Finance & Accounting Teams',
    surface: 'Finance ERP & Ledger',
    headline: 'Balanced double-entry journals tied directly to every tender.',
    summary: 'Eliminate manual end-of-day re-entry with server-computed minor-unit totals, tender clearing accounts, fiscal audit trails, and Corporate Khata receivables.',
    keyJobs: ['Automated balanced Close-Z journals', 'Cash, external card & wallet clearing reconciliation', 'Recipe COGS, wastage & Mandi expense separation'],
    assetId: '12',
    targetPath: '/products/pay',
  },
  {
    id: 'multi-location',
    role: 'Multi-Location Operators',
    surface: 'Enterprise Command Center',
    headline: 'Standardize across cities while keeping branches resilient.',
    summary: 'Compare branch sales and food costs in one executive view while managing central kitchen transfers, franchise royalties, and multi-terminal LAN mesh continuity.',
    keyJobs: ['Cross-branch revenue & order channel comparison', 'Strict tenant & branch data isolation', 'Central kitchen & franchise royalty control'],
    assetId: '15',
    targetPath: '/enterprise',
  },
];
