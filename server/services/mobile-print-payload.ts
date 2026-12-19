/**
 * Mobile (APK) print payload — server template hi print hoga.
 *
 * Assad (2026-12-19): APK ne print view ke apne template bana liye thay;
 * template wahi hon jo server par hain, wahi print de. Is liye APK ab
 * apna layout nahi banati: server yahan wahi builders chalata hai jo web
 * chalata hai (buildEscPosReceipt / buildEscPosPreBill / buildEscPosKot),
 * tenant ki server par saved branding + Print Designer bundle ke sath,
 * aur tayyar ESC/POS bytes APK ko bhej deta hai. APK sirf wohi bytes
 * Bluetooth/USB printer ko bhejti hai — ek template, har jagah wahi.
 */
import {
  buildEscPosKot,
  buildEscPosPreBill,
  buildEscPosReceipt,
  buildEscPosZReport,
  type ReceiptBranding,
} from '../../src/lib/hardware-hub.ts';
import type {
  BusinessBrandingProfile,
  BusinessProfileConfig,
  Order,
  ZReportSnapshot,
} from '../../src/types/rektrs.ts';

export type MobilePrintDocumentType = 'RECEIPT' | 'PRE_BILL' | 'KOT' | 'Z_REPORT';

export interface MobilePrintPayload {
  documentType: MobilePrintDocumentType;
  /** Tayyar ESC/POS bytes, base64 — APK seedha printer ko bhejti hai. */
  payloadBase64: string;
  /** Wahi template ka text preview — APK Bill View mein yahi dikhta hai. */
  previewText: string;
  /** 'PRINT_DESIGNER' jab server par saved designer template laga. */
  templateSource: 'PRINT_DESIGNER' | 'SERVER_BRANDING';
  byteLength: number;
}

/** Branding mapping bilkul waisi jaisi web (src/App.tsx) karti hai. */
export function serverReceiptBranding(params: {
  branchName: string;
  businessProfile?: BusinessBrandingProfile | null;
  enterpriseProfile?: BusinessProfileConfig | null;
}): ReceiptBranding {
  const bp = params.businessProfile;
  const ep = params.enterpriseProfile;
  return {
    businessName: bp?.businessName || ep?.brandName || params.branchName,
    header: bp?.receiptHeader || ep?.receiptHeader || '',
    footer: bp?.receiptFooter || ep?.receiptFooter || '',
    logoUrl: bp?.logoDataUrl || ep?.logoUrl || '',
    template: bp?.receiptTemplateDesign || 'CENTERED',
    phone: bp?.phone || '',
    address: bp?.address || '',
    ntn: bp?.ntn || '',
    strn: bp?.strn || '',
    posId: bp?.posRegistrationId || '',
    printFields: bp?.printFields || {},
    customHeaderFields: bp?.customHeaderFields || [],
    customFooterFields: bp?.customFooterFields || [],
    printDesigner: bp?.printDesigner || '',
    googleReviewUrl: bp?.googleReviewUrl || '',
    menuUrl: bp?.menuUrl || '',
    wifiQrText: bp?.wifiQrText || '',
    paymentQrText: bp?.paymentQrText || '',
  };
}

function designerBlocksSaved(branding: ReceiptBranding, doc: 'RECEIPT' | 'KOT'): boolean {
  const raw = branding.printDesigner;
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = JSON.parse(raw);
    if (doc === 'RECEIPT' && Array.isArray(parsed)) return parsed.length > 0;
    return Array.isArray(parsed?.[doc]?.blocks) && parsed[doc].blocks.length > 0;
  } catch {
    return false;
  }
}

export function buildMobilePrintPayload(params: {
  order: Order;
  branchName: string;
  businessProfile?: BusinessBrandingProfile | null;
  enterpriseProfile?: BusinessProfileConfig | null;
  documentType: MobilePrintDocumentType;
  waiterOrCashier?: string;
  tableLocation?: string;
}): MobilePrintPayload {
  const { order, branchName, documentType } = params;
  const branding = serverReceiptBranding(params);

  let built: { bytes: Uint8Array; textPreview: string };
  if (documentType === 'KOT') {
    built = buildEscPosKot(
      {
        orderNumber: order.orderNumber,
        channel: order.channel,
        tableName: order.tableName,
        tableLocation: params.tableLocation,
        waiterOrCashier: params.waiterOrCashier || order.waiterName || order.placedByName || 'Staff',
        items: order.items || [],
        orderNote: order.orderNote,
      },
      branchName,
      '80mm',
      undefined,
      branding
    );
  } else if (documentType === 'PRE_BILL') {
    // Pre-bill web par bhi receipt wali hi header/footer design use karta
    // hai (buildEscPosPreBill) — server par wahi builder, wahi branding.
    built = buildEscPosPreBill(
      {
        branchName,
        tableName: order.tableName || order.channel.replace(/_/g, ' '),
        guestsCount: order.guestsCount,
        items: order.items || [],
        subtotalPaisa: order.subtotalPaisa,
        discountPaisa: order.discountPaisa || 0,
        discountPercentBps: order.discountPercentBps,
        serviceChargePaisa: order.serviceChargePaisa || 0,
        serviceChargeBps: order.serviceChargeBps,
        roundOffPaisa: order.roundOffPaisa || 0,
        cashTaxPaisa: order.cashTaxPaisa ?? order.taxPaisa ?? 0,
        digitalTaxPaisa: order.digitalTaxPaisa ?? order.taxPaisa ?? 0,
        cashTotalPaisa: order.totalPaisa,
        digitalTotalPaisa: order.totalPaisa,
        customerName: order.customerName,
        dualTaxActive: false,
      },
      '80mm',
      branding
    );
  } else {
    built = buildEscPosReceipt(order, branchName, '80mm', false, branding);
  }

  const designerDoc = documentType === 'KOT' ? 'KOT' : 'RECEIPT';
  return {
    documentType,
    payloadBase64: Buffer.from(built.bytes).toString('base64'),
    previewText: built.textPreview,
    templateSource:
      documentType !== 'PRE_BILL' && designerBlocksSaved(branding, designerDoc)
        ? 'PRINT_DESIGNER'
        : 'SERVER_BRANDING',
    byteLength: built.bytes.length,
  };
}

/**
 * Z_REPORT server template payload — sealed Z snapshot se wahi web
 * builder (buildEscPosZReport) bytes + preview. APK sirf bytes print
 * karti hai, apna Z layout nahi banati.
 */
export function buildMobileZPrintPayload(params: {
  zReport: ZReportSnapshot;
  branchName: string;
}): MobilePrintPayload & { zReportId: string; shiftNumber: number } {
  const z = params.zReport;
  const built = buildEscPosZReport({
    branchName: params.branchName,
    shiftNumber: z.shiftNumber,
    cashierName: z.cashierName,
    isSealed: true,
    orderCount: z.orderCount || 0,
    grossSalesPaisa: z.grossSalesPaisa,
    discountsPaisa: z.discountsPaisa,
    taxPaisa: z.taxPaisa,
    serviceChargePaisa: z.serviceChargePaisa,
    netSalesPaisa: z.netSalesPaisa,
    cashSalesPaisa: z.cashSalesPaisa,
    digitalSalesPaisa: z.digitalSalesPaisa,
    udhaarSalesPaisa: z.udhaarSalesPaisa,
    openingFloatPaisa: z.openingFloatPaisa,
    payInPaisa: z.payInPaisa,
    payOutPaisa: z.payOutPaisa,
    cashDropPaisa: z.cashDropPaisa,
    retainedFloatPaisa: z.retainedFloatPaisa,
    denominations: z.denominations,
    expectedCashPaisa: z.expectedCashPaisa,
    countedCashPaisa: z.countedCashPaisa,
    variancePaisa: z.variancePaisa,
  });
  return {
    documentType: 'Z_REPORT',
    payloadBase64: Buffer.from(built.bytes).toString('base64'),
    previewText: built.textPreview,
    templateSource: 'SERVER_BRANDING',
    byteLength: built.bytes.length,
    zReportId: z.id,
    shiftNumber: z.shiftNumber,
  };
}
