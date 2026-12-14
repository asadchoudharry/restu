export interface ConnectedWorkflowStage {
  id: string;
  stepNumber: string;
  label: string;
  surface: string;
  headline: string;
  description: string;
  demoDetails: string[];
  assetId: string;
}

export interface ServiceExceptionScenario {
  id: string;
  label: string;
  situation: string;
  headline: string;
  howZillBillResponds: string;
  operationalSteps: string[];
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
  title: string;
  category: string;
  prdScope: string;
  summary: string;
  steps: string[];
}

export interface RolloutGate {
  gate: string;
  phase: string;
  title: string;
  summary: string;
  items: string[];
}

export interface FaqItem {
  question: string;
  answer: string;
}

export const CONNECTED_WORKFLOW_STAGES: ConnectedWorkflowStage[] = [
  { id: 'capture', stepNumber: '01', label: 'Order Capture', surface: 'POS Till · Waiter Handheld · Guest QR', headline: 'Capture any channel cleanly on the first tap.', description: 'Dine-in, takeaway, delivery, phone, QR, and aggregator tickets enter one canonical order engine with server-verified prices and taxes.', demoDetails: ['Instant 86 sold-out enforcement across all channels', 'Mandatory modifiers, combos & pricing levels', 'Hold, recall & table-side amendments'], assetId: '01' },
  { id: 'kitchen', stepNumber: '02', label: 'Kitchen Execution', surface: 'Production KDS · Expo Pass', headline: 'Route every line item to the right station with live timers.', description: 'Grill, Karahi, Fry, and Drinks stations receive color-coded tickets with all-day prep totals, course fire controls, and built-in recipe SOPs.', demoDetails: ['Cooking timers with warning & delayed alerts', 'Priority rush flags & kitchen intercom', 'Tap-to-view recipe cards, portions & allergens'], assetId: '03' },
  { id: 'floor', stepNumber: '03', label: 'Table & Handoff', surface: 'Floor Plan · Waiter · Rider Dispatch', headline: 'Synchronize Expo ready alerts with floor and delivery teams.', description: 'Waiters see Ready tickets immediately on handhelds; delivery orders route to in-house riders or bypass floats for external aggregators.', demoDetails: ['Real-time table occupancy & request-bill badges', 'Waitlist & reservation no-show management', 'COD rider float tracking until settlement'], assetId: '04' },
  { id: 'settle', stepNumber: '04', label: 'Pay & Close-Z', surface: 'Checkout · Cash Drawer · Fiscal Outbox', headline: 'Settle split checks and close shifts with zero variance surprises.', description: 'Accept mixed cash/digital tenders with proportional dual-tax calculation, print fiscal receipts, and enforce blind denomination Close-Z.', demoDetails: ['Split by item, seat, or equal N-way shares', 'Manager PIN overrides for voids & partial refunds', 'Unsettled rider float guard before Close-Z'], assetId: '06' },
  { id: 'ledger', stepNumber: '05', label: 'ERP & Owner Pulse', surface: 'Double-Entry Ledger · Owner Dashboard', headline: 'Turn every ticket into balanced accounting and live food cost.', description: 'Sales automatically deduct ingredient recipes, post balanced Dr=Cr journals, and surface actionable branch KPIs to owners.', demoDetails: ['Real-time Trial Balance & branch P&L', 'Mandi rate impact on dish margins', 'Immutable dual-actor audit log'], assetId: '12' },
];

export const SERVICE_EXCEPTIONS: ServiceExceptionScenario[] = [
  { id: 'split-check', label: 'Group Split Check', situation: 'Table of 8 wants to split by seat and mix cash + Raast QR', headline: 'Deterministic split math down to the last paisa.', howZillBillResponds: 'Cashiers split by item, seat, or equal shares while Zill Bill calculates proportional cash vs. digital tax and tracks remaining balance automatically.', operationalSteps: ['Select Split by Item, Seat, or Equal on the active ticket', 'Apply cash to Seat 1–4 and Raast QR to Seat 5–8', 'Print separate receipts with balanced double-entry journals'], assetId: '06a' },
  { id: 'kitchen-86', label: 'Mid-Rush 86 Sold Out', situation: 'Kitchen runs out of Beef Nihari at 8:30 PM', headline: 'One tap 86s the dish across POS, Waiter, QR, and TV.', howZillBillResponds: 'Line cooks or managers toggle 86 directly on KDS or POS; the server immediately blocks new orders and updates all connected terminals.', operationalSteps: ['Toggle 86 Sold Out from KDS or POS catalog', 'Server broadcasts real-time SSE update to all devices', 'Cashiers and QR guests see Sold Out immediately'], assetId: '03' },
  { id: 'void-refund', label: 'Manager Void / Partial Refund', situation: 'Guest returns one dish after payment', headline: 'Dual-actor approval with exact tax and ledger reversal.', howZillBillResponds: 'Cashiers initiate a partial line-item refund; a manager authorizes with PIN and reason code, posting an exact reversing journal.', operationalSteps: ['Select specific line items in the Partial Refund drawer', 'Manager enters PIN & mandatory reason code', 'Balanced reversal journal & audit entry recorded'], assetId: '06' },
  { id: 'rider-float', label: 'Unsettled Rider Cash at Close', situation: 'Cashier attempts Close-Z while a rider still holds COD cash', headline: 'Close-Z blocks automatically until rider cash is reconciled.', howZillBillResponds: 'Zill Bill checks active in-house rider floats before allowing blind shift close, preventing silent cash leakage.', operationalSteps: ['Pre-close check detects unsettled COD balance on Rider #2', 'Cashier settles rider float in Dispatch view', 'Blind denomination Close-Z unlocks and posts final Z-report'], assetId: '17' },
];

export const HARDWARE_CATEGORIES: HardwareCategory[] = [
  { id: 'pos-terminals', category: 'POS Terminals & Tablets', summary: 'Commercial touch POS terminals, Windows/Linux desktops, Android tablets, and iPads.', confirmedGuidance: ['Responsive touch-first POS & Waiter layouts', 'Keyboard shortcut & barcode wedge support', 'PWA installable for full-screen counter operation'], notes: 'No proprietary hardware lock-in; verify browser support for WebUSB/WebSerial peripherals during onboarding.' },
  { id: 'printers-drawers', category: 'Thermal Printers & Cash Drawers', summary: '58mm/80mm ESC/POS receipt printers, kitchen KOT printers, and RJ11 cash drawers.', confirmedGuidance: ['ESC/POS receipt, KOT, pre-bill & Z-report formatting', 'Network LAN, WebUSB, Web Serial & OS print fallback', 'Audited drawer-kick commands tied to active shifts'], notes: 'Use the local edge bridge for reliable LAN thermal printing and offline queue durability.' },
  { id: 'kds-displays', category: 'Kitchen Displays & HID Pedals', summary: 'Wall-mounted KDS touchscreens, Expo monitors, and USB/Bluetooth foot pedals.', confirmedGuidance: ['High-contrast dark/light KDS modes for hot kitchens', 'Hands-free HID bump/recall pedal mapping with focus guard', 'Station-filtered queues & Expo pass screens'], notes: 'Standard 15–24 inch touch or non-touch HDMI monitors work with any mini-PC or Android box.' },
  { id: 'scanners-displays', category: 'Scanners, Pole Displays & Scales', summary: 'USB/Bluetooth barcode scanners, secondary customer displays, and serial weighing scales.', confirmedGuidance: ['Keyboard-wedge & camera barcode menu lookup', 'Paired customer-facing pole display with dual totals', 'Serial scale tare & manual weight fallback'], notes: 'Physical peripheral certification is recorded per branch during onboarding.' },
];

export const HELP_GUIDES: HelpGuide[] = [
  { id: 'hg-pos', title: 'Fast Counter Checkout & Split Bills', category: 'POS Operations', prdScope: 'M-01 POS Till', summary: 'Use quick keys, hold/recall, table transfers, and item/seat/equal bill splitting.', steps: ['Open your shift with the verified opening float.', 'Select order type (Dine-In, Takeaway, Delivery, Phone) and add items.', 'Use F2/F4/F6 shortcuts or touch buttons to hold, split, or settle payment.'] },
  { id: 'hg-cash', title: 'Cash Movements & Blind Close-Z', category: 'Cash Control', prdScope: 'M-02 Cash Management', summary: 'Record cash-in/out drops, run X-reports, settle rider floats, and complete blind Z-close.', steps: ['Log every petty cash payout or float top-up with a mandatory reason.', 'Settle all in-house rider COD floats in Dispatch before shift end.', 'Enter denomination counts in Blind Close-Z to reveal variance and lock the shift.'] },
  { id: 'hg-floor', title: 'Multi-Floor Maps, Waitlist & Reservations', category: 'Floor Management', prdScope: 'M-04 Floor & Waiter', summary: 'Configure dining zones, seat waitlist parties, and track reservation no-shows.', steps: ['Switch between floors or zones from the top floor selector.', 'Tap any table to seat guests, assign a waiter, transfer, merge, or request bill.', 'Mark arrived reservations as Seated or flag No-Shows to free tables automatically.'] },
  { id: 'hg-kds', title: 'KDS Stations, Course Fire & Recipe SOPs', category: 'Kitchen Display', prdScope: 'M-03 Kitchen KDS', summary: 'Manage station queues, all-day prep totals, priority tickets, and recipe cards.', steps: ['Filter by station tab (Grill, Karahi, Fry, Drinks) or switch to Expo Board.', 'Tap any ticket item to view recipe card, plating instructions, portions, and allergens.', 'Use Hold/Fire for course pacing and Bump/Recall to sync with Waiter handhelds.'] },
];

export const ROLLOUT_GATES: RolloutGate[] = [
  { gate: 'SUITE 01', phase: 'Core Operations', title: 'Counter POS, Cash Control & Floor', summary: 'Everything required to open shifts, serve tables, and settle checks with zero billing leakage.', items: ['High-speed POS Till with pricing levels, combos, quick keys & shortcuts', 'Blind Close-Z denominations, X/Z reports & unsettled rider float guard', 'Interactive multi-floor table plan, waitlist, reservations & waiter assignment'] },
  { gate: 'SUITE 02', phase: 'Kitchen & Omnichannel', title: 'Production KDS, Guest QR & Delivery', summary: 'Real-time kitchen coordination and commission-free guest ordering.', items: ['Station KDS, Expo board, cook timers, rush alerts & recipe SOP cards', 'PIN-isolated table QR ordering, digital menu TV & self-service kiosk', 'In-house rider dispatch & Foodpanda webhook / payout reconciliation'] },
  { gate: 'SUITE 03', phase: 'Restaurant ERP', title: 'Inventory, Recipe Costing & Accounting', summary: 'Automated financial truth from raw ingredients to balanced Trial Balance.', items: ['Ingredient-level BOM recipes with yield, trim & wastage buffers', 'Real-time double-entry accounting, manual journals & PRA/FBR/ZATCA fiscal outbox', 'Customer Khata/Udhaar limits, corporate WHT & workforce payroll'] },
  { gate: 'SUITE 04', phase: 'Enterprise & Growth', title: 'Multi-Branch Command & Automations', summary: 'Scale chains cleanly with centralized governance and guarded customer retention.', items: ['Multi-branch consolidated P&L, commissary transfers & franchise royalties', '50 guarded Sendqon marketing workflows with quiet hours & budget caps', 'PostgreSQL RLS tenant isolation, device session revocation & CI verification'] },
];

export const HOMEPAGE_FAQS: FaqItem[] = [
  { question: 'How quickly can a restaurant go live on Zill Bill?', answer: 'Single branches can import their CSV menu, configure tables, set hashed staff PINs, and open their first live shift in under an hour via the zero-demo Branch Onboarding Wizard.' },
  { question: 'Does Zill Bill enforce real double-entry accounting?', answer: 'Yes. Every order, mixed-tender payment, partial refund, cash movement, purchase, and aggregator payout posts balanced Dr=Cr journal entries in integer minor units.' },
  { question: 'How does Zill Bill protect against staff cash leakage?', answer: 'Shift openings require a declared float, cash-in/out and no-sale drawer kicks are audited, voids/refunds require manager PIN approval, unsettled rider floats block Close-Z, and closing counts are blind.' },
  { question: 'Can Zill Bill run multiple branches and virtual brands?', answer: 'Yes. Each tenant can manage multiple branches, virtual brands, central commissary transfers, and consolidated P&L with strict row-level tenant isolation.' },
];
