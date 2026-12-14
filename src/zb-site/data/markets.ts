export type MarketCode = 'PK' | 'AE' | 'SA' | 'INTL';

export interface MarketPreset {
  code: MarketCode;
  label: string;
  shortLabel: string;
  currency: string;
  symbol: string;
  decimals: number;
  /** Multiplier from base PKR unit price */
  priceScale: number;
  taxName: string;
  taxRate: number;
  fiscalAuthority: string;
  fiscalPrefix: string;
  venueName: string;
  venueAddress: string;
  tenders: string[];
  defaultAvgTicket: number;
  avgTicketMin: number;
  avgTicketMax: number;
  avgTicketStep: number;
}

export const MARKET_PRESETS: Record<MarketCode, MarketPreset> = {
  PK: {
    code: 'PK',
    label: 'Pakistan (PKR)',
    shortLabel: 'Pakistan · PKR',
    currency: 'PKR',
    symbol: 'Rs.',
    decimals: 0,
    priceScale: 1,
    taxName: 'PRA / FBR GST (16%)',
    taxRate: 0.16,
    fiscalAuthority: 'PRA / FBR e-IMS Verified',
    fiscalPrefix: 'PK-PRA-2026',
    venueName: 'Zill Bill Flagship Grill',
    venueAddress: 'MM Alam Road, Gulberg III, Lahore',
    tenders: ['Cash', 'Card POS', 'JazzCash', 'Easypaisa', 'Raast QR'],
    defaultAvgTicket: 2800,
    avgTicketMin: 600,
    avgTicketMax: 15000,
    avgTicketStep: 200,
  },
  AE: {
    code: 'AE',
    label: 'UAE (AED)',
    shortLabel: 'UAE · AED',
    currency: 'AED',
    symbol: 'AED',
    decimals: 2,
    priceScale: 0.028,
    taxName: 'UAE VAT (5%)',
    taxRate: 0.05,
    fiscalAuthority: 'FTA Tax Invoice Compliant',
    fiscalPrefix: 'AE-FTA-2026',
    venueName: 'Zill Bill Kitchen Marina',
    venueAddress: 'Dubai Marina Walk, Dubai, UAE',
    tenders: ['Cash', 'Card POS', 'Apple Pay', 'Tap Link'],
    defaultAvgTicket: 115,
    avgTicketMin: 25,
    avgTicketMax: 600,
    avgTicketStep: 5,
  },
  SA: {
    code: 'SA',
    label: 'Saudi Arabia (SAR)',
    shortLabel: 'Saudi · SAR',
    currency: 'SAR',
    symbol: 'SAR',
    decimals: 2,
    priceScale: 0.029,
    taxName: 'ZATCA VAT (15%)',
    taxRate: 0.15,
    fiscalAuthority: 'ZATCA Phase 2 Cleared',
    fiscalPrefix: 'SA-ZATCA-2026',
    venueName: 'Zill Bill House Olaya',
    venueAddress: 'King Fahd Rd, Al Olaya, Riyadh',
    tenders: ['Cash', 'Mada', 'Apple Pay', 'STC Pay'],
    defaultAvgTicket: 120,
    avgTicketMin: 25,
    avgTicketMax: 650,
    avgTicketStep: 5,
  },
  INTL: {
    code: 'INTL',
    label: 'International (USD)',
    shortLabel: 'Global · USD',
    currency: 'USD',
    symbol: '$',
    decimals: 2,
    priceScale: 0.0085,
    taxName: 'Sales Tax (8%)',
    taxRate: 0.08,
    fiscalAuthority: 'Digital Fiscal Ledger',
    fiscalPrefix: 'ZB-INTL-2026',
    venueName: 'Zill Bill Flagship Bistro',
    venueAddress: 'Hospitality District, Suite 104',
    tenders: ['Cash', 'Card POS', 'Contactless', 'House Account'],
    defaultAvgTicket: 32,
    avgTicketMin: 10,
    avgTicketMax: 200,
    avgTicketStep: 2,
  },
};

export const MARKET_LIST: MarketPreset[] = [
  MARKET_PRESETS.PK,
  MARKET_PRESETS.AE,
  MARKET_PRESETS.SA,
  MARKET_PRESETS.INTL,
];

export function formatMoney(amount: number, market: MarketPreset): string {
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: market.decimals,
    maximumFractionDigits: market.decimals,
  }).format(amount);
  return market.symbol === '$' ? `$${formatted}` : `${market.symbol} ${formatted}`;
}

export function scaleMenuPrice(basePkrPrice: number, market: MarketPreset): number {
  if (market.code === 'PK') return basePkrPrice;
  const raw = basePkrPrice * market.priceScale;
  return Math.max(1, Math.round(raw * 2) / 2);
}

export type KitchenStation = 'Grill' | 'Tandoor' | 'Fryer & Pass' | 'Bar';
export type MenuCategory = 'Signatures' | 'BBQ & Tandoor' | 'Sides & Breads' | 'Beverages';

export interface SandboxMenuItem {
  id: string;
  name: string;
  category: MenuCategory;
  station: KitchenStation;
  prepMinutes: number;
  basePkrPrice: number;
  modifiers: string[];
}

export const SANDBOX_MENU: SandboxMenuItem[] = [
  {
    id: 'karahi-chicken',
    name: 'Shinwari Chicken Karahi (Half)',
    category: 'Signatures',
    station: 'Grill',
    prepMinutes: 14,
    basePkrPrice: 1650,
    modifiers: ['Medium Spice', 'Extra Ginger', 'Less Oil', 'Desi Ghee Finish'],
  },
  {
    id: 'mutton-handi',
    name: 'Makhni Mutton Handi',
    category: 'Signatures',
    station: 'Grill',
    prepMinutes: 16,
    basePkrPrice: 2450,
    modifiers: ['Extra Cream', 'Green Chili', 'Boneless'],
  },
  {
    id: 'smash-burger',
    name: 'Double Truffle Smash Burger',
    category: 'Signatures',
    station: 'Fryer & Pass',
    prepMinutes: 9,
    basePkrPrice: 1290,
    modifiers: ['Add Jalapenos', 'No Pickles', 'Extra Cheddar', 'Gluten-Free Bun'],
  },
  {
    id: 'seekh-platter',
    name: 'Charcoal Seekh Kebab Platter',
    category: 'BBQ & Tandoor',
    station: 'Grill',
    prepMinutes: 12,
    basePkrPrice: 1480,
    modifiers: ['Extra Mint Chutney', 'Well Charred', 'Mild Spice'],
  },
  {
    id: 'malai-boti',
    name: 'Reshmi Malai Boti (8 pcs)',
    category: 'BBQ & Tandoor',
    station: 'Grill',
    prepMinutes: 11,
    basePkrPrice: 1390,
    modifiers: ['Extra Garlic Mayo', 'Charcoal Smoke', 'Kids Mild'],
  },
  {
    id: 'garlic-naan',
    name: 'Roghni Garlic Naan',
    category: 'Sides & Breads',
    station: 'Tandoor',
    prepMinutes: 4,
    basePkrPrice: 220,
    modifiers: ['Extra Butter', 'Crispy Edge', 'Sesame Top'],
  },
  {
    id: 'loaded-fries',
    name: 'Peri-Peri Loaded Fries',
    category: 'Sides & Breads',
    station: 'Fryer & Pass',
    prepMinutes: 6,
    basePkrPrice: 680,
    modifiers: ['Sauce on Side', 'Extra Cheese', 'Crispy'],
  },
  {
    id: 'mint-margarita',
    name: 'Fresh Mint Margarita',
    category: 'Beverages',
    station: 'Bar',
    prepMinutes: 3,
    basePkrPrice: 450,
    modifiers: ['Less Sugar', 'Extra Ice', 'Black Salt Rim'],
  },
  {
    id: 'peshawari-kahwa',
    name: 'Cardamom Peshawari Kahwa',
    category: 'Beverages',
    station: 'Bar',
    prepMinutes: 4,
    basePkrPrice: 320,
    modifiers: ['No Sugar', 'Honey Side', 'Extra Lemon'],
  },
  {
    id: 'iced-spanish-latte',
    name: 'Iced Spanish Latte',
    category: 'Beverages',
    station: 'Bar',
    prepMinutes: 4,
    basePkrPrice: 690,
    modifiers: ['Oat Milk', 'Double Shot', 'Less Sweet'],
  },
];
