import type { BusinessBrandingProfile, OrderChannel } from '../types/rektrs.ts';

export interface ServiceChargeSettings {
  enabled: boolean;
  /** Basis points: 1000 = 10%. */
  bps: number;
  applyDineIn: boolean;
  applyTakeaway: boolean;
  applyDelivery: boolean;
}

export const DEFAULT_SERVICE_CHARGE_SETTINGS: ServiceChargeSettings = {
  enabled: false,
  bps: 1000,
  applyDineIn: true,
  applyTakeaway: false,
  applyDelivery: false,
};

const clampBps = (value: unknown, fallback: number): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(3000, Math.round(n)));
};

/** Read the Business Settings service-charge configuration, with safe defaults. */
export function resolveServiceChargeSettings(
  profile?: Partial<BusinessBrandingProfile> | null
): ServiceChargeSettings {
  if (!profile) return { ...DEFAULT_SERVICE_CHARGE_SETTINGS };
  return {
    enabled: profile.serviceChargeEnabled === true,
    bps: clampBps(profile.serviceChargeBps, DEFAULT_SERVICE_CHARGE_SETTINGS.bps),
    applyDineIn: profile.serviceChargeApplyDineIn !== false,
    applyTakeaway: profile.serviceChargeApplyTakeaway === true,
    applyDelivery: profile.serviceChargeApplyDelivery === true,
  };
}

/** Sanitise service-charge fields coming from the Business Settings form. */
export function sanitizeServiceChargeFields(
  input: Partial<BusinessBrandingProfile>,
  current: Partial<BusinessBrandingProfile>
): Pick<
  BusinessBrandingProfile,
  | 'serviceChargeEnabled'
  | 'serviceChargeBps'
  | 'serviceChargeApplyDineIn'
  | 'serviceChargeApplyTakeaway'
  | 'serviceChargeApplyDelivery'
> {
  const cur = resolveServiceChargeSettings(current);
  return {
    serviceChargeEnabled:
      typeof input.serviceChargeEnabled === 'boolean' ? input.serviceChargeEnabled : cur.enabled,
    serviceChargeBps: clampBps(input.serviceChargeBps, cur.bps),
    serviceChargeApplyDineIn:
      typeof input.serviceChargeApplyDineIn === 'boolean'
        ? input.serviceChargeApplyDineIn
        : cur.applyDineIn,
    serviceChargeApplyTakeaway:
      typeof input.serviceChargeApplyTakeaway === 'boolean'
        ? input.serviceChargeApplyTakeaway
        : cur.applyTakeaway,
    serviceChargeApplyDelivery:
      typeof input.serviceChargeApplyDelivery === 'boolean'
        ? input.serviceChargeApplyDelivery
        : cur.applyDelivery,
  };
}

/**
 * Configured service-charge rate (bps) for a channel, or 0 when the setting
 * is off / does not cover that channel. Aggregator orders never carry the
 * restaurant's own service charge.
 */
export function serviceChargeBpsForChannel(
  settings: ServiceChargeSettings,
  channel?: OrderChannel | string | null
): number {
  if (!settings.enabled || settings.bps <= 0) return 0;
  switch (channel) {
    case 'DINE_IN':
    case 'QR_GUEST':
      return settings.applyDineIn ? settings.bps : 0;
    case 'TAKEAWAY':
    case 'WEBSTORE':
      return settings.applyTakeaway ? settings.bps : 0;
    case 'DELIVERY':
      return settings.applyDelivery ? settings.bps : 0;
    default:
      return 0;
  }
}

/** Service charge in paisa on the discounted net subtotal. */
export function computeServiceChargePaisa(
  netSubtotalPaisa: number,
  settings: ServiceChargeSettings,
  channel?: OrderChannel | string | null,
  waived = false
): number {
  if (waived) return 0;
  const bps = serviceChargeBpsForChannel(settings, channel);
  if (bps <= 0) return 0;
  return Math.round((Math.max(0, netSubtotalPaisa) * bps) / 10000);
}

export function formatServiceChargePct(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}%`;
}
