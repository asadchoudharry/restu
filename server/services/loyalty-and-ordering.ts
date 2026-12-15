import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type LoyaltyTierId = 'BRONZE' | 'SILVER' | 'GOLD' | 'VIP';

export interface LoyaltyTierRule {
  id: LoyaltyTierId;
  label: string;
  minLifetimePoints: number;
  earnMultiplier: number;
  freeDelivery: boolean;
  birthdayBonusPoints: number;
}

export interface LoyaltyProgramConfig {
  enabled: boolean;
  programName: string;
  earnUnitPaisa: number; // e.g., 10000 paisa (Rs. 100) => 1 base point
  pointValuePaisa: number; // e.g., 100 paisa (Rs. 1) per point redeemed
  minRedeemPoints: number;
  maxRedeemPctOfBill: number; // e.g., 50%
  expiryDays: number;
  tiers: LoyaltyTierRule[];
  updatedAt: string;
}

export interface LoyaltyWalletTransaction {
  id: string;
  type: 'POINTS_EARN' | 'POINTS_REDEEM' | 'POINTS_ADJUST' | 'WALLET_TOPUP' | 'WALLET_SPEND' | 'WALLET_REFUND';
  pointsDelta: number;
  walletDeltaPaisa: number;
  referenceId?: string;
  note: string;
  actor: string;
  createdAt: string;
}

export interface CustomerLoyaltyAccount {
  customerId: string;
  customerName: string;
  phone: string;
  pointsBalance: number;
  lifetimePoints: number;
  tier: LoyaltyTierId;
  walletBalancePaisa: number;
  transactions: LoyaltyWalletTransaction[];
  updatedAt: string;
}

export interface DeliveryZoneConfig {
  id: string;
  name: string;
  feePaisa: number;
  etaMinutes: number;
  active: boolean;
}

export interface OnlineStorefrontConfig {
  enabled: boolean;
  storefrontName: string;
  headline: string;
  bannerText: string;
  acceptsDelivery: boolean;
  acceptsPickup: boolean;
  acceptsDineInQr: boolean;
  openingTime: string;
  closingTime: string;
  minOrderPaisa: number;
  freeDeliveryThresholdPaisa: number;
  pickupEtaMinutes: number;
  deliveryEtaMinutes: number;
  acceptedPayments: Array<'CASH' | 'RAAST' | 'JAZZCASH' | 'EASYPAISA' | 'WALLET'>;
  deliveryZones: DeliveryZoneConfig[];
  updatedAt: string;
}

export interface DirectOnlineOrderRecord {
  id: string;
  trackingCode: string;
  fulfillmentType: 'DELIVERY' | 'PICKUP';
  customerName: string;
  customerPhone: string;
  deliveryAddress?: string;
  zoneId?: string;
  zoneName?: string;
  paymentMethod: string;
  items: Array<{ menuItemId: string; name: string; qty: number; unitPricePaisa: number; lineTotalPaisa: number }>;
  subtotalPaisa: number;
  deliveryFeePaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  status: 'RECEIVED' | 'ACCEPTED' | 'PREPARING' | 'DISPATCHED' | 'COMPLETED' | 'CANCELLED';
  createdAt: string;
}

export type FeedbackTag = 'FOOD_QUALITY' | 'SPEED' | 'PACKAGING' | 'STAFF' | 'VALUE' | 'AMBIANCE';

export interface CustomerFeedbackRecord {
  id: string;
  customerName: string;
  phone: string;
  orderId?: string;
  npsScore: number; // 0-10
  starRating: number; // 1-5
  tags: FeedbackTag[];
  comment: string;
  ownerReply?: string;
  repliedBy?: string;
  repliedAt?: string;
  createdAt: string;
}

export interface TenantLoyaltyOrderingState {
  loyaltyConfig: LoyaltyProgramConfig;
  accounts: Record<string, CustomerLoyaltyAccount>;
  storefront: OnlineStorefrontConfig;
  directOrders: DirectOnlineOrderRecord[];
  feedback: CustomerFeedbackRecord[];
}

const tenantStores = new DurableTenantStore<TenantLoyaltyOrderingState>('loyalty_and_ordering');

function defaultTiers(): LoyaltyTierRule[] {
  return [
    { id: 'BRONZE', label: 'Bronze Member', minLifetimePoints: 0, earnMultiplier: 1, freeDelivery: false, birthdayBonusPoints: 50 },
    { id: 'SILVER', label: 'Silver Club', minLifetimePoints: 500, earnMultiplier: 1.25, freeDelivery: false, birthdayBonusPoints: 150 },
    { id: 'GOLD', label: 'Gold Elite', minLifetimePoints: 2000, earnMultiplier: 1.5, freeDelivery: true, birthdayBonusPoints: 300 },
    { id: 'VIP', label: 'VIP Royal', minLifetimePoints: 5000, earnMultiplier: 2, freeDelivery: true, birthdayBonusPoints: 500 },
  ];
}


export function isTenantTaxFree(db?: RektrsDatabase): boolean {
  if (!db) return false;
  const ext = db as RektrsDatabase & {
    businessProfile?: { taxMode?: string; businessName?: string };
    enterpriseSuite?: { businessProfile?: { taxMode?: string; businessName?: string } };
  };
  return (
    ext.businessProfile?.taxMode === 'NONE' ||
    ext.enterpriseSuite?.businessProfile?.taxMode === 'NONE' ||
    db.taxConfig?.taxAuthority === 'NONE'
  );
}

export function getTenantLoyaltyState(tenantId: string, db?: RektrsDatabase): TenantLoyaltyOrderingState {
  let state = tenantStores.get(tenantId);
  if (!state) {
    const now = new Date().toISOString();
    const extDb = db as (RektrsDatabase & { businessProfile?: { businessName?: string }; enterpriseSuite?: { businessProfile?: { businessName?: string } } }) | undefined;
    const branchName = extDb?.businessProfile?.businessName || extDb?.enterpriseSuite?.businessProfile?.businessName || db?.branchName || 'Rektrs Restaurant';
    const seededAccounts: Record<string, CustomerLoyaltyAccount> = {};
    if (db?.customers?.length) {
      for (const c of db.customers.slice(0, 5)) {
        const pts = Math.max(0, Math.round((Math.floor((c.loyaltyCashbackPaisa || 0) / 100) || 120)));
        seededAccounts[c.id] = {
          customerId: c.id,
          customerName: c.name,
          phone: c.phone || '+923001112233',
          pointsBalance: pts,
          lifetimePoints: pts,
          tier: computeLoyaltyTier(pts, defaultTiers()),
          walletBalancePaisa: 0,
          transactions: [],
          updatedAt: now,
        };
      }
    }
    state = {
      loyaltyConfig: {
        enabled: true,
        programName: `${branchName} Rewards`,
        earnUnitPaisa: 10000, // Rs. 100 = 1 pt
        pointValuePaisa: 100, // 1 pt = Rs. 1
        minRedeemPoints: 50,
        maxRedeemPctOfBill: 50,
        expiryDays: 365,
        tiers: defaultTiers(),
        updatedAt: now,
      },
      accounts: seededAccounts,
      storefront: {
        enabled: true,
        storefrontName: branchName,
        headline: 'Order Direct & Save — Zero Aggregator Markup',
        bannerText: 'Free delivery on orders above Rs. 2,500',
        acceptsDelivery: true,
        acceptsPickup: true,
        acceptsDineInQr: true,
        openingTime: '11:00',
        closingTime: '23:59',
        minOrderPaisa: 50000, // Rs. 500
        freeDeliveryThresholdPaisa: 250000, // Rs. 2,500
        pickupEtaMinutes: 20,
        deliveryEtaMinutes: 40,
        acceptedPayments: ['CASH', 'RAAST', 'JAZZCASH', 'EASYPAISA', 'WALLET'],
        deliveryZones: [
          { id: 'zone-core', name: 'Zone A — Central (0–4 km)', feePaisa: 15000, etaMinutes: 30, active: true },
          { id: 'zone-mid', name: 'Zone B — Extended (4–8 km)', feePaisa: 25000, etaMinutes: 45, active: true },
          { id: 'zone-outer', name: 'Zone C — Suburbs (8–12 km)', feePaisa: 35000, etaMinutes: 60, active: true },
        ],
        updatedAt: now,
      },
      directOrders: [],
      feedback: [
        {
          id: 'fb-seed-1',
          customerName: 'Usman Tariq',
          phone: '+923009876543',
          npsScore: 10,
          starRating: 5,
          tags: ['FOOD_QUALITY', 'SPEED'],
          comment: 'Karahi aur naan bilkul garma garam aaye, delivery boht fast thi.',
          createdAt: now,
        },
        {
          id: 'fb-seed-2',
          customerName: 'Ayesha Khan',
          phone: '+923214445566',
          npsScore: 8,
          starRating: 4,
          tags: ['PACKAGING', 'VALUE'],
          comment: 'Packaging neat thi, raita extra mil jata to aur behtar hota.',
          createdAt: now,
        },
      ],
    };
    tenantStores.set(tenantId, state);
    state = tenantStores.get(tenantId)!;
  }
  return state;
}

export function computeLoyaltyTier(lifetimePoints: number, tiers: LoyaltyTierRule[]): LoyaltyTierId {
  const sorted = [...tiers].sort((a, b) => b.minLifetimePoints - a.minLifetimePoints);
  for (const t of sorted) {
    if (lifetimePoints >= t.minLifetimePoints) return t.id;
  }
  return 'BRONZE';
}

export function computePointsEarned(
  orderTotalPaisa: number,
  config: LoyaltyProgramConfig,
  tier: LoyaltyTierId
): number {
  if (!config.enabled || orderTotalPaisa <= 0 || config.earnUnitPaisa <= 0) return 0;
  const tierRule = config.tiers.find((t) => t.id === tier) || config.tiers[0];
  const basePoints = Math.floor(orderTotalPaisa / config.earnUnitPaisa);
  return Math.floor(basePoints * (tierRule?.earnMultiplier || 1));
}

export function ensureLoyaltyAccount(
  state: TenantLoyaltyOrderingState,
  customerId: string,
  customerName: string,
  phone: string
): CustomerLoyaltyAccount {
  const existing = state.accounts[customerId];
  if (existing) return existing;
  const now = new Date().toISOString();
  const created: CustomerLoyaltyAccount = {
    customerId,
    customerName: customerName.trim() || 'Guest Customer',
    phone: phone.trim() || '+923000000000',
    pointsBalance: 0,
    lifetimePoints: 0,
    tier: 'BRONZE',
    walletBalancePaisa: 0,
    transactions: [],
    updatedAt: now,
  };
  state.accounts[customerId] = created;
  return created;
}

export function earnLoyaltyPoints(
  state: TenantLoyaltyOrderingState,
  params: {
    customerId: string;
    customerName: string;
    phone: string;
    orderTotalPaisa: number;
    referenceId?: string;
    actor: string;
  }
): { account: CustomerLoyaltyAccount; pointsEarned: number } {
  const account = ensureLoyaltyAccount(state, params.customerId, params.customerName, params.phone);
  const pts = computePointsEarned(params.orderTotalPaisa, state.loyaltyConfig, account.tier);
  if (pts <= 0) return { account, pointsEarned: 0 };

  const now = new Date().toISOString();
  account.pointsBalance += pts;
  account.lifetimePoints += pts;
  account.tier = computeLoyaltyTier(account.lifetimePoints, state.loyaltyConfig.tiers);
  account.updatedAt = now;
  account.transactions.unshift({
    id: `ltx-${crypto.randomBytes(4).toString('hex')}`,
    type: 'POINTS_EARN',
    pointsDelta: pts,
    walletDeltaPaisa: 0,
    referenceId: params.referenceId,
    note: `Earned ${pts} pts on order (${(params.orderTotalPaisa / 100).toFixed(2)})`,
    actor: params.actor,
    createdAt: now,
  });
  return { account, pointsEarned: pts };
}

export function redeemLoyaltyPoints(
  state: TenantLoyaltyOrderingState,
  params: {
    customerId: string;
    pointsToRedeem: number;
    billTotalPaisa: number;
    referenceId?: string;
    actor: string;
  }
): { ok: true; account: CustomerLoyaltyAccount; discountPaisa: number } | { ok: false; error: string; message: string } {
  const account = state.accounts[params.customerId];
  if (!account) {
    return { ok: false, error: 'ACCOUNT_NOT_FOUND', message: 'Customer loyalty account not found.' };
  }
  const pts = Math.floor(params.pointsToRedeem);
  if (pts < state.loyaltyConfig.minRedeemPoints) {
    return {
      ok: false,
      error: 'MIN_REDEEM_NOT_MET',
      message: `Minimum ${state.loyaltyConfig.minRedeemPoints} points required to redeem.`,
    };
  }
  if (pts > account.pointsBalance) {
    return {
      ok: false,
      error: 'INSUFFICIENT_POINTS',
      message: `Customer only has ${account.pointsBalance} points available.`,
    };
  }
  const requestedDiscountPaisa = pts * state.loyaltyConfig.pointValuePaisa;
  const maxAllowedDiscountPaisa = Math.floor((params.billTotalPaisa * state.loyaltyConfig.maxRedeemPctOfBill) / 100);
  if (requestedDiscountPaisa > maxAllowedDiscountPaisa) {
    return {
      ok: false,
      error: 'EXCEEDS_BILL_CAP',
      message: `Redemption capped at ${state.loyaltyConfig.maxRedeemPctOfBill}% of bill (max ${(maxAllowedDiscountPaisa / 100).toFixed(2)}).`,
    };
  }

  const now = new Date().toISOString();
  account.pointsBalance -= pts;
  account.updatedAt = now;
  account.transactions.unshift({
    id: `ltx-${crypto.randomBytes(4).toString('hex')}`,
    type: 'POINTS_REDEEM',
    pointsDelta: -pts,
    walletDeltaPaisa: 0,
    referenceId: params.referenceId,
    note: `Redeemed ${pts} pts for ${(requestedDiscountPaisa / 100).toFixed(2)} discount`,
    actor: params.actor,
    createdAt: now,
  });
  return { ok: true, account, discountPaisa: requestedDiscountPaisa };
}

export function creditCustomerWallet(
  state: TenantLoyaltyOrderingState,
  params: {
    customerId: string;
    customerName: string;
    phone: string;
    amountPaisa: number;
    type?: 'WALLET_TOPUP' | 'WALLET_REFUND';
    note: string;
    referenceId?: string;
    actor: string;
  }
): CustomerLoyaltyAccount {
  const amt = Math.round(params.amountPaisa);
  if (!Number.isSafeInteger(amt) || amt <= 0) {
    throw new Error('Wallet credit amount must be a positive integer in paisa.');
  }
  const account = ensureLoyaltyAccount(state, params.customerId, params.customerName, params.phone);
  const now = new Date().toISOString();
  account.walletBalancePaisa += amt;
  account.updatedAt = now;
  account.transactions.unshift({
    id: `wtx-${crypto.randomBytes(4).toString('hex')}`,
    type: params.type || 'WALLET_TOPUP',
    pointsDelta: 0,
    walletDeltaPaisa: amt,
    referenceId: params.referenceId,
    note: params.note,
    actor: params.actor,
    createdAt: now,
  });
  return account;
}

export function debitCustomerWallet(
  state: TenantLoyaltyOrderingState,
  params: {
    customerId: string;
    amountPaisa: number;
    note: string;
    referenceId?: string;
    actor: string;
  }
): { ok: true; account: CustomerLoyaltyAccount } | { ok: false; error: string; message: string } {
  const account = state.accounts[params.customerId];
  if (!account) {
    return { ok: false, error: 'ACCOUNT_NOT_FOUND', message: 'Customer wallet not found.' };
  }
  const amt = Math.round(params.amountPaisa);
  if (!Number.isSafeInteger(amt) || amt <= 0) {
    return { ok: false, error: 'INVALID_AMOUNT', message: 'Debit amount must be positive.' };
  }
  if (amt > account.walletBalancePaisa) {
    return {
      ok: false,
      error: 'INSUFFICIENT_WALLET_BALANCE',
      message: `Insufficient wallet balance (${(account.walletBalancePaisa / 100).toFixed(2)} available).`,
    };
  }
  const now = new Date().toISOString();
  account.walletBalancePaisa -= amt;
  account.updatedAt = now;
  account.transactions.unshift({
    id: `wtx-${crypto.randomBytes(4).toString('hex')}`,
    type: 'WALLET_SPEND',
    pointsDelta: 0,
    walletDeltaPaisa: -amt,
    referenceId: params.referenceId,
    note: params.note,
    actor: params.actor,
    createdAt: now,
  });
  return { ok: true, account };
}

export function placePublicDirectOrder(
  state: TenantLoyaltyOrderingState,
  db: RektrsDatabase,
  payload: {
    fulfillmentType: 'DELIVERY' | 'PICKUP';
    customerName: string;
    customerPhone: string;
    deliveryAddress?: string;
    zoneId?: string;
    paymentMethod: string;
    items: Array<{ menuItemId: string; qty: number }>;
  }
): { ok: true; order: DirectOnlineOrderRecord } | { ok: false; error: string; message: string } {
  if (!state.storefront.enabled) {
    return { ok: false, error: 'STOREFRONT_CLOSED', message: 'Online direct ordering is currently paused.' };
  }
  if (!payload.customerName?.trim() || !payload.customerPhone?.trim()) {
    return { ok: false, error: 'MISSING_CUSTOMER', message: 'Customer name and phone number are required.' };
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return { ok: false, error: 'EMPTY_CART', message: 'At least one menu item is required.' };
  }

  const resolvedItems: DirectOnlineOrderRecord['items'] = [];
  let subtotalPaisa = 0;

  for (const line of payload.items) {
    const qty = Math.floor(Number(line.qty || 0));
    if (qty <= 0 || qty > 100) {
      return { ok: false, error: 'INVALID_QTY', message: 'Item quantity must be between 1 and 100.' };
    }
    const menuItem = db.catalog.find((m) => m.id === line.menuItemId);
    if (!menuItem) {
      return { ok: false, error: 'MENU_ITEM_NOT_FOUND', message: `Menu item ${line.menuItemId} not found.` };
    }
    if (menuItem.soldOut86) {
      return { ok: false, error: 'ITEM_SOLD_OUT', message: `${menuItem.name} is currently sold out.` };
    }
    const unitPricePaisa = menuItem.pricePaisa;
    const lineTotalPaisa = unitPricePaisa * qty;
    subtotalPaisa += lineTotalPaisa;
    resolvedItems.push({
      menuItemId: menuItem.id,
      name: menuItem.name,
      qty,
      unitPricePaisa,
      lineTotalPaisa,
    });
  }

  if (subtotalPaisa < state.storefront.minOrderPaisa) {
    return {
      ok: false,
      error: 'BELOW_MIN_ORDER',
      message: `Minimum order amount is Rs. ${(state.storefront.minOrderPaisa / 100).toFixed(0)}.`,
    };
  }

  let deliveryFeePaisa = 0;
  let zoneName: string | undefined;
  if (payload.fulfillmentType === 'DELIVERY') {
    if (!state.storefront.acceptsDelivery) {
      return { ok: false, error: 'DELIVERY_DISABLED', message: 'Delivery is currently disabled.' };
    }
    const zone = state.storefront.deliveryZones.find((z) => z.id === payload.zoneId && z.active)
      || state.storefront.deliveryZones.find((z) => z.active);
    if (!zone) {
      return { ok: false, error: 'NO_ACTIVE_ZONE', message: 'No active delivery zone available.' };
    }
    zoneName = zone.name;
    deliveryFeePaisa =
      state.storefront.freeDeliveryThresholdPaisa > 0 && subtotalPaisa >= state.storefront.freeDeliveryThresholdPaisa
        ? 0
        : zone.feePaisa;
  }

  // Strictly respect Pakistan Non-Filer / Without-Tax mode (0% tax)
  const isTaxFree = isTenantTaxFree(db);
  const taxBps = isTaxFree ? 0 : (payload.paymentMethod === 'CASH' ? (db.taxConfig?.cashTaxBps ?? 1600) : (db.taxConfig?.digitalTaxBps ?? 800));
  const taxPaisa = isTaxFree ? 0 : Math.round((subtotalPaisa * taxBps) / 10000);
  const totalPaisa = subtotalPaisa + deliveryFeePaisa + taxPaisa;

  const now = new Date().toISOString();
  const order: DirectOnlineOrderRecord = {
    id: `ord-web-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    trackingCode: `ZB-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    fulfillmentType: payload.fulfillmentType,
    customerName: payload.customerName.trim(),
    customerPhone: payload.customerPhone.trim(),
    deliveryAddress: payload.deliveryAddress?.trim(),
    zoneId: payload.zoneId,
    zoneName,
    paymentMethod: payload.paymentMethod || 'CASH',
    items: resolvedItems,
    subtotalPaisa,
    deliveryFeePaisa,
    taxPaisa,
    totalPaisa,
    status: 'RECEIVED',
    createdAt: now,
  };

  state.directOrders.unshift(order);
  if (state.directOrders.length > 200) state.directOrders.length = 200;
  return { ok: true, order };
}

export function computeNpsSummary(feedback: CustomerFeedbackRecord[]) {
  const total = feedback.length;
  if (total === 0) {
    return {
      totalResponses: 0,
      npsScore: 0,
      avgStarRating: 0,
      promoters: 0,
      passives: 0,
      detractors: 0,
      pendingReplies: 0,
      tagCounts: {} as Record<string, number>,
    };
  }
  let promoters = 0;
  let passives = 0;
  let detractors = 0;
  let starSum = 0;
  let pendingReplies = 0;
  const tagCounts: Record<string, number> = {};

  for (const fb of feedback) {
    if (fb.npsScore >= 9) promoters += 1;
    else if (fb.npsScore >= 7) passives += 1;
    else detractors += 1;
    starSum += fb.starRating;
    if (!fb.ownerReply) pendingReplies += 1;
    for (const t of fb.tags) {
      tagCounts[t] = (tagCounts[t] || 0) + 1;
    }
  }

  const npsScore = Math.round(((promoters - detractors) / total) * 100);
  const avgStarRating = Number((starSum / total).toFixed(2));
  return {
    totalResponses: total,
    npsScore,
    avgStarRating,
    promoters,
    passives,
    detractors,
    pendingReplies,
    tagCounts,
  };
}
