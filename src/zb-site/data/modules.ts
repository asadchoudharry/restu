import type { ProductId } from './products';

export type ModuleLayer = 'core' | 'operational' | 'plugin' | 'enterprise';

export interface OperqonModule {
  id: string;
  code: string;
  name: string;
  label: string;
  layer: ModuleLayer;
  productFamily: ProductId;
  billingUnit: string;
  summary: string;
  capabilities: string[];
  dependencies: string[];
  recommendedWith: string[];
}

export const MODULE_LAYER_LABELS: Record<ModuleLayer, string> = {
  core: 'Core POS & Cash',
  operational: 'Kitchen, Floor & ERP Operations',
  plugin: 'BYOC Integrations & Plugins',
  enterprise: 'Multi-Branch & Enterprise',
};

export const ALL_MODULES: OperqonModule[] = [
  { id: 'M-01', code: 'M-01', name: 'Flagship POS Till', label: 'POS Till', layer: 'core', productFamily: 'pos', billingUnit: 'Included in Base', summary: 'High-speed counter checkout, modifiers, combos, hold/recall, and split checks.', capabilities: ['Dine-in, takeaway, delivery & phone orders', 'Quick keys, barcode search & keyboard shortcuts', 'Split by item, seat, or equal shares'], dependencies: [], recommendedWith: ['M-02', 'M-03'] },
  { id: 'M-02', code: 'M-02', name: 'Cash Drawer & Blind Close-Z', label: 'Cash Control', layer: 'core', productFamily: 'pay', billingUnit: 'Included in Base', summary: 'Shift float control, cash-in/out audit, denomination Close-Z, and X/Z reports.', capabilities: ['Opening float & duplicate shift guard', 'Blind denomination counting & variance alerts', 'Immutable cash movement ledger'], dependencies: ['M-01'], recommendedWith: ['M-08'] },
  { id: 'M-03', code: 'M-03', name: 'Production KDS & Expo', label: 'Kitchen KDS', layer: 'operational', productFamily: 'kitchen', billingUnit: 'Per Branch', summary: 'Station routing, Expo board, all-day prep totals, cook timers, and recipe SOPs.', capabilities: ['Multi-station routing & bump/recall', 'Course hold/fire & priority rush alerts', 'Recipe cards, plating & allergen tags'], dependencies: ['M-01'], recommendedWith: ['M-04'] },
  { id: 'M-04', code: 'M-04', name: 'Floor Plan, Waitlist & Waiter', label: 'Floor & Waiter', layer: 'operational', productFamily: 'connect', billingUnit: 'Per Branch', summary: 'Interactive multi-floor table maps, reservations, waitlist, and waiter handhelds.', capabilities: ['Multi-floor table configuration & occupancy', 'Reservations with no-show tracking', 'Table transfer, merge & bill requests'], dependencies: ['M-01'], recommendedWith: ['M-03', 'M-09'] },
  { id: 'M-05', code: 'M-05', name: 'Inventory, Mandi & Recipe Costing', label: 'Inventory ERP', layer: 'operational', productFamily: 'insights', billingUnit: 'Per Branch', summary: 'Ingredient-level BOM recipes, yield/trim costing, stock counts, and waste logs.', capabilities: ['Automatic BOM deduction per sold dish', 'Mandi rate updates & dish margin alerts', 'Stock count variance & auto-PO suggestions'], dependencies: ['M-01'], recommendedWith: ['M-08'] },
  { id: 'M-06', code: 'M-06', name: 'Delivery Dispatch & Rider Float', label: 'Delivery Dispatch', layer: 'operational', productFamily: 'connect', billingUnit: 'Per Branch', summary: 'In-house rider dispatch board, rider handheld, and COD float settlement guard.', capabilities: ['Live rider assignment & delivery progress', 'Unsettled rider float Close-Z guard', 'External aggregator rider bypass'], dependencies: ['M-01', 'M-02'], recommendedWith: ['M-07'] },
  { id: 'M-07', code: 'M-07', name: 'Aggregator Hub & Payout Audit', label: 'Aggregator Hub', layer: 'plugin', productFamily: 'connect', billingUnit: 'Per Branch', summary: 'Foodpanda OAuth, signed order webhooks, 86 sync, and CSV payout reconciliation.', capabilities: ['Direct order intake to POS & KDS', 'Store pause, menu sync & item 86 push', 'Commission, WHT & discrepancy audit'], dependencies: ['M-01', 'M-08'], recommendedWith: ['M-06'] },
  { id: 'M-08', code: 'M-08', name: 'Double-Entry Accounting & Fiscal', label: 'Accounting ERP', layer: 'operational', productFamily: 'insights', billingUnit: 'Per Branch', summary: 'Automated Chart of Accounts, Trial Balance, manual journals, and PRA/FBR/ZATCA outbox.', capabilities: ['Real-time balanced Dr=Cr postings', 'Dual-tax cash vs. digital calculation', 'Fiscal invoice retry outbox & QR'], dependencies: ['M-01'], recommendedWith: ['M-02', 'M-05'] },
  { id: 'M-09', code: 'M-09', name: 'Guest QR, Storefront & Kiosk', label: 'Guest Channels', layer: 'operational', productFamily: 'connect', billingUnit: 'Per Branch', summary: 'PIN-isolated table QR ordering, branded web storefront, TV menu board, and kiosk.', capabilities: ['Shared table QR cart & self-checkout', 'Direct commission-free web storefront', 'Self-service kiosk & live digital menu TV'], dependencies: ['M-01'], recommendedWith: ['M-10'] },
  { id: 'M-10', code: 'M-10', name: 'CRM, Khata, Coupons & Sendqon', label: 'CRM & Loyalty', layer: 'plugin', productFamily: 'pay', billingUnit: 'Per Branch', summary: 'Customer Khata/Udhaar limits, corporate accounts, loyalty, and 50 marketing workflows.', capabilities: ['Khata credit limits & manager override', 'Single-use coupons with budget guardrails', 'Quiet-hours & opt-out compliant messaging'], dependencies: ['M-01'], recommendedWith: ['M-09'] },
  { id: 'M-11', code: 'M-11', name: 'Staff Roster, Attendance & Payroll', label: 'Workforce HR', layer: 'enterprise', productFamily: 'insights', billingUnit: 'Per Branch', summary: 'Staff PINs, device session revocation, shift rosters, peshgi advances, and payroll.', capabilities: ['Role-scoped PINs & active session revocation', 'Clock-in/out & peshgi salary advances', 'Automated payroll journal posting'], dependencies: ['M-08'], recommendedWith: ['M-12'] },
  { id: 'M-12', code: 'M-12', name: 'Multi-Branch & Franchise Command', label: 'Enterprise Chain', layer: 'enterprise', productFamily: 'insights', billingUnit: 'Enterprise Tier', summary: 'Consolidated P&L, central commissary transfers, virtual brands, and franchise royalties.', capabilities: ['Multi-branch consolidated P&L', 'Inter-branch stock & commissary transfers', 'Franchise royalty accrual & dark kitchens'], dependencies: ['M-05', 'M-08'], recommendedWith: ['M-11'] },
];

export const ENTERPRISE_MODULES: OperqonModule[] = ALL_MODULES.filter(
  (m) => m.layer === 'enterprise' || m.code === 'M-08'
);

export const INTEGRATION_PLUGINS: OperqonModule[] = [
  { id: 'P-FP', code: 'FOODPANDA', name: 'Foodpanda Partner API', label: 'Foodpanda', layer: 'plugin', productFamily: 'connect', billingUnit: 'BYOC Plugin', summary: 'OAuth2 catalog push, signed order webhooks, busy mode, and payout reconciliation.', capabilities: ['Automated order injection to POS & KDS', 'Instant 86 & store pause sync', 'Payout CSV discrepancy detection'], dependencies: ['M-07'], recommendedWith: ['M-03'] },
  { id: 'P-RAAST', code: 'RAAST', name: 'Raast Dynamic QR', label: 'Raast QR', layer: 'plugin', productFamily: 'pay', billingUnit: 'BYOC Plugin', summary: 'Instant bank-to-bank dynamic QR checkout with signed IPN settlement verification.', capabilities: ['Dynamic order-locked QR generation', 'Fail-closed IPN signature verification', 'Auto-posted digital clearing journal'], dependencies: ['M-02', 'M-08'], recommendedWith: ['M-01'] },
  { id: 'P-PRA', code: 'PRA-IMS', name: 'PRA / FBR / ZATCA Fiscal', label: 'Fiscal Bridge', layer: 'plugin', productFamily: 'insights', billingUnit: 'BYOC Plugin', summary: 'Resilient fiscal invoice submission with exponential backoff and thermal QR codes.', capabilities: ['Local IMS & cloud endpoint support', 'Durable retry outbox & dead-letter queue', 'Receipt fiscal number & QR printing'], dependencies: ['M-08'], recommendedWith: ['M-01'] },
  { id: 'P-SENDQON', code: 'SENDQON', name: 'Sendqon WhatsApp & SMS', label: 'Sendqon', layer: 'plugin', productFamily: 'connect', billingUnit: 'BYOC Plugin', summary: 'Bilingual EN/UR transactional receipts, Khata reminders, and guarded marketing flows.', capabilities: ['Transactional receipts & waitlist alerts', '7-day promo cooldown & quiet hours', 'STOP / بند opt-out compliance'], dependencies: ['M-10'], recommendedWith: ['M-04'] },
];

export const MODULE_NAME_MAP: Record<string, string> = Object.fromEntries(
  [...ALL_MODULES, ...INTEGRATION_PLUGINS].map((m) => [m.code, m.name])
);
