export type MarketCode = 'PK' | 'AE' | 'SA' | 'GB' | 'US';
export type MenuCategory = 'All' | 'Signatures' | 'BBQ & Tandoor' | 'Sides & Breads' | 'Beverages';
export type KitchenStation = 'Grill' | 'Tandoor' | 'Fryer & Pass' | 'Bar';

export interface MarketPreset {
  code: MarketCode;
  shortLabel: string;
  currency: string;
  symbol: string;
  decimals: number;
  fxFromPkr: number;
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

export interface SandboxMenuItem {
  id: string;
  name: string;
  category: Exclude<MenuCategory, 'All'>;
  basePkrPrice: number;
  station: KitchenStation;
  prepMinutes: number;
  modifiers: string[];
}

export const MARKET_PRESETS: Record<MarketCode, MarketPreset> = {
  PK: {
    code: 'PK',
    shortLabel: 'Pakistan (PKR)',
    currency: 'PKR',
    symbol: 'Rs.',
    decimals: 0,
    fxFromPkr: 1,
    taxName: 'PRA GST',
    taxRate: 0.16,
    fiscalAuthority: 'PRA Punjab IMS',
    fiscalPrefix: 'PRA-LHR',
    venueName: 'Zill Bill Flagship Kitchen',
    venueAddress: 'MM Alam Road, Gulberg III, Lahore',
    tenders: ['Cash', 'Card / POS', 'Raast QR', 'JazzCash / Easypaisa'],
    defaultAvgTicket: 2400,
    avgTicketMin: 500,
    avgTicketMax: 15000,
    avgTicketStep: 100,
  },
  AE: {
    code: 'AE',
    shortLabel: 'UAE (AED)',
    currency: 'AED',
    symbol: 'AED',
    decimals: 2,
    fxFromPkr: 0.0132,
    taxName: 'UAE VAT',
    taxRate: 0.05,
    fiscalAuthority: 'FTA UAE',
    fiscalPrefix: 'FTA-DXB',
    venueName: 'Zill Bill Marina Bistro',
    venueAddress: 'Dubai Marina Walk, Dubai, UAE',
    tenders: ['Card / NFC', 'Cash', 'Apple Pay', 'Talabat / Deliveroo'],
    defaultAvgTicket: 95,
    avgTicketMin: 20,
    avgTicketMax: 600,
    avgTicketStep: 5,
  },
  SA: {
    code: 'SA',
    shortLabel: 'Saudi Arabia (SAR)',
    currency: 'SAR',
    symbol: 'SAR',
    decimals: 2,
    fxFromPkr: 0.0135,
    taxName: 'ZATCA VAT',
    taxRate: 0.15,
    fiscalAuthority: 'ZATCA Phase-2',
    fiscalPrefix: 'ZAT-RUH',
    venueName: 'Zill Bill Olaya Grill',
    venueAddress: 'King Fahd Road, Riyadh, KSA',
    tenders: ['Mada / Card', 'Cash', 'STC Pay', 'HungerStation'],
    defaultAvgTicket: 110,
    avgTicketMin: 25,
    avgTicketMax: 700,
    avgTicketStep: 5,
  },
  GB: {
    code: 'GB',
    shortLabel: 'UK (GBP)',
    currency: 'GBP',
    symbol: '£',
    decimals: 2,
    fxFromPkr: 0.0028,
    taxName: 'UK VAT',
    taxRate: 0.2,
    fiscalAuthority: 'HMRC MTD',
    fiscalPrefix: 'UK-LON',
    venueName: 'Zill Bill Soho Kitchen',
    venueAddress: 'Wardour Street, London, UK',
    tenders: ['Card / Contactless', 'Cash', 'Apple Pay'],
    defaultAvgTicket: 32,
    avgTicketMin: 8,
    avgTicketMax: 250,
    avgTicketStep: 2,
  },
  US: {
    code: 'US',
    shortLabel: 'USA (USD)',
    currency: 'USD',
    symbol: '$',
    decimals: 2,
    fxFromPkr: 0.0036,
    taxName: 'Sales Tax',
    taxRate: 0.0825,
    fiscalAuthority: 'State Sales Tax',
    fiscalPrefix: 'US-NYC',
    venueName: 'Zill Bill Midtown Grill',
    venueAddress: '5th Avenue, New York, NY',
    tenders: ['Card / Tap', 'Cash', 'Apple Pay'],
    defaultAvgTicket: 42,
    avgTicketMin: 10,
    avgTicketMax: 300,
    avgTicketStep: 2,
  },
};

export const MARKET_LIST: MarketPreset[] = Object.values(MARKET_PRESETS);

export const SANDBOX_MENU: SandboxMenuItem[] = [
  { id: 'sb-1', name: 'Chicken Makhni Karahi (Half)', category: 'Signatures', basePkrPrice: 1850, station: 'Grill', prepMinutes: 14, modifiers: ['Medium Spice', 'Extra Butter', 'Boneless'] },
  { id: 'sb-2', name: 'Beef Nalli Nihari', category: 'Signatures', basePkrPrice: 1650, station: 'Grill', prepMinutes: 8, modifiers: ['Extra Nalli', 'Ginger Garnish'] },
  { id: 'sb-3', name: 'Malai Boti Platter', category: 'BBQ & Tandoor', basePkrPrice: 1450, station: 'Tandoor', prepMinutes: 12, modifiers: ['Mint Raita', 'No Onion'] },
  { id: 'sb-4', name: 'Crispy Zinger Burger', category: 'Signatures', basePkrPrice: 790, station: 'Fryer & Pass', prepMinutes: 7, modifiers: ['Extra Cheese', 'Jalapenos', 'Spicy Mayo'] },
  { id: 'sb-5', name: 'Masala Loaded Fries', category: 'Sides & Breads', basePkrPrice: 550, station: 'Fryer & Pass', prepMinutes: 5, modifiers: ['Cheese Sauce', 'Extra Crispy'] },
  { id: 'sb-6', name: 'Garlic Roghni Naan', category: 'Sides & Breads', basePkrPrice: 180, station: 'Tandoor', prepMinutes: 4, modifiers: ['Butter Brush'] },
  { id: 'sb-7', name: 'Fresh Mint Margarita', category: 'Beverages', basePkrPrice: 380, station: 'Bar', prepMinutes: 3, modifiers: ['Less Sugar', 'Extra Ice'] },
  { id: 'sb-8', name: 'Family Zinger Feast', category: 'BBQ & Tandoor', basePkrPrice: 2850, station: 'Fryer & Pass', prepMinutes: 11, modifiers: ['4x Drinks Included'] },
];

export function scaleMenuPrice(basePkrPrice: number, market: MarketPreset): number {
  const raw = basePkrPrice * market.fxFromPkr;
  if (market.decimals === 0) return Math.round(raw / 10) * 10;
  return Math.round(raw * 100) / 100;
}

export function formatMoney(amount: number, market: MarketPreset): string {
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: market.decimals,
    maximumFractionDigits: market.decimals,
  });
  return `${market.symbol} ${formatted}`;
}
