export const ZILLBILL_IMAGES = {
  heroCounter: '/src/assets/images/hero_zillbill_counter_1797241434680.jpg',
  kitchenPass: '/src/assets/images/product_zillbill_kitchen_1797241439699.jpg',
  diningRoom: '/src/assets/images/product_zillbill_dining_1797241444717.jpg',
  hardwareSuite: '/src/assets/images/product_zillbill_hardware_1797241434771.jpg',
} as const;

export interface SubProductContent {
  slug: 'pos' | 'kitchen' | 'connect' | 'pay' | 'insights';
  name: string;
  shortName: string;
  roleLabel: string;
  headline: string;
  summary: string;
  description: string;
  image: string;
  imageAlt: string;
  capabilities: { title: string; detail: string }[];
  workflowSteps: { step: string; title: string; detail: string }[];
  planAvailability: string;
  launcherNote: string;
}

export const SUB_PRODUCTS: SubProductContent[] = [
  {
    slug: 'pos',
    name: 'Zill Bill POS',
    shortName: 'POS',
    roleLabel: 'Cashier & Front Counter',
    headline: 'Counter billing built for busy restaurant shifts.',
    summary: 'Order entry, modifiers, table checks, and shift closeout in one calm workspace.',
    description:
      'Zill Bill POS brings counter orders, dine-in tables, takeaway tickets, and menu items together under a single restaurant subdomain. Staff sign in with a dedicated 4–6 digit PIN without sharing owner credentials.',
    image: ZILLBILL_IMAGES.heroCounter,
    imageAlt: 'Modern restaurant front counter equipped with a matte-black POS terminal',
    capabilities: [
      {
        title: 'Menu & modifier structure',
        detail: 'Configure your branch menu items and integer-paisa pricing during onboarding so front-of-house staff start immediately.',
      },
      {
        title: 'Dedicated staff PIN access',
        detail: 'Separate owner dashboard authentication from floor terminal sessions using your restaurant staff PIN.',
      },
      {
        title: 'Multi-channel order foundation',
        detail: 'Organize dine-in tables, takeaway tickets, and counter billing through one consistent catalog.',
      },
      {
        title: 'Shift accountability',
        detail: 'Designed around clear shift boundaries and clean daily settlement records.',
      },
    ],
    workflowSteps: [
      { step: '01', title: 'Configure menu & tables', detail: 'Set your branch name, table count, and starter items once in onboarding.' },
      { step: '02', title: 'Open tenant POS surface', detail: 'Launch https://<slug>.zillbill.com/pos from your Customer Dashboard.' },
      { step: '03', title: 'Unlock with staff PIN', detail: 'Cashiers verify with a 4–6 digit PIN scoped strictly to your restaurant tenant.' },
    ],
    planAvailability: 'Included in Starter, Growth, and Pro plans.',
    launcherNote: 'Today, opening /pos on your tenant subdomain loads the dedicated Cashier POS entry and launcher page while full live POS runtime wiring is completed.',
  },
  {
    slug: 'kitchen',
    name: 'Zill Bill Kitchen',
    shortName: 'Kitchen',
    roleLabel: 'Chef & Kitchen Pass',
    headline: 'Clear station routing for every ticket on the pass.',
    summary: 'Structured kitchen display workflows designed to reduce verbal callouts and missed items.',
    description:
      'Zill Bill Kitchen connects front-of-house ordering directly to the kitchen pass. Chefs and expeditors work from a dedicated kitchen surface on your restaurant subdomain rather than tangled paper dockets.',
    image: ZILLBILL_IMAGES.kitchenPass,
    imageAlt: 'Chef plating dishes beneath a mounted kitchen display screen in a restaurant kitchen',
    capabilities: [
      {
        title: 'Dedicated kitchen role surface',
        detail: 'Isolate the kitchen view at /kitchen so line cooks see only what belongs on the pass.',
      },
      {
        title: 'Consistent order numbering',
        detail: 'Keep table numbers, order types, and item notes aligned between counter and kitchen.',
      },
      {
        title: 'Built for heat and speed',
        detail: 'High-contrast typography and 44px+ touch targets designed for mounted kitchen tablets and screens.',
      },
      {
        title: 'Unified with POS & Connect',
        detail: 'Shares the exact same restaurant catalog and tenant configuration as Zill Bill POS and Connect.',
      },
    ],
    workflowSteps: [
      { step: '01', title: 'Mount kitchen display', detail: 'Open your restaurant subdomain on a tablet or screen above the kitchen pass.' },
      { step: '02', title: 'Launch Kitchen surface', detail: 'Navigate to https://<slug>.zillbill.com/kitchen from the app launcher.' },
      { step: '03', title: 'Verify with staff PIN', detail: 'Authenticate kitchen staff cleanly without exposing owner billing settings.' },
    ],
    planAvailability: 'Included in Growth and Pro plans.',
    launcherNote: 'Today, opening /kitchen on your tenant subdomain loads the Chef/Kitchen KDS entry and launcher page while full live KDS runtime wiring is completed.',
  },
  {
    slug: 'connect',
    name: 'Zill Bill Connect',
    shortName: 'Connect',
    roleLabel: 'Waiter & Floor Service',
    headline: 'Keep dining room service in lockstep with the kitchen.',
    summary: 'Mobile-friendly tableside coordination for servers moving across the floor.',
    description:
      'Zill Bill Connect gives waiters and floor captains a dedicated mobile surface tailored to table counts configured during setup, cutting down trips back to a fixed counter terminal.',
    image: ZILLBILL_IMAGES.diningRoom,
    imageAlt: 'Restaurant server holding a slim matte-black tablet at a wooden dining table',
    capabilities: [
      {
        title: 'Tableside mobile ergonomics',
        detail: 'Responsive 320px+ layout with 44px touch targets built for one-handed service on handheld tablets or phones.',
      },
      {
        title: 'Floor table structure',
        detail: 'Mirrors the table count provisioned for your branch so every server works from the same map.',
      },
      {
        title: 'Role-scoped access',
        detail: 'Waiters open /waiter directly using the restaurant staff PIN without accessing owner financials.',
      },
      {
        title: 'Optional Sendqon messaging link',
        detail: 'Pair with Sendqon (billed separately on sendqon.rektrs.com) when you want automated WhatsApp guest updates.',
      },
    ],
    workflowSteps: [
      { step: '01', title: 'Set branch table count', detail: 'Define your dining room tables during one-time workspace setup.' },
      { step: '02', title: 'Share the Connect link', detail: 'Copy https://<slug>.zillbill.com/waiter directly from your Customer Dashboard.' },
      { step: '03', title: 'Start floor service', detail: 'Servers unlock the Waiter Connect surface with your branch staff PIN.' },
    ],
    planAvailability: 'Included in Growth and Pro plans.',
    launcherNote: 'Today, opening /waiter on your tenant subdomain loads the Waiter Connect entry and launcher page while full live tableside wiring is completed.',
  },
  {
    slug: 'pay',
    name: 'Zill Bill Pay',
    shortName: 'Pay',
    roleLabel: 'Settlement & Tenders',
    headline: 'Clean settlement records in exact integer paisa.',
    summary: 'Structured cash and digital tender tracking with transparent receipt workflows.',
    description:
      'Zill Bill Pay handles checkout and tender tracking with integer-paisa accuracy from the ground up — avoiding rounding drift across cash, card, and split bills.',
    image: ZILLBILL_IMAGES.hardwareSuite,
    imageAlt: 'Countertop POS terminal, compact thermal printer, and contactless card reader on limestone',
    capabilities: [
      {
        title: 'Exact integer-paisa arithmetic',
        detail: 'Every item price, subscription total, and invoice amount is stored in integer paisa and formatted cleanly in PKR.',
      },
      {
        title: 'Dedicated Payments surface',
        detail: 'Access checkout and tender workflows directly at /pay on your restaurant subdomain.',
      },
      {
        title: 'Transparent subscription billing',
        detail: 'Launch first with a 3-day free trial; initial invoices are created unpaid and verified via offline/bank transfer.',
      },
      {
        title: 'Starter-ready from day one',
        detail: 'Included on every Zill Bill plan, starting with Starter at Rs 6,000/month.',
      },
    ],
    workflowSteps: [
      { step: '01', title: 'Select Starter, Growth, or Pro', detail: 'Zill Bill Pay is included on every plan from day one.' },
      { step: '02', title: 'Open Payments surface', detail: 'Launch https://<slug>.zillbill.com/pay from your Customer Dashboard.' },
      { step: '03', title: 'Track tenders cleanly', detail: 'Keep cash and digital settlement totals structured by shift.' },
    ],
    planAvailability: 'Included in Starter, Growth, and Pro plans.',
    launcherNote: 'Today, opening /pay on your tenant subdomain loads the Payments Pay entry and launcher page. Online subscription payment gateways (such as PayFast) are not active yet; invoices are verified via bank transfer.',
  },
  {
    slug: 'insights',
    name: 'Zill Bill Insights',
    shortName: 'Insights',
    roleLabel: 'Owner & Multi-Branch Overview',
    headline: 'Clear operational visibility without spreadsheet busywork.',
    summary: 'Owner-focused oversight across menus, shifts, and up to three branches on Pro.',
    description:
      'Zill Bill Insights gives owners and general managers a calm view of branch readiness, subscription status, and multi-branch performance through the dedicated /owner surface and Customer Dashboard.',
    image: ZILLBILL_IMAGES.heroCounter,
    imageAlt: 'Restaurant workspace counter illustrating calm operational oversight',
    capabilities: [
      {
        title: 'Single-screen owner workspace',
        detail: 'Review plan status, trial days remaining, invoice status, and all five operational launchers in one place.',
      },
      {
        title: 'Dedicated Owner surface',
        detail: 'Open https://<slug>.zillbill.com/owner for branch-level management views.',
      },
      {
        title: 'Multi-branch scale on Pro',
        detail: 'Manage up to 3 branches with advanced Insights and priority support on the Pro plan.',
      },
      {
        title: 'Zero invented vanity metrics',
        detail: 'Designed around real operational figures formatted in crisp tabular numerals.',
      },
    ],
    workflowSteps: [
      { step: '01', title: 'Sign in via Keycloak', detail: 'Authenticated owners return straight to their Customer Dashboard.' },
      { step: '02', title: 'Monitor subscription & branches', detail: 'Check plan coverage, trial days remaining, and latest invoice state at a glance.' },
      { step: '03', title: 'Open Owner Insights', detail: 'Launch https://<slug>.zillbill.com/owner whenever you need branch oversight.' },
    ],
    planAvailability: 'Included in Growth and Pro plans (advanced multi-branch Insights in Pro).',
    launcherNote: 'Today, opening /owner on your tenant subdomain loads the Owner Insights entry and launcher page while full live reporting wiring is completed.',
  },
];

export interface SolutionContent {
  slug: string;
  name: string;
  tagline: string;
  summary: string;
  challenges: string[];
  howZillBillHelps: { title: string; detail: string }[];
  recommendedPlan: 'starter' | 'growth' | 'pro';
  productsUsed: string[];
}

export const SOLUTIONS: SolutionContent[] = [
  {
    slug: 'dine-in',
    name: 'Dine-In Restaurants',
    tagline: 'Coordinated floor service from welcome to final check.',
    summary: 'Unite counter POS, tableside Waiter Connect, and Kitchen display routing across your entire dining room.',
    challenges: [
      'Handwritten order pads creating kitchen delays and missed modifiers.',
      'Front counter bottlenecks when servers queue to punch in table additions.',
      'Shared owner logins on floor devices exposing financial settings.',
    ],
    howZillBillHelps: [
      { title: 'Table-aware setup from day one', detail: 'Configure your branch table count during initial onboarding so floor and counter stay aligned.' },
      { title: 'Dedicated Waiter & Kitchen surfaces', detail: 'Each role opens its own subdomain route (/waiter, /kitchen, /pos) with staff PIN entry.' },
      { title: 'All five products under Growth', detail: 'Run POS, Kitchen, Connect, Pay, and Insights for one flat monthly price with unlimited staff users.' },
    ],
    recommendedPlan: 'growth',
    productsUsed: ['Zill Bill POS', 'Zill Bill Kitchen', 'Zill Bill Connect', 'Zill Bill Pay', 'Zill Bill Insights'],
  },
  {
    slug: 'quick-service',
    name: 'Quick Service & Takeaways',
    tagline: 'Fast counter billing without bloated software.',
    summary: 'Start lean with Zill Bill POS and Zill Bill Pay at the counter, and add Kitchen display when ticket volume grows.',
    challenges: [
      'Per-seat software fees punishing teams with rotating cashier shifts.',
      'Cluttered screens slowing down peak lunch and dinner rushes.',
      'Long multi-week onboarding cycles before taking the first order.',
    ],
    howZillBillHelps: [
      { title: 'Unlimited staff users on every plan', detail: 'Add cashiers across morning and evening shifts without extra per-user charges.' },
      { title: 'Launch in minutes, pay after trial', detail: 'Start a 3-day free trial and configure your branch menu and staff PIN in a single guided wizard.' },
      { title: 'Starter tier built for lean counters', detail: 'POS + Pay + basic reports at Rs 6,000/month for single-branch quick-service operations.' },
    ],
    recommendedPlan: 'starter',
    productsUsed: ['Zill Bill POS', 'Zill Bill Pay'],
  },
  {
    slug: 'cafes-bakeries',
    name: 'Cafes & Bakeries',
    tagline: 'Calm front-counter speed with clean daily settlement.',
    summary: 'Keep espresso bar, pastry counter, and dine-in seating organized on one straightforward system.',
    challenges: [
      'High-frequency small tickets making manual end-of-day cash reconciliation error-prone.',
      'Switching between separate billing and kitchen ticketing apps.',
      'Needing reliable tablet-friendly screens on compact counters.',
    ],
    howZillBillHelps: [
      { title: 'Compact, touch-first design', detail: 'Clean 44px touch targets designed to run smoothly on tablets and modern browsers.' },
      { title: 'Exact paisa pricing', detail: 'Menu items and totals stay accurate to the integer paisa across every ticket.' },
      { title: 'Optional Growth upgrade anytime', detail: 'Start with POS + Pay on Starter or unlock Kitchen, Connect, and Insights on Growth.' },
    ],
    recommendedPlan: 'starter',
    productsUsed: ['Zill Bill POS', 'Zill Bill Pay', 'Zill Bill Kitchen'],
  },
  {
    slug: 'cloud-kitchens',
    name: 'Cloud Kitchens',
    tagline: 'Structured prep stations and dispatch visibility.',
    summary: 'Focus your team on prep accuracy with dedicated Kitchen and POS surfaces built for high-throughput order queues.',
    challenges: [
      'Paper dockets getting lost near fryers and packaging benches.',
      'Lack of separation between kitchen staff screens and owner configuration.',
      'Disjointed tools inflating monthly software overhead.',
    ],
    howZillBillHelps: [
      { title: 'Kitchen-first surface at /kitchen', detail: 'Keep line staff focused on one clean display surface locked with a restaurant PIN.' },
      { title: 'Unified tenant subdomain', detail: 'Every branch gets a clean https://<slug>.zillbill.com workspace ready to bookmark on kitchen displays.' },
      { title: 'Sendqon integration option', detail: 'Connect Sendqon separately when you want WhatsApp messaging alongside kitchen workflows.' },
    ],
    recommendedPlan: 'growth',
    productsUsed: ['Zill Bill POS', 'Zill Bill Kitchen', 'Zill Bill Pay', 'Zill Bill Insights'],
  },
  {
    slug: 'multi-branch',
    name: 'Multi-Branch Groups',
    tagline: 'Consistent operations across up to three locations on Pro.',
    summary: 'Standardize billing, kitchen workflows, and executive oversight across growing restaurant groups.',
    challenges: [
      'Different branches running incompatible billing tools and menu structures.',
      'Slow manual reporting at the end of every week across locations.',
      'Lack of priority support during busy branch openings.',
    ],
    howZillBillHelps: [
      { title: 'Up to 3 branches included in Pro', detail: 'Transparent Rs 24,000/month pricing covering all five Zill Bill products.' },
      { title: 'Advanced Insights & priority support', detail: 'Built for multi-branch owners who need faster onboarding assistance and consolidated oversight.' },
      { title: 'Enterprise custom rollouts', detail: 'Need more than 3 branches? Talk to our team via /enterprise or /book-demo.' },
    ],
    recommendedPlan: 'pro',
    productsUsed: ['Zill Bill POS', 'Zill Bill Kitchen', 'Zill Bill Connect', 'Zill Bill Pay', 'Zill Bill Insights'],
  },
];

export const WHAT_IS_NEW_ENTRIES = [
  {
    date: 'December 2026',
    area: 'Authentication',
    title: 'Keycloak OIDC PKCE S256 & passwordless customer onboarding',
    detail:
      'Signup and login now run exclusively through the zillbill Keycloak realm with S256 PKCE and HttpOnly server-managed cookies. Tokens never reach browser JavaScript.',
  },
  {
    date: 'December 2026',
    area: 'Customer Dashboard',
    title: 'Five-surface Tenant App Launcher',
    detail:
      'Every onboarded restaurant receives a dedicated <slug>.zillbill.com workspace with one-click Open and Copy links for Cashier POS, Chef/Kitchen KDS, Waiter Connect, Payments Pay, and Owner Insights.',
  },
  {
    date: 'December 2026',
    area: 'Billing & Trials',
    title: 'Three transparent PKR plans with 3-day free trial',
    detail:
      'Starter (Rs 6,000/month), Growth (Rs 12,000/month), and Pro (Rs 24,000/month) are served directly from the Zill Bill Engine API in integer paisa, with launch-first onboarding and bank-transfer invoice verification.',
  },
  {
    date: 'December 2026',
    area: 'Roadmap transparency',
    title: 'In progress: Live POS runtime wiring, email relay allowlisting & online payments',
    detail:
      'Tenant surface links currently open each role’s dedicated entry/launcher page while full POS/KDS runtime wiring finishes. Email verification and online payment gateways (such as PayFast) remain paused until server IP allowlisting and gateway activation complete.',
  },
];

export const HELP_ARTICLES = [
  {
    category: 'Getting Started',
    title: 'How the 3-day free trial works',
    body: 'Click Start free trial on Pricing to create your account through Keycloak. Complete the one-time onboarding wizard with your restaurant name, branch, tables, starter menu items, and 4–6 digit staff PIN. Your workspace provisions immediately with an initial unpaid invoice — launch first and settle via bank transfer during or after your 3-day trial.',
  },
  {
    category: 'Authentication',
    title: 'Why there is no password form on zillbill.com',
    body: 'All owner sign-ins and registrations are handled centrally by Keycloak (login.rektrs.com) using Authorization Code + PKCE S256. This keeps credentials off marketing pages and ensures browser JavaScript never handles raw tokens.',
  },
  {
    category: 'Tenant Workspace',
    title: 'How staff access /pos, /kitchen, /waiter, /pay, and /owner',
    body: 'Open your Customer Dashboard at app.zillbill.com/dashboard and copy or open any of the five role launcher links under your restaurant subdomain (<slug>.zillbill.com). Staff unlock their surface using the 4–6 digit staff PIN configured during onboarding.',
  },
  {
    category: 'Billing & Invoices',
    title: 'How invoices are marked paid today',
    body: 'Online payment gateways like PayFast are not active yet. Invoices are settled via offline/bank transfer and marked paid by Zill Bill Master Admin, which immediately activates your subscription and extends your current billing period by one month.',
  },
  {
    category: 'Integrations',
    title: 'Does enabling Sendqon change my Zill Bill invoice?',
    body: 'No. Opting into Sendqon during onboarding records your integration preference without changing your Zill Bill monthly invoice. Sendqon maintains its own separate plans and billing at https://sendqon.rektrs.com.',
  },
  {
    category: 'Email & Social Login',
    title: 'Current status of email verification and social sign-in',
    body: 'Email verification and automated reminder dispatch are temporarily paused while our Google SMTP relay IP allowlist step completes. Social login buttons (Google, Facebook, GitHub) are not enabled yet.',
  },
];
