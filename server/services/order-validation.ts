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
}): RecomputedOrderResult | ValidationErrorResult {
  const { items, catalog, branchName, happyHourActive, priceLevel } = params;
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, status: 400, error: 'EMPTY_ORDER', message: 'Add at least one item.' };
  }

  let subtotalPaisa = 0;
  const sanitizedItems: OrderItem[] = [];

  for (const line of items) {
    const qty = Number(line.qty);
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

    const basePrice = resolveMenuItemBasePricePaisa({
      item: cat,
      branchName,
      happyHourActive,
      priceLevel,
    });

    // Resolve modifier prices exclusively from catalog modifier groups on the server
    const catalogModOptions = (cat.modifierGroups || []).flatMap((g) => g.options || []);
    const verifiedModifiers = (Array.isArray(line.modifiers) ? line.modifiers : []).map((m) => {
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
    const effectiveUnit = Math.max(0, Math.round(basePrice + modSum));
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
export function validateOrderAuthorizations(params: {
  actorRole?: UserRole;
  hasValidManagerPin: boolean;
  taxExempt: boolean;
  subtotalPaisa: number;
  discountPaisa: number;
  lineDiscountSumPaisa?: number;
}): { ok: true } | ValidationErrorResult {
  const { actorRole, hasValidManagerPin, taxExempt, subtotalPaisa, discountPaisa, lineDiscountSumPaisa = 0 } = params;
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

  if (taxExempt && !isPrivileged) {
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
  const giftTotalsByCode = new Map<string, number>();
  for (const gcTender of tenders.filter((t) => t.method === 'GIFT_CARD' && t.amountPaisa > 0)) {
    const code = (gcTender.reference || '').trim().toUpperCase();
    giftTotalsByCode.set(code, (giftTotalsByCode.get(code) || 0) + Math.round(gcTender.amountPaisa));
  }
  for (const [code, requiredPaisa] of giftTotalsByCode.entries()) {
    const gc = giftCards.find((g) => g.code.toUpperCase() === code);
    if (!gc) {
      if (!offlineSyncReplay) {
        return {
          ok: false,
          status: 400,
          error: 'INVALID_GIFT_CARD',
          message: 'Enter a valid Gift Card code (e.g. REK-GC-1000).',
        };
      }
      syncConflicts.push(`Unknown Gift Card ${code} synced offline`);
    } else if (gc.balancePaisa < requiredPaisa) {
      if (!offlineSyncReplay) {
        return {
          ok: false,
          status: 409,
          error: 'GIFT_CARD_LOW_BALANCE',
          message: `Gift Card ${gc.code} balance Rs ${Math.round(gc.balancePaisa / 100)} is less than Rs ${Math.round(requiredPaisa / 100)}.`,
        };
      }
      syncConflicts.push(`Gift Card ${gc.code} overdrawn offline`);
      mutations.push(() => {
        gc.balancePaisa = 0;
      });
    } else {
      mutations.push(() => {
        gc.balancePaisa -= requiredPaisa;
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
