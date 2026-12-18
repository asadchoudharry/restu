import { discountLabel, serviceChargeLabel, roundOffSigned } from './bill-labels';
/**
 * Phase 04 — Canonical Print Designer Layout & Rendering Engine
 *
 * SINGLE CANONICAL PIPELINE:
 *   Source Snapshot -> Validated Template -> Measured Canonical Layout
 *     -> (1) Live Canvas Preview
 *     -> (2) Thermal ESC/POS Bytes (USB for Bills/Pre-Bill/Z; Bluetooth JP80M_A6CF for KOT)
 *     -> (3) WhatsApp Bill Text/Image Summary (same canonical lines, with transparent rendering note)
 *
 * HARD LOCKS ENFORCED:
 * - Tax-zero rule: if tax is NOT configured OR taxPaisa === 0, NEVER emit a tax label or fiscal QR.
 * - Fiscal QR renders ONLY when taxConfigured === true AND taxPaisa > 0 AND fiscalInvoiceNo/fiscalQrPayload present.
 * - Missing required financial fields block rendering (never silently print 0).
 * - Logo aspect ratio is strictly preserved via contain-fit (e.g. 400x200 in 200x200 box -> 200x100).
 * - KOT shows table number, full floor/section name, course, boxed quantity, item name + Urdu name
 *   (Jameel Noori Nastaleeq / Noto Nastaliq Urdu fallback), bold ~12pt without double-width stretch,
 *   and NEVER prints sheet number, branch number, kitchen number, or payment/tax data.
 * - QR blocks (Review, Menu, Wi-Fi, Payment/Raast) render ONLY when configured with authorized values.
 */

export type DesignerDocumentType = 'RECEIPT' | 'KOT';
export type PaperWidthMm = 58 | 72 | 80;
export type DesignerFontFamily = 'THERMAL_MONO' | 'CLEAN_SANS' | 'JAMEEL_NASTALEEQ';
export type DesignerBlockAlign = 'left' | 'center' | 'right';

export type DesignerBlockType =
  | 'logo'
  | 'business'
  | 'address'
  | 'order'
  | 'items'
  | 'urdu'
  | 'totals'
  | 'amount-in-words'
  | 'tender-change'
  | 'qr-review'
  | 'qr-menu'
  | 'qr-wifi'
  | 'qr-payment'
  | 'qr-fiscal'
  | 'barcode'
  | 'coupon'
  | 'thanks'
  | 'terms'
  | 'text';

export interface DesignerBlock {
  id: string;
  type: DesignerBlockType;
  label: string;
  fontFamily: DesignerFontFamily;
  size: number; // pt (8..32)
  bold: boolean;
  align: DesignerBlockAlign;
  visible: boolean;
  locked?: boolean;
  boxWidthPx?: number;
  boxHeightPx?: number;
  customText?: string;
}

export interface PrintTemplatePreset {
  id: string;
  name: string;
  documentType: DesignerDocumentType;
  description: string;
  paperWidthMm: PaperWidthMm;
  blocks: DesignerBlockType[];
}

export interface CanonicalLineItem {
  itemId?: string;
  lineId?: string;
  name: string;
  urduName?: string;
  qty: number;
  unitPricePaisa?: number;
  courseNo?: number;
  course?: string;
  station?: string;
  modifiers?: Array<{ label: string } | string>;
  note?: string;
}

export interface CanonicalPrintSnapshot {
  documentType: DesignerDocumentType;
  orderNumber: string;
  channel: string;
  createdAt: string;
  tableName?: string;
  floorSectionName?: string;
  waiterOrCashier?: string;
  customerName?: string;
  orderNote?: string;
  businessName: string;
  address?: string;
  phone?: string;
  logoDataUrl?: string;
  logoWidthPx?: number;
  logoHeightPx?: number;
  currencySymbol?: string;
  currencyWord?: string;
  taxConfigured: boolean;
  taxRateLabel?: string;
  fiscalProvider?: string;
  fiscalInvoiceNo?: string;
  fiscalQrPayload?: string;
  subtotalPaisa?: number;
  discountPaisa?: number;
  discountPercentBps?: number;
  serviceChargeBps?: number;
  roundOffPaisa?: number;
  serviceChargePaisa?: number;
  taxPaisa?: number;
  deliveryFeePaisa?: number;
  tipPaisa?: number;
  totalPaisa?: number;
  tenders?: Array<{ method: string; amountPaisa: number }>;
  changeDuePaisa?: number;
  items: CanonicalLineItem[];
  qrReviewUrl?: string;
  qrMenuUrl?: string;
  qrWifiSsid?: string;
  qrWifiPassword?: string;
  qrPaymentRaastId?: string;
  qrPaymentLabel?: string;
  barcodeValue?: string;
  couponText?: string;
  thankYouText?: string;
  termsText?: string;
}

export interface MeasuredLogoBox {
  naturalWidth: number;
  naturalHeight: number;
  boxWidth: number;
  boxHeight: number;
  renderedWidth: number;
  renderedHeight: number;
}

export interface CanonicalRenderedBlock {
  blockId: string;
  type: DesignerBlockType;
  align: DesignerBlockAlign;
  fontFamily: DesignerFontFamily;
  sizePt: number;
  bold: boolean;
  lines: string[];
  logoBox?: MeasuredLogoBox;
  qrPayload?: string;
  qrCaption?: string;
  barcodeValue?: string;
  barcodeQuietZoneModules?: number;
}

export interface CanonicalRenderedDocument {
  ok: true;
  documentType: DesignerDocumentType;
  paperWidthMm: PaperWidthMm;
  cols: number;
  templateRevision: number;
  snapshotHash: string;
  taxLabelIncluded: boolean;
  fiscalQrIncluded: boolean;
  renderedBlocks: CanonicalRenderedBlock[];
  plainTextLines: string[];
  whatsappText: string;
  whatsappParityNotice: string;
}

export type CanonicalRenderResult =
  | CanonicalRenderedDocument
  | { ok: false; error: string; message: string };

export const BLOCK_PALETTE: Array<{ type: DesignerBlockType; label: string; allowedDocs: DesignerDocumentType[] }> = [
  { type: 'logo', label: 'Logo (Aspect Ratio Preserved)', allowedDocs: ['RECEIPT'] },
  { type: 'business', label: 'Business Name', allowedDocs: ['RECEIPT'] },
  { type: 'address', label: 'Address / Phone', allowedDocs: ['RECEIPT'] },
  { type: 'order', label: 'Order / Table / Floor / Time', allowedDocs: ['RECEIPT', 'KOT'] },
  { type: 'items', label: 'Items (Boxed Qty + Name + Urdu)', allowedDocs: ['RECEIPT', 'KOT'] },
  { type: 'urdu', label: 'Urdu Item Name (Jameel Nastaleeq)', allowedDocs: ['RECEIPT', 'KOT'] },
  { type: 'totals', label: 'Totals (Subtotal / Service / Tax / Net)', allowedDocs: ['RECEIPT'] },
  { type: 'amount-in-words', label: 'Amount in Words', allowedDocs: ['RECEIPT'] },
  { type: 'tender-change', label: 'Tender & Change Returned', allowedDocs: ['RECEIPT'] },
  { type: 'qr-fiscal', label: 'Fiscal QR (Tax Configured Only)', allowedDocs: ['RECEIPT'] },
  { type: 'qr-review', label: 'QR — Google Review', allowedDocs: ['RECEIPT'] },
  { type: 'qr-menu', label: 'QR — Digital Menu', allowedDocs: ['RECEIPT'] },
  { type: 'qr-wifi', label: 'QR — Guest Wi-Fi', allowedDocs: ['RECEIPT'] },
  { type: 'qr-payment', label: 'QR — Payment (Raast / Bank)', allowedDocs: ['RECEIPT'] },
  { type: 'barcode', label: 'Order Barcode', allowedDocs: ['RECEIPT'] },
  { type: 'coupon', label: 'Promo / Coupon Block', allowedDocs: ['RECEIPT'] },
  { type: 'thanks', label: 'Thank You Note', allowedDocs: ['RECEIPT'] },
  { type: 'terms', label: 'Terms & Conditions', allowedDocs: ['RECEIPT'] },
  { type: 'text', label: 'Custom Text Block', allowedDocs: ['RECEIPT', 'KOT'] },
];

export const TEMPLATE_GALLERY: PrintTemplatePreset[] = [
  {
    id: 'tpl-classic-itemized',
    name: 'Classic Itemized',
    documentType: 'RECEIPT',
    description: 'Traditional itemized restaurant receipt with logo, header, totals, amount in words, and thank-you.',
    paperWidthMm: 80,
    blocks: ['logo', 'business', 'address', 'order', 'items', 'totals', 'amount-in-words', 'tender-change', 'qr-fiscal', 'thanks'],
  },
  {
    id: 'tpl-bilingual-urdu-en',
    name: 'Bilingual Urdu & English',
    documentType: 'RECEIPT',
    description: 'Itemized bill showing English dish name and Urdu Jameel Nastaleeq line.',
    paperWidthMm: 80,
    blocks: ['logo', 'business', 'address', 'order', 'items', 'urdu', 'totals', 'amount-in-words', 'tender-change', 'qr-fiscal', 'thanks'],
  },
  {
    id: 'tpl-compact-eco',
    name: 'Compact / Eco',
    documentType: 'RECEIPT',
    description: 'Paper-saving compact receipt for high-volume counters.',
    paperWidthMm: 80,
    blocks: ['business', 'order', 'items', 'totals', 'tender-change', 'qr-fiscal'],
  },
  {
    id: 'tpl-detailed-tax',
    name: 'Detailed Tax Invoice',
    documentType: 'RECEIPT',
    description: 'Full invoice layout showing tax breakdown and fiscal QR strictly when tax is configured and > 0.',
    paperWidthMm: 80,
    blocks: ['logo', 'business', 'address', 'order', 'items', 'totals', 'amount-in-words', 'tender-change', 'qr-fiscal', 'terms', 'thanks'],
  },
  {
    id: 'tpl-qr-review-engage',
    name: 'QR Review & Guest Wi-Fi',
    documentType: 'RECEIPT',
    description: 'Includes Google Review, Digital Menu, and Guest Wi-Fi QR blocks when configured.',
    paperWidthMm: 80,
    blocks: ['logo', 'business', 'address', 'order', 'items', 'totals', 'tender-change', 'qr-review', 'qr-menu', 'qr-wifi', 'thanks'],
  },
  {
    id: 'tpl-takeaway-delivery',
    name: 'Takeaway & Delivery',
    documentType: 'RECEIPT',
    description: 'Optimized for dispatch bags with barcode, Raast payment QR, and coupon.',
    paperWidthMm: 80,
    blocks: ['business', 'address', 'order', 'items', 'totals', 'tender-change', 'qr-payment', 'barcode', 'coupon', 'thanks'],
  },
  {
    id: 'tpl-fine-dining',
    name: 'Fine Dining Hospitality',
    documentType: 'RECEIPT',
    description: 'Clean hospitality styling with logo, service charge line, amount in words, and terms.',
    paperWidthMm: 80,
    blocks: ['logo', 'business', 'address', 'order', 'items', 'totals', 'amount-in-words', 'tender-change', 'terms', 'thanks'],
  },
  {
    id: 'tpl-kot-standard',
    name: 'KOT — Standard Kitchen',
    documentType: 'KOT',
    description: 'Table number, full floor/section name, course, boxed quantity, bold size-12 item name + Urdu Nastaleeq.',
    paperWidthMm: 80,
    blocks: ['order', 'items', 'urdu'],
  },
  {
    id: 'tpl-kot-big-qty',
    name: 'KOT — Big Qty Kitchen',
    documentType: 'KOT',
    description: 'High-visibility boxed quantity and bold size-12 non-stretched item lines.',
    paperWidthMm: 80,
    blocks: ['order', 'items', 'urdu'],
  },
  {
    id: 'tpl-kot-compact',
    name: 'KOT — Compact Counter',
    documentType: 'KOT',
    description: 'Compact kitchen ticket for fast-moving grill/bar counters.',
    paperWidthMm: 58,
    blocks: ['order', 'items'],
  },
  {
    id: 'tpl-kot-modifiers',
    name: 'KOT — Modifiers & Notes',
    documentType: 'KOT',
    description: 'Emphasizes modifiers, cooking notes, course, and bilingual Urdu dish names.',
    paperWidthMm: 80,
    blocks: ['order', 'items', 'urdu', 'text'],
  },
];

export function createDesignerBlock(type: DesignerBlockType, index = 0): DesignerBlock {
  const meta = BLOCK_PALETTE.find((p) => p.type === type);
  const isUrdu = type === 'urdu';
  return {
    id: `${type}-${index + 1}`,
    type,
    label: meta?.label || type,
    fontFamily: isUrdu ? 'JAMEEL_NASTALEEQ' : 'THERMAL_MONO',
    size: type === 'items' ? 12 : type === 'business' ? 14 : type === 'urdu' ? 12 : 10,
    bold: type === 'items' || type === 'business' || type === 'totals',
    align: ['logo', 'business', 'address', 'thanks', 'qr-review', 'qr-menu', 'qr-wifi', 'qr-payment', 'qr-fiscal', 'barcode'].includes(type)
      ? 'center'
      : 'left',
    visible: true,
    locked: type === 'items' || type === 'totals',
    boxWidthPx: type === 'logo' ? 200 : undefined,
    boxHeightPx: type === 'logo' ? 200 : undefined,
  };
}

export function buildBlocksFromPreset(presetId: string): DesignerBlock[] {
  const preset = TEMPLATE_GALLERY.find((t) => t.id === presetId) || TEMPLATE_GALLERY[0];
  return preset.blocks.map((b, i) => createDesignerBlock(b, i));
}

/**
 * Pure aspect-ratio contain-fit calculation for thermal logos.
 * Example: 400x200 logo inside 200x200 box => 200x100.
 */
export function fitLogoAspectRatio(
  naturalWidth: number,
  naturalHeight: number,
  boxWidth = 200,
  boxHeight = 200
): MeasuredLogoBox {
  const nw = Math.max(1, Math.round(naturalWidth));
  const nh = Math.max(1, Math.round(naturalHeight));
  const bw = Math.max(16, Math.round(boxWidth));
  const bh = Math.max(16, Math.round(boxHeight));
  const scale = Math.min(bw / nw, bh / nh, 1);
  return {
    naturalWidth: nw,
    naturalHeight: nh,
    boxWidth: bw,
    boxHeight: bh,
    renderedWidth: Math.max(1, Math.round(nw * scale)),
    renderedHeight: Math.max(1, Math.round(nh * scale)),
  };
}

/**
 * Converts integer rupees to clean English words (for Amount in Words block).
 */
export function amountToEnglishWords(amountRupees: number, currencyWord = 'Rupees'): string {
  const n = Math.round(amountRupees);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n === 0) return `Zero ${currencyWord} Only`;

  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const under1000 = (num: number): string => {
    const parts: string[] = [];
    if (num >= 100) {
      parts.push(`${ones[Math.floor(num / 100)]} Hundred`);
      num %= 100;
    }
    if (num >= 20) {
      parts.push(tens[Math.floor(num / 10)]);
      num %= 10;
    }
    if (num > 0) parts.push(ones[num]);
    return parts.join(' ');
  };

  const parts: string[] = [];
  let rem = n;
  const billions = Math.floor(rem / 1_000_000_000);
  if (billions) { parts.push(`${under1000(billions)} Billion`); rem %= 1_000_000_000; }
  const millions = Math.floor(rem / 1_000_000);
  if (millions) { parts.push(`${under1000(millions)} Million`); rem %= 1_000_000; }
  const thousands = Math.floor(rem / 1_000);
  if (thousands) { parts.push(`${under1000(thousands)} Thousand`); rem %= 1_000; }
  if (rem > 0) parts.push(under1000(rem));

  return `${parts.join(' ')} ${currencyWord} Only`;
}

function colsForPaper(widthMm: PaperWidthMm): number {
  if (widthMm === 58) return 32;
  if (widthMm === 72) return 40;
  return 42;
}

function padRow(left: string, right: string, cols: number): string {
  const l = left.trim();
  const r = right.trim();
  const gap = Math.max(1, cols - l.length - r.length);
  return `${l}${' '.repeat(gap)}${r}`.slice(0, cols);
}

function centerText(text: string, cols: number): string {
  const clean = text.trim();
  if (clean.length >= cols) return clean.slice(0, cols);
  const pad = Math.floor((cols - clean.length) / 2);
  return `${' '.repeat(pad)}${clean}`;
}

function fmtMoney(paisa: number, symbol = 'Rs'): string {
  const val = Math.round(paisa / 100);
  return `${symbol} ${val.toLocaleString('en-PK')}`;
}

function fnv1aHash(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Validates block schema server-side & client-side before saving or rendering.
 */
export function validateDesignerBlocks(
  documentType: DesignerDocumentType,
  blocks: DesignerBlock[]
): { ok: true } | { ok: false; error: string; message: string } {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return { ok: false, error: 'EMPTY_TEMPLATE_BLOCKS', message: 'Template must contain at least one block.' };
  }
  const hasItems = blocks.some((b) => b.type === 'items' && b.visible !== false);
  if (!hasItems) {
    return { ok: false, error: 'MISSING_ITEMS_BLOCK', message: 'Items block is required and must remain visible.' };
  }
  if (documentType === 'RECEIPT') {
    const hasTotals = blocks.some((b) => b.type === 'totals' && b.visible !== false);
    if (!hasTotals) {
      return { ok: false, error: 'MISSING_TOTALS_BLOCK', message: 'Totals block is required on receipts.' };
    }
  }
  for (const b of blocks) {
    if (!Number.isFinite(b.size) || b.size < 8 || b.size > 32) {
      return { ok: false, error: 'INVALID_FONT_SIZE', message: `Font size for "${b.label}" must be between 8pt and 32pt.` };
    }
    // KOT must never include payment or tax blocks
    if (documentType === 'KOT' && (b.type === 'totals' || b.type === 'tender-change' || b.type === 'qr-payment' || b.type === 'qr-fiscal')) {
      return { ok: false, error: 'KOT_PAYMENT_BLOCK_FORBIDDEN', message: `Block "${b.type}" is not permitted on Kitchen Order Tickets (KOT).` };
    }
  }
  return { ok: true };
}

/**
 * Single Canonical Renderer:
 * Produces the exact measured layout used by Live Canvas Preview, Thermal ESC/POS Printer, and WhatsApp Bill.
 */
export function renderCanonicalDocument(params: {
  blocks: DesignerBlock[];
  snapshot: CanonicalPrintSnapshot;
  paperWidthMm?: PaperWidthMm;
  templateRevision?: number;
}): CanonicalRenderResult {
  const { blocks, snapshot } = params;
  const paperWidthMm: PaperWidthMm = params.paperWidthMm ?? 80;
  const templateRevision = params.templateRevision ?? 1;
  const cols = colsForPaper(paperWidthMm);
  const rule = '-'.repeat(cols);
  const symbol = snapshot.currencySymbol || 'Rs';

  const validation = validateDesignerBlocks(snapshot.documentType, blocks);
  if (!validation.ok) return validation;

  // Phase 00 + Phase 04 hard lock: Receipt MUST have explicit finite financial fields (never silently print 0!)
  if (snapshot.documentType === 'RECEIPT') {
    if (typeof snapshot.subtotalPaisa !== 'number' || !Number.isFinite(snapshot.subtotalPaisa)) {
      return { ok: false, error: 'MISSING_REQUIRED_FINANCIAL_FIELD', message: 'Cannot render receipt: subtotalPaisa is missing.' };
    }
    if (typeof snapshot.totalPaisa !== 'number' || !Number.isFinite(snapshot.totalPaisa)) {
      return { ok: false, error: 'MISSING_REQUIRED_FINANCIAL_FIELD', message: 'Cannot render receipt: totalPaisa is missing.' };
    }
  }

  const taxPaisa = typeof snapshot.taxPaisa === 'number' && Number.isFinite(snapshot.taxPaisa) ? snapshot.taxPaisa : 0;
  const showTaxLine = Boolean(snapshot.taxConfigured && taxPaisa > 0);
  const showFiscalQr = Boolean(
    snapshot.documentType === 'RECEIPT' &&
    snapshot.taxConfigured &&
    taxPaisa > 0 &&
    (snapshot.fiscalQrPayload?.trim() || snapshot.fiscalInvoiceNo?.trim())
  );

  const renderedBlocks: CanonicalRenderedBlock[] = [];
  const plainTextLines: string[] = [];
  const hasSeparateUrduBlock = blocks.some((b) => b.type === 'urdu' && b.visible !== false);

  for (const block of blocks) {
    if (block.visible === false) continue;

    // Enforce KOT payment/header locks even on legacy saved blocks
    if (snapshot.documentType === 'KOT' && ['logo', 'business', 'address', 'totals', 'amount-in-words', 'tender-change', 'qr-fiscal', 'qr-payment'].includes(block.type)) {
      continue;
    }

    const blockLines: string[] = [];
    let logoBox: MeasuredLogoBox | undefined;
    let qrPayload: string | undefined;
    let qrCaption: string | undefined;
    let barcodeValue: string | undefined;
    let barcodeQuietZoneModules: number | undefined;

    switch (block.type) {
      case 'logo': {
        if (snapshot.logoWidthPx && snapshot.logoHeightPx) {
          logoBox = fitLogoAspectRatio(
            snapshot.logoWidthPx,
            snapshot.logoHeightPx,
            block.boxWidthPx ?? 200,
            block.boxHeightPx ?? 200
          );
          blockLines.push(`[LOGO ${logoBox.renderedWidth}x${logoBox.renderedHeight}]`);
        } else if (snapshot.logoDataUrl) {
          logoBox = fitLogoAspectRatio(200, 100, block.boxWidthPx ?? 200, block.boxHeightPx ?? 200);
          blockLines.push(`[LOGO ${logoBox.renderedWidth}x${logoBox.renderedHeight}]`);
        }
        break;
      }

      case 'business': {
        blockLines.push(centerText(snapshot.businessName || 'Restaurant', cols));
        break;
      }

      case 'address': {
        if (snapshot.address) blockLines.push(centerText(snapshot.address, cols));
        if (snapshot.phone) blockLines.push(centerText(`Tel: ${snapshot.phone}`, cols));
        break;
      }

      case 'order': {
        if (snapshot.documentType === 'KOT') {
          // KOT hard lock: table number, full floor/section name, time, waiter; NO sheet/branch/kitchen number!
          blockLines.push(centerText('KITCHEN ORDER (KOT)', cols));
          blockLines.push('='.repeat(cols));
          const timeStr = new Date(snapshot.createdAt).toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' });
          blockLines.push(padRow(`Order ${snapshot.orderNumber}`, timeStr, cols));
          blockLines.push(snapshot.tableName ? `Table: ${snapshot.tableName}` : snapshot.channel.replace(/_/g, ' '));
          if (snapshot.floorSectionName?.trim()) {
            blockLines.push(`Floor / Section: ${snapshot.floorSectionName.trim()}`);
          }
          if (snapshot.waiterOrCashier?.trim()) {
            blockLines.push(padRow('By', snapshot.waiterOrCashier.trim(), cols));
          }
          blockLines.push('='.repeat(cols));
        } else {
          blockLines.push(rule);
          blockLines.push(padRow(`Order: ${snapshot.orderNumber}`, snapshot.channel, cols));
          const dt = new Date(snapshot.createdAt).toLocaleString('en-GB');
          blockLines.push(padRow(dt, snapshot.tableName || 'Counter', cols));
          if (snapshot.floorSectionName?.trim()) {
            blockLines.push(padRow('Floor / Section', snapshot.floorSectionName.trim(), cols));
          }
          if (snapshot.customerName?.trim()) {
            blockLines.push(padRow('Guest', snapshot.customerName.trim(), cols));
          }
          blockLines.push(rule);
        }
        break;
      }

      case 'items': {
        const qtyCol = 10;
        if (snapshot.documentType === 'KOT') {
          blockLines.push(`${'QTY'.padEnd(qtyCol)}ITEM`);
          blockLines.push(rule);
          for (const it of snapshot.items) {
            const qtyBox = `[ ${it.qty} x ]`.padEnd(qtyCol);
            const halfTag = it.qty % 1 === 0.5 ? ' (Half)' : '';
            blockLines.push(`${qtyBox}${it.name}${halfTag}`);
            if (it.urduName?.trim()) {
              blockLines.push(`${' '.repeat(qtyCol)}${it.urduName.trim()}`);
            }
            blockLines.push(`${' '.repeat(qtyCol)}${it.course ? `Course: ${it.course}` : `Course ${it.courseNo || 1}`}`);
            if (it.modifiers && it.modifiers.length > 0) {
              const mods = it.modifiers.map((m) => (typeof m === 'string' ? m : m.label)).join(', ');
              blockLines.push(`${' '.repeat(qtyCol)}+ ${mods}`);
            }
            if (it.note?.trim()) {
              blockLines.push(`${' '.repeat(qtyCol)}NOTE: ${it.note.trim()}`);
            }
            blockLines.push(rule);
          }
          if (snapshot.orderNote?.trim()) {
            blockLines.push(`CHECK NOTE: ${snapshot.orderNote.trim()}`);
          }
        } else {
          for (const it of snapshot.items) {
            const qtyBox = `[ ${it.qty} x ]`;
            const lineAmt = typeof it.unitPricePaisa === 'number' ? fmtMoney(Math.round(it.unitPricePaisa * it.qty), symbol) : '';
            blockLines.push(padRow(`${qtyBox} ${it.name}`, lineAmt, cols));
            if (hasSeparateUrduBlock && it.urduName?.trim()) {
              blockLines.push(`   ${it.urduName.trim()}`);
            }
            if (it.modifiers && it.modifiers.length > 0) {
              const mods = it.modifiers.map((m) => (typeof m === 'string' ? m : m.label)).join(', ');
              blockLines.push(`   + ${mods}`.slice(0, cols));
            }
          }
        }
        break;
      }

      case 'urdu': {
        // Standalone Urdu summary marker when items already carry Urdu inline
        if (snapshot.documentType === 'KOT') {
          // Urdu lines are rendered directly beneath each item in Jameel Noori Nastaleeq
          continue;
        }
        const urduItems = snapshot.items.filter((i) => i.urduName?.trim());
        if (urduItems.length === 0) continue;
        // Already rendered beneath items in the items block when hasSeparateUrduBlock is true
        continue;
      }

      case 'totals': {
        blockLines.push(rule);
        blockLines.push(padRow('Subtotal', fmtMoney(snapshot.subtotalPaisa!, symbol), cols));
        if ((snapshot.discountPaisa || 0) > 0) {
          blockLines.push(padRow(discountLabel(snapshot.discountPaisa!, snapshot.discountPercentBps), `-${fmtMoney(snapshot.discountPaisa!, symbol)}`, cols));
        }
        if ((snapshot.serviceChargePaisa || 0) > 0) {
          blockLines.push(padRow(serviceChargeLabel(snapshot.serviceChargePaisa!, Math.max(0,(snapshot.subtotalPaisa||0)-(snapshot.discountPaisa||0)), snapshot.serviceChargeBps), fmtMoney(snapshot.serviceChargePaisa!, symbol), cols));
        }
        // HARD LOCK: No tax label if tax unconfigured or 0
        if (showTaxLine) {
          blockLines.push(padRow(snapshot.taxRateLabel || 'Tax', fmtMoney(taxPaisa, symbol), cols));
        }
        if ((snapshot.deliveryFeePaisa || 0) > 0) {
          blockLines.push(padRow('Delivery Fee', fmtMoney(snapshot.deliveryFeePaisa!, symbol), cols));
        }
        if ((snapshot.tipPaisa || 0) > 0) {
          blockLines.push(padRow('Tip', fmtMoney(snapshot.tipPaisa!, symbol), cols));
        }
        if ((snapshot.roundOffPaisa || 0) !== 0) blockLines.push(padRow('Round Off', roundOffSigned(snapshot.roundOffPaisa!, (p) => fmtMoney(p, symbol)), cols));
        blockLines.push(rule);
        blockLines.push(padRow('TOTAL DUE', fmtMoney(snapshot.totalPaisa!, symbol), cols));
        break;
      }

      case 'amount-in-words': {
        const words = amountToEnglishWords(Math.round((snapshot.totalPaisa || 0) / 100), snapshot.currencyWord || 'Rupees');
        if (words) blockLines.push(words);
        break;
      }

      case 'tender-change': {
        for (const t of snapshot.tenders || []) {
          blockLines.push(padRow(`Paid (${t.method})`, fmtMoney(t.amountPaisa, symbol), cols));
        }
        const totalTendered = (snapshot.tenders || []).reduce((s, t) => s + (t.amountPaisa || 0), 0);
        const derivedChange =
          typeof snapshot.changeDuePaisa === 'number'
            ? snapshot.changeDuePaisa
            : Math.max(0, totalTendered - (snapshot.totalPaisa || 0));
        if (derivedChange > 0) {
          blockLines.push(padRow('Change Returned', fmtMoney(derivedChange, symbol), cols));
        }
        break;
      }

      case 'qr-fiscal': {
        if (!showFiscalQr) continue;
        qrPayload = snapshot.fiscalQrPayload?.trim() || `FISCAL:${snapshot.fiscalProvider || 'TAX'}:${snapshot.fiscalInvoiceNo}`;
        qrCaption = `Fiscal Invoice: ${snapshot.fiscalInvoiceNo || 'Verified'}`;
        blockLines.push(centerText(`[FISCAL QR] ${qrCaption}`, cols));
        break;
      }

      case 'qr-review': {
        if (!snapshot.qrReviewUrl?.trim()) continue;
        qrPayload = snapshot.qrReviewUrl.trim();
        qrCaption = 'Scan to leave a Google Review';
        blockLines.push(centerText('[QR] Google Review', cols));
        break;
      }

      case 'qr-menu': {
        if (!snapshot.qrMenuUrl?.trim()) continue;
        qrPayload = snapshot.qrMenuUrl.trim();
        qrCaption = 'Scan for Digital Menu';
        blockLines.push(centerText('[QR] Digital Menu', cols));
        break;
      }

      case 'qr-wifi': {
        if (!snapshot.qrWifiSsid?.trim()) continue;
        const pass = snapshot.qrWifiPassword || '';
        qrPayload = `WIFI:T:${pass ? 'WPA' : 'nopass'};S:${snapshot.qrWifiSsid.trim()};P:${pass};;`;
        qrCaption = `Guest Wi-Fi: ${snapshot.qrWifiSsid.trim()}`;
        blockLines.push(centerText(`[QR] Wi-Fi: ${snapshot.qrWifiSsid.trim()}`, cols));
        break;
      }

      case 'qr-payment': {
        if (!snapshot.qrPaymentRaastId?.trim()) continue;
        qrPayload = snapshot.qrPaymentRaastId.trim();
        qrCaption = snapshot.qrPaymentLabel?.trim() || `Pay via Raast: ${qrPayload}`;
        blockLines.push(centerText(`[QR] ${qrCaption}`, cols));
        break;
      }

      case 'barcode': {
        const val = snapshot.barcodeValue?.trim() || snapshot.orderNumber;
        if (!val) continue;
        barcodeValue = val;
        barcodeQuietZoneModules = 10; // ISO/IEC 15417 minimum 10X quiet zone
        blockLines.push(centerText(`*${val}*`, cols));
        break;
      }

      case 'coupon': {
        if (!snapshot.couponText?.trim() && !block.customText?.trim()) continue;
        blockLines.push(rule);
        blockLines.push(centerText(block.customText?.trim() || snapshot.couponText!.trim(), cols));
        blockLines.push(rule);
        break;
      }

      case 'thanks': {
        const msg = block.customText?.trim() || snapshot.thankYouText?.trim() || 'Thank you for dining with us!';
        blockLines.push(centerText(msg, cols));
        break;
      }

      case 'terms': {
        const terms = block.customText?.trim() || snapshot.termsText?.trim();
        if (!terms) continue;
        blockLines.push(terms);
        break;
      }

      case 'text': {
        if (!block.customText?.trim()) continue;
        blockLines.push(block.customText.trim());
        break;
      }
    }

    if (blockLines.length === 0 && !logoBox && !qrPayload && !barcodeValue) continue;

    renderedBlocks.push({
      blockId: block.id,
      type: block.type,
      align: block.align,
      fontFamily: block.fontFamily,
      sizePt: block.size,
      bold: block.bold,
      lines: blockLines,
      logoBox,
      qrPayload,
      qrCaption,
      barcodeValue,
      barcodeQuietZoneModules,
    });
    plainTextLines.push(...blockLines);
  }

  const snapshotHash = fnv1aHash(JSON.stringify({ revision: templateRevision, paperWidthMm, lines: plainTextLines }));
  const whatsappText = plainTextLines.join('\n');

  return {
    ok: true,
    documentType: snapshot.documentType,
    paperWidthMm,
    cols,
    templateRevision,
    snapshotHash,
    taxLabelIncluded: showTaxLine,
    fiscalQrIncluded: showFiscalQr,
    renderedBlocks,
    plainTextLines,
    whatsappText,
    whatsappParityNotice:
      'WhatsApp bill uses the exact same canonical layout and figures as thermal print; physical thermal dot density and WhatsApp font/compression may differ slightly.',
  };
}

/**
 * Encodes a CanonicalRenderedDocument into raw ESC/POS bytes.
 * Enforces:
 * - KOT item lines use bold + double-height ONLY (GS ! 0x01, ~12pt, NEVER double-width stretch).
 * - Urdu text lines are skipped as raw UTF-8 (to prevent ESC/POS garbling) and replaced by raster bytes when provided.
 */
export function encodeCanonicalEscPosBytes(
  rendered: CanonicalRenderedDocument,
  options?: {
    includeDrawerKick?: boolean;
    logoRasterBytes?: Uint8Array | null;
    urduRasterByLine?: Map<string, Uint8Array>;
  }
): Uint8Array {
  const ESC = 0x1b;
  const GS = 0x1d;
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [new Uint8Array([ESC, 0x40, GS, 0x21, 0x00, ESC, 0x33, 36])];
  const hasArabicOrUrdu = (s: string) => /[\u0600-\u06FF]/.test(s);

  for (const blk of rendered.renderedBlocks) {
    if (blk.type === 'logo' && options?.logoRasterBytes) {
      chunks.push(new Uint8Array([ESC, 0x61, 0x01]), options.logoRasterBytes, new Uint8Array([ESC, 0x61, 0x00]));
      continue;
    }

    const alignByte = blk.align === 'center' ? 1 : blk.align === 'right' ? 2 : 0;
    chunks.push(new Uint8Array([ESC, 0x61, alignByte]));

    for (const line of blk.lines) {
      if (hasArabicOrUrdu(line)) {
        const raster = options?.urduRasterByLine?.get(line.trim());
        if (raster) chunks.push(raster);
        continue;
      }

      const isKotItemHeader = rendered.documentType === 'KOT' && blk.type === 'items' && line.trimStart().startsWith('[');
      if (isKotItemHeader) {
        // Bold + double-height ONLY (0x01) — never double-width stretch (0x10 / 0x11)
        chunks.push(new Uint8Array([ESC, 0x45, 0x01, GS, 0x21, 0x01]));
        chunks.push(enc.encode(`${line}\n`));
        chunks.push(new Uint8Array([GS, 0x21, 0x00, ESC, 0x45, 0x00]));
      } else {
        if (blk.bold) chunks.push(new Uint8Array([ESC, 0x45, 0x01]));
        chunks.push(enc.encode(`${line}\n`));
        if (blk.bold) chunks.push(new Uint8Array([ESC, 0x45, 0x00]));
      }
    }
    chunks.push(new Uint8Array([ESC, 0x61, 0x00]));
  }

  chunks.push(new Uint8Array([ESC, 0x32]), enc.encode('\n\n\n\n\n'), new Uint8Array([GS, 0x56, 0x42, 0x00]));
  if (options?.includeDrawerKick) {
    chunks.push(new Uint8Array([ESC, 0x70, 0x00, 0x19, 0xfa]));
  }

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}
