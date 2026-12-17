import type {
  CorporateAccount,
  Customer,
  GiftCard,
  MenuItem,
  OrderItem,
  PriceLevel,
  TenderLine,
  UserRole,
} from '../../src/types/rektrs.ts';
import { resolveMenuItemBasePricePaisa } from './enterprise-ops.ts';
import { checkGiftCardRedeemable, parseGiftCardReference } from './gift-card-security.ts';
import {
  hasUnifiedPricingRules,
  resolveUnifiedItemPrice,
  type PricingChannel,
} from './unified-franchise-pricing-engine.ts';

export interface RecomputedOrderResult {
  ok: true;
  sanitizedItems: OrderItem[];
  subtotalPaisa: number;
}

export interface ValidationErrorResult {
  ok: false;
  status: number;
  error: string;
  message: string;
}

/**
 * Strictly recomputes item unit prices, modifier surcharges, and line totals
 * exclusively from the server-side catalog. Client-supplied prices are never trusted.
 */
export function recomputeOrderItemsServerSide(params: {
  items: OrderItem[];
  catalog: MenuItem[];
  branchName: string;
  happyHourActive: boolean;
  priceLevel?: PriceLevel;
  allowLineDiscounts?: boolean;
  tenantId?: string;
  branchId?: string;
  franchiseId?: string;
  channel?: PricingChannel;
  atIso?: string;
}): RecomputedOrderResult | ValidationErrorResult {
  const {
    items,
    catalog,
    branchName,
    happyHourActive,
    priceLevel,
    tenantId,
    branchId,
    franchiseId,
    channel,
    atIso,
  } = params;
  const useUnifiedPricing = Boolean(tenantId && hasUnifiedPricingRules(tenantId));
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, status: 400, error: 'EMPTY_ORDER', message: 'Add at least one item.' };
  }

  let subtotalPaisa = 0;
  const sanitizedItems: OrderItem[] = [];

  for (const line of items) {
    const qty = Math.round(Number(line.qty) * 100) / 100; // half/decimal portions (0.5) allowed, price prorata
    if (!Number.isFinite(qty) || qty <= 0 || qty > 500) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_QUANTITY',
        message: `Invalid item quantity for "${line.name || line.itemId}".`,
      };
    }

    const cat = catalog.find((c) => c.id === line.itemId);
    if (!cat) {
      return {
        ok: false,
        status: 400,
        error: 'UNKNOWN_MENU_ITEM',
        message: `Menu item "${line.itemId}" does not exist in this branch catalog.`,
      };
    }

    if (cat.soldOut86) {
      return {
        ok: false,
        status: 409,
        error: 'ITEM_SOLD_OUT_86',
        message: `"${cat.name}" is currently marked 86 (Sold Out) and cannot be ordered.`,
      };
    }

    let effectiveUnit = 0;
    let verifiedModifiers: NonNullable<OrderItem['modifiers']> = [];

    if (useUnifiedPricing && tenantId) {
      const resolvedChannel: PricingChannel =
        channel ||
        (priceLevel === 'TAKEAWAY'
          ? 'TAKEAWAY'
          : priceLevel === 'DELIVERY'
            ? 'DELIVERY'
            : priceLevel === 'VIP'
              ? 'VIP_LOUNGE'
              : 'DINE_IN');
      const unified = resolveUnifiedItemPrice(tenantId, {
        item: cat,
        branchName,
        branchId,
        franchiseId,
        channel: resolvedChannel,
        happyHourActive,
        priceLevel,
        modifiers: Array.isArray(line.modifiers) ? line.modifiers : [],
        atIso,
      });
      verifiedModifiers = (Array.isArray(line.modifiers) ? line.modifiers : []).map((m, idx) => ({
        ...m,
        pricePaisa: unified.resolvedModifiers[idx]?.resolvedPricePaisa ?? 0,
      }));
      effectiveUnit = Math.max(0, Math.round(unified.unitPricePaisa));
    } else {
      const basePrice = resolveMenuItemBasePricePaisa({
        item: cat,
        branchName,
        happyHourActive,
        priceLevel,
      });

      // Resolve modifier prices exclusively from catalog modifier groups on the server
      const catalogModOptions = (cat.modifierGroups || []).flatMap((g) => g.options || []);
      verifiedModifiers = (Array.isArray(line.modifiers) ? line.modifiers : []).map((m) => {
        const matchedOpt = catalogModOptions.find(
          (opt) =>
            (m.optionId && opt.id === m.optionId) ||
            opt.label.trim().toLowerCase() === (m.label || '').trim().toLowerCase()
        );
        return {
          ...m,
          pricePaisa: matchedOpt ? Math.max(0, Math.round(matchedOpt.pricePaisa)) : 0,
        };
      });

      const modSum = verifiedModifiers.reduce((sum, m) => sum + m.pricePaisa, 0);
      effectiveUnit = Math.max(0, Math.round(basePrice + modSum));
    }
    const lineGross = Math.round(effectiveUnit * qty);
    const rawLineDiscount = Math.max(0, Math.round(Number(line.discountPaisa) || 0));
    if (rawLineDiscount > lineGross) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_LINE_DISCOUNT',
        message: `Line discount on "${cat.name}" cannot exceed item subtotal.`,
      };
    }

    subtotalPaisa += lineGross - rawLineDiscount;
    sanitizedItems.push({
      ...line,
      name: cat.name,
      urduName: cat.urduName,
      station: cat.station,
      prepMinutes: cat.prepMinutes,
      qty,
      modifiers: verifiedModifiers,
      unitPricePaisa: effectiveUnit,
      discountPaisa: rawLineDiscount,
    });
  }

  return { ok: true, sanitizedItems, subtotalPaisa };
}

/**
 * Enforces server-side authorization rules for tax-exempt overrides and large manual discounts.
 */
/**
 * Whether this tenant actually charges tax on an order. A No-Tax /
 * unregistered business, or one with no configured fiscal rates, charges
 * exactly 0 — a stray taxExempt flag there is meaningless and must never
 * demand Manager/Owner authorization at checkout.
 */
export function isOrderTaxChargeable(params: {
  taxConfig?: { taxAuthority?: string; cashTaxBps?: number; digitalTaxBps?: number } | null;
  profile?: { taxMode?: string; taxRegistered?: boolean; flatTaxRatePct?: number } | null;
  dualTaxEnabled: boolean;
  zatcaEnabled: boolean;
}): boolean {
  const { taxConfig, profile, dualTaxEnabled, zatcaEnabled } = params;
  if (profile && (profile.taxMode === 'NONE' || profile.taxRegistered === false)) return false;
  if (!dualTaxEnabled && !zatcaEnabled) return false;
  if (profile?.taxMode === 'VAT_FLAT') {
    return Math.round(Math.max(0, Number(profile.flatTaxRatePct ?? 15)) * 100) > 0;
  }
  const authority = String(taxConfig?.taxAuthority || '').toUpperCase();
  return authority !== '' && authority !== 'NONE' &&
    ((taxConfig?.cashTaxBps || 0) > 0 || (taxConfig?.digitalTaxBps || 0) > 0);
}

export function validateOrderAuthorizations(params: {
  actorRole?: UserRole;
  hasValidManagerPin: boolean;
  taxExempt: boolean;
  subtotalPaisa: number;
  discountPaisa: number;
  lineDiscountSumPaisa?: number;
  /** False when the tenant has no configured tax: exempt flag is ignored. */
  taxConfigured?: boolean;
}): { ok: true } | ValidationErrorResult {
  const { actorRole, hasValidManagerPin, taxExempt, subtotalPaisa, discountPaisa, lineDiscountSumPaisa = 0, taxConfigured } = params;
  const isPrivileged =
    hasValidManagerPin ||
    actorRole === 'OWNER' ||
    actorRole === 'MANAGER' ||
    actorRole === 'PLATFORM_ADMIN';

  if (!Number.isFinite(discountPaisa) || discountPaisa < 0) {
    return { ok: false, status: 400, error: 'INVALID_DISCOUNT', message: 'Discount amount cannot be negative.' };
  }
  if (discountPaisa > subtotalPaisa) {
    return {
      ok: false,
      status: 400,
      error: 'DISCOUNT_EXCEEDS_SUBTOTAL',
      message: 'Discount cannot exceed order subtotal.',
    };
  }

  if (taxExempt && taxConfigured !== false && !isPrivileged) {
    return {
      ok: false,
      status: 403,
      error: 'MANAGER_AUTH_REQUIRED',
      message: 'Tax-exempt override requires Manager or Owner authorization.',
    };
  }

  const totalDiscount = discountPaisa + Math.max(0, lineDiscountSumPaisa);
  const maxCashierDiscount = Math.round(subtotalPaisa * 0.2);
  if (totalDiscount > maxCashierDiscount && !isPrivileged) {
    return {
      ok: false,
      status: 403,
      error: 'MANAGER_AUTH_REQUIRED',
      message: 'Discounts above 20% require Manager or Owner authorization.',
    };
  }

  return { ok: true };
}

export interface PlannedTenderCommit {
  ok: true;
  paidSum: number;
  syncConflicts: string[];
  offlineCreditBreachAudit?: string;
  udhaarOverrideAudit?: string;
  commit: () => void;
}

/**
 * Two-phase atomic tender validation: validates ALL tender amounts, total coverage,
 * loyalty wallet, aggregated gift card codes, Udhaar credit limit, and Corporate Khata
 * employee daily cap BEFORE mutating a single balance.
 * If any check fails, ZERO customer/gift-card/corporate balances are modified.
 */
export function validateAndPlanTenderMutations(params: {
  tenders: TenderLine[];
  totalPaisa: number;
  appliedLoyalty: number;
  customerId?: string;
  corporateId?: string;
  corporateEmployeeId?: string;
  customers: Customer[];
  giftCards: GiftCard[];
  corporates: CorporateAccount[];
  m07Active: boolean;
  offlineSyncReplay?: boolean;
  udhaarManagerOverride?: { verified: boolean; managerName: string };
}): PlannedTenderCommit | ValidationErrorResult {
  const {
    tenders,
    totalPaisa,
    appliedLoyalty,
    customerId,
    corporateId,
    corporateEmployeeId,
    customers,
    giftCards,
    corporates,
    m07Active,
    offlineSyncReplay = false,
    udhaarManagerOverride,
  } = params;

  if (!Array.isArray(tenders)) {
    return { ok: false, status: 400, error: 'INVALID_TENDERS', message: 'Tender lines must be an array.' };
  }

  for (const t of tenders) {
    if (!Number.isFinite(t.amountPaisa) || t.amountPaisa < 0) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_TENDER_AMOUNT',
        message: 'Tender amounts must be non-negative integers.',
      };
    }
  }

  const paidSum = tenders.reduce((s, t) => s + Math.round(t.amountPaisa), 0);
  if (paidSum < totalPaisa) {
    return {
      ok: false,
      status: 400,
      error: 'INSUFFICIENT_TENDER',
      message: `Tendered Rs ${(paidSum / 100).toFixed(0)} is less than total Rs ${(totalPaisa / 100).toFixed(0)}.`,
    };
  }

  const syncConflicts: string[] = [];
  const mutations: Array<() => void> = [];
  let offlineCreditBreachAudit: string | undefined;
  let udhaarOverrideAudit: string | undefined;

  // 1. Validate Loyalty Wallet
  if (appliedLoyalty > 0) {
    const lCust = customers.find((c) => c.id === customerId);
    if (!lCust || lCust.loyaltyCashbackPaisa < appliedLoyalty) {
      if (!offlineSyncReplay) {
        return {
          ok: false,
          status: 400,
          error: 'INSUFFICIENT_LOYALTY',
          message: 'Insufficient loyalty cashback wallet balance.',
        };
      }
      syncConflicts.push('Loyalty wallet mismatch on offline replay');
    } else {
      mutations.push(() => {
        lCust.loyaltyCashbackPaisa -= appliedLoyalty;
      });
    }
  }

  // 2. Validate Gift Cards (aggregated by card code to prevent same-order double spend)
  const giftTotalsByCode = new Map<string, { requiredPaisa: number; pin?: string }>();
  for (const gcTender of tenders.filter((t) => t.method === 'GIFT_CARD' && t.amountPaisa > 0)) {
    const { code, pin } = parseGiftCardReference(gcTender.reference);
    const entry = giftTotalsByCode.get(code) || { requiredPaisa: 0, pin };
    entry.requiredPaisa += Math.round(gcTender.amountPaisa);
    if (pin) entry.pin = pin;
    giftTotalsByCode.set(code, entry);
  }
  for (const [code, { requiredPaisa, pin }] of giftTotalsByCode.entries()) {
    const gc = giftCards.find((g) => g.code.toUpperCase() === code);
    if (!gc) {
      if (!offlineSyncReplay) {
        return {
          ok: false,
          status: 400,
          error: 'INVALID_GIFT_CARD',
          message: 'Enter a valid gift card code and PIN exactly as issued.',
        };
      }
      syncConflicts.push('Unknown gift card synced offline');
      continue;
    }
    const redeemable = checkGiftCardRedeemable(gc, pin);
    if (!redeemable.ok) {
      if (!offlineSyncReplay) {
        return { ok: false, status: 409, error: redeemable.error, message: redeemable.message };
      }
      // A frozen/voided/expired card must never spend, even on offline replay.
      syncConflicts.push(`Gift card rejected on offline replay: ${redeemable.error}`);
      continue;
    }
    if (gc.balancePaisa < requiredPaisa) {
      if (!offlineSyncReplay) {
        return {
          ok: false,
          status: 409,
          error: 'GIFT_CARD_LOW_BALANCE',
          message: `Gift card balance Rs ${Math.round(gc.balancePaisa / 100)} is less than Rs ${Math.round(requiredPaisa / 100)}.`,
        };
      }
      syncConflicts.push('Gift card overdrawn offline');
      mutations.push(() => {
        gc.balancePaisa = 0;
        gc.redeemedPaisa = (gc.redeemedPaisa || 0) + requiredPaisa;
      });
    } else {
      mutations.push(() => {
        gc.balancePaisa -= requiredPaisa;
        gc.redeemedPaisa = (gc.redeemedPaisa || 0) + requiredPaisa;
        if (gc.balancePaisa === 0) gc.status = 'REDEEMED';
      });
    }
  }

  // 3. Validate Udhaar Khata (summed across any multiple UDHAAR tender lines)
  const udhaarTotal = tenders
    .filter((t) => t.method === 'UDHAAR' && t.amountPaisa > 0)
    .reduce((sum, t) => sum + Math.round(t.amountPaisa), 0);
  if (udhaarTotal > 0) {
    const cust = customers.find((c) => c.id === customerId);
    if (!cust) {
      return {
        ok: false,
        status: 400,
        error: 'CUSTOMER_REQUIRED',
        message: 'Select a customer for Udhaar Khata.',
      };
    }
    if (cust.currentDuePaisa + udhaarTotal > cust.creditLimitPaisa) {
      if (udhaarManagerOverride?.verified) {
        udhaarOverrideAudit = `Manager ${udhaarManagerOverride.managerName} approved one-time Udhaar limit override for ${cust.name} (Due Rs ${Math.round((cust.currentDuePaisa + udhaarTotal) / 100)} > Limit Rs ${Math.round(cust.creditLimitPaisa / 100)}).`;
      } else if (!offlineSyncReplay) {
        return {
          ok: false,
          status: 409,
          error: 'CREDIT_LIMIT_EXCEEDED',
          message: `${cust.name} credit limit exceeded (Due Rs ${cust.currentDuePaisa / 100} + New Rs ${udhaarTotal / 100} > Limit Rs ${cust.creditLimitPaisa / 100}). Enter Manager PIN for one-time override.`,
        };
      } else {
        syncConflicts.push(`${cust.name} credit limit breached during offline edge queue`);
        offlineCreditBreachAudit = `Synced offline order exceeding ${cust.name} Khata limit (Due Rs ${Math.round((cust.currentDuePaisa + udhaarTotal) / 100)} > Limit Rs ${Math.round(cust.creditLimitPaisa / 100)}).`;
      }
    }
    mutations.push(() => {
      cust.currentDuePaisa += udhaarTotal;
    });
  }

  // 4. Validate Corporate Khata + Employee Daily Cap
  const corpTotal = tenders
    .filter((t) => t.method === 'CORPORATE_KHATA' && t.amountPaisa > 0)
    .reduce((sum, t) => sum + Math.round(t.amountPaisa), 0);
  if (corpTotal > 0) {
    if (!m07Active) {
      return {
        ok: false,
        status: 403,
        error: 'MODULE_NOT_ACTIVE',
        message: 'Corporate Khata module M-07 is not active.',
      };
    }
    const corp = corporates.find((c) => c.id === corporateId);
    if (!corp) {
      return {
        ok: false,
        status: 400,
        error: 'CORPORATE_REQUIRED',
        message: 'Select a corporate account.',
      };
    }
    if (corp.unbilledBalancePaisa + corpTotal > corp.creditLimitPaisa) {
      if (!offlineSyncReplay) {
        return {
          ok: false,
          status: 409,
          error: 'CORPORATE_LIMIT_EXCEEDED',
          message: 'Corporate credit limit exceeded.',
        };
      }
      syncConflicts.push(`${corp.companyName} limit breached offline`);
    }
    if (corporateEmployeeId) {
      const emp = corp.employees.find((e) => e.id === corporateEmployeeId);
      if (emp) {
        const spent = emp.dailySpentPaisa || 0;
        if (spent + corpTotal > emp.dailyCapPaisa) {
          if (!offlineSyncReplay) {
            return {
              ok: false,
              status: 409,
              error: 'CORPORATE_EMP_CAP_EXCEEDED',
              message: `${emp.name} daily meal cap exceeded (Used Rs ${Math.round(spent / 100)} + Rs ${Math.round(corpTotal / 100)} > Cap Rs ${Math.round(emp.dailyCapPaisa / 100)}).`,
            };
          }
          syncConflicts.push(`${emp.name} daily cap exceeded offline`);
        }
        mutations.push(() => {
          emp.dailySpentPaisa = (emp.dailySpentPaisa || 0) + corpTotal;
        });
      }
    }
    mutations.push(() => {
      corp.unbilledBalancePaisa += corpTotal;
    });
  }

  return {
    ok: true,
    paidSum,
    syncConflicts,
    offlineCreditBreachAudit,
    udhaarOverrideAudit,
    commit: () => {
      for (const fn of mutations) fn();
    },
  };
}
