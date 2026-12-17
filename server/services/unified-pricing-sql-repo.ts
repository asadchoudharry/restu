import type {
  OrderPriceSnapshot,
  TenantUnifiedPricingState,
  UnifiedPricingAuditEntry,
  UnifiedPricingPolicy,
  UnifiedPricingRule,
  UnifiedPromotionRule,
} from './unified-franchise-pricing-engine.ts';

export interface PricingPgClient {
  query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export const VALID_CURRENCIES = new Set(['PKR', 'SAR', 'AED', 'KWD', 'BHD', 'GBP']);
export const VALID_TAX_MODES = new Set(['TAX_EXCLUSIVE', 'TAX_INCLUSIVE']);
export const VALID_ROUNDING_MODES = new Set([
  'NONE',
  'NEAREST_100',
  'NEAREST_500',
  'NEAREST_1000',
  'UP_100',
  'DOWN_100',
]);
export const VALID_SCOPES = new Set(['HQ', 'FRANCHISE', 'BRANCH']);
export const VALID_CHANNELS = new Set([
  'ALL',
  'DINE_IN',
  'TAKEAWAY',
  'DELIVERY',
  'ONLINE_DIRECT',
  'AGGREGATOR',
  'FOODPANDA',
  'VIP_LOUNGE',
]);
export const VALID_TARGET_TYPES = new Set(['ITEM', 'VARIANT', 'MODIFIER', 'COMBO', 'CATEGORY', 'ALL']);
export const VALID_RULE_TYPES = new Set(['INHERIT', 'OVERRIDE', 'PERCENT_ADJUST', 'ABSOLUTE_ADJUST']);
export const VALID_RULE_STATUSES = new Set(['ACTIVE', 'PENDING_APPROVAL', 'REJECTED', 'EXPIRED']);
export const VALID_PROMO_LEVELS = new Set(['ITEM', 'ORDER']);
export const VALID_STACKING_MODES = new Set(['EXCLUSIVE', 'STACKABLE']);
export const VALID_PROMO_DISCOUNT_TYPES = new Set(['PERCENT_BPS', 'FIXED_PAISA', 'PERCENT', 'FLAT_PAISA']);
export const VALID_BUNDLE_ACK_STATUSES = new Set([
  'ACTIVATED',
  'FALLBACK_LKG',
  'REJECTED_CORRUPT',
  'REJECTED_EXPIRED',
]);

export interface TerminalBundleAckRecord {
  tenantId: string;
  branchId: string;
  terminalId: string;
  franchiseId?: string;
  bundleVersion: number;
  bundleChecksumSha256: string;
  currency: string;
  fiscalTaxRateBps: number;
  effectiveFrom: string;
  expiresAt: string;
  status: 'ACTIVATED' | 'FALLBACK_LKG' | 'REJECTED_CORRUPT' | 'REJECTED_EXPIRED';
  detailMessage?: string;
  activatedAt: string;
  lastReconciledAt?: string;
  updatedAt: string;
}

/**
 * Explicit opt-in gate (ADR-001). Never auto-activates on DATABASE_URL alone
 * so there are never dual independent writers before owner cutover approval.
 */
export function isPricingSqlWriteThroughEnabled(): boolean {
  return String(process.env.RESTU_PRICING_SQL_WRITE_THROUGH || '').toLowerCase() === 'true';
}

export function validatePricingPolicyEnums(policy: Partial<UnifiedPricingPolicy>): {
  ok: true;
} | {
  ok: false;
  error: 'INVALID_PRICING_ENUM';
  message: string;
} {
  if (policy.currencyCode !== undefined && !VALID_CURRENCIES.has(policy.currencyCode)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Unsupported currencyCode "${policy.currencyCode}".`,
    };
  }
  if (policy.taxMode !== undefined && !VALID_TAX_MODES.has(policy.taxMode)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Unsupported taxMode "${policy.taxMode}".`,
    };
  }
  if (policy.roundingRule !== undefined && !VALID_ROUNDING_MODES.has(policy.roundingRule)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Unsupported roundingRule "${policy.roundingRule}".`,
    };
  }
  if (policy.serviceChargeChannels !== undefined) {
    for (const ch of policy.serviceChargeChannels) {
      if (!VALID_CHANNELS.has(ch)) {
        return {
          ok: false,
          error: 'INVALID_PRICING_ENUM',
          message: `Unsupported serviceChargeChannel "${ch}".`,
        };
      }
    }
  }
  return { ok: true };
}

export function validatePricingRuleEnums(rule: {
  scopeType?: string;
  channel?: string;
  targetType?: string;
  overrideMode?: string;
  status?: string;
}): { ok: true } | { ok: false; error: 'INVALID_PRICING_ENUM'; message: string } {
  if (rule.scopeType !== undefined && !VALID_SCOPES.has(rule.scopeType)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid scopeType "${rule.scopeType}". Expected HQ | FRANCHISE | BRANCH.`,
    };
  }
  if (rule.channel !== undefined && !VALID_CHANNELS.has(rule.channel)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid channel "${rule.channel}".`,
    };
  }
  if (rule.targetType !== undefined && !VALID_TARGET_TYPES.has(rule.targetType)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid targetType "${rule.targetType}".`,
    };
  }
  if (rule.overrideMode !== undefined && !VALID_RULE_TYPES.has(rule.overrideMode)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid overrideMode "${rule.overrideMode}".`,
    };
  }
  if (rule.status !== undefined && !VALID_RULE_STATUSES.has(rule.status)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid rule status "${rule.status}".`,
    };
  }
  return { ok: true };
}

export function validatePromotionEnums(promo: {
  scopeType?: string;
  channel?: string;
  level?: string;
  stackingMode?: string;
  discountType?: string;
}): { ok: true } | { ok: false; error: 'INVALID_PRICING_ENUM'; message: string } {
  if (promo.scopeType !== undefined && !VALID_SCOPES.has(promo.scopeType)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid promotion scopeType "${promo.scopeType}".`,
    };
  }
  if (promo.channel !== undefined && !VALID_CHANNELS.has(promo.channel)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid promotion channel "${promo.channel}".`,
    };
  }
  if (promo.level !== undefined && !VALID_PROMO_LEVELS.has(promo.level)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid promotion level "${promo.level}". Expected ITEM | ORDER.`,
    };
  }
  if (promo.stackingMode !== undefined && !VALID_STACKING_MODES.has(promo.stackingMode)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid promotion stackingMode "${promo.stackingMode}". Expected EXCLUSIVE | STACKABLE.`,
    };
  }
  if (promo.discountType !== undefined && !VALID_PROMO_DISCOUNT_TYPES.has(promo.discountType)) {
    return {
      ok: false,
      error: 'INVALID_PRICING_ENUM',
      message: `Invalid promotion discountType "${promo.discountType}". Expected PERCENT_BPS | FIXED_PAISA.`,
    };
  }
  return { ok: true };
}

async function runInTenantTx<T>(
  tenantId: string,
  client: PricingPgClient,
  fn: () => Promise<T>
): Promise<T> {
  await client.query('BEGIN');
  try {
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
    const result = await fn();
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore secondary rollback error
    }
    throw err;
  }
}

async function insertAuditRow(
  client: PricingPgClient,
  audit?: UnifiedPricingAuditEntry
): Promise<void> {
  if (!audit) return;
  await client.query(
    `INSERT INTO unified_pricing_audit_log
       (id, tenant_id, actor, actor_role, branch_scope, action, entity_type, entity_id, before_json, after_json, reason, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12)
     ON CONFLICT (tenant_id, id) DO NOTHING`,
    [
      audit.id,
      audit.tenantId,
      audit.actorName || audit.actorId,
      audit.actorRole,
      audit.scopeId || null,
      audit.action,
      audit.entityType,
      audit.entityId,
      audit.before !== undefined ? JSON.stringify(audit.before) : null,
      audit.after !== undefined ? JSON.stringify(audit.after) : null,
      audit.reason || null,
      audit.createdAt,
    ]
  );
}

export async function persistPricingPolicyToSql(
  tenantId: string,
  policy: UnifiedPricingPolicy,
  priceBookVersion: number,
  client: PricingPgClient,
  audit?: UnifiedPricingAuditEntry
): Promise<void> {
  const valid = validatePricingPolicyEnums(policy);
  if (!valid.ok) throw new Error(`${valid.error}: ${valid.message}`);

  await runInTenantTx(tenantId, client, async () => {
    await client.query(
      `INSERT INTO unified_pricing_policies
         (tenant_id, currency, tax_mode, tax_rate_bps, service_charge_rate_bps,
          service_charge_channels_json, service_charge_taxable, rounding_mode,
          default_max_discount_pct, default_max_markup_pct, default_min_price_paisa,
          price_book_version, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (tenant_id) DO UPDATE SET
         currency = EXCLUDED.currency,
         tax_mode = EXCLUDED.tax_mode,
         tax_rate_bps = EXCLUDED.tax_rate_bps,
         service_charge_rate_bps = EXCLUDED.service_charge_rate_bps,
         service_charge_channels_json = EXCLUDED.service_charge_channels_json,
         service_charge_taxable = EXCLUDED.service_charge_taxable,
         rounding_mode = EXCLUDED.rounding_mode,
         default_max_discount_pct = EXCLUDED.default_max_discount_pct,
         default_max_markup_pct = EXCLUDED.default_max_markup_pct,
         default_min_price_paisa = EXCLUDED.default_min_price_paisa,
         price_book_version = EXCLUDED.price_book_version,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [
        tenantId,
        policy.currencyCode,
        policy.taxMode,
        policy.defaultTaxRateBps,
        policy.serviceChargeBps,
        JSON.stringify(policy.serviceChargeChannels),
        policy.serviceChargeTaxable,
        policy.roundingRule,
        Math.abs(policy.defaultGuardrails.minAdjustBps) / 100,
        Math.abs(policy.defaultGuardrails.maxAdjustBps) / 100,
        policy.defaultGuardrails.minPricePaisa ?? 0,
        priceBookVersion,
        policy.updatedBy,
        policy.updatedAt,
      ]
    );
    await insertAuditRow(client, audit);
  });
}

export async function persistPricingRuleToSql(
  tenantId: string,
  rule: UnifiedPricingRule,
  client: PricingPgClient,
  audit?: UnifiedPricingAuditEntry
): Promise<void> {
  const valid = validatePricingRuleEnums(rule);
  if (!valid.ok) throw new Error(`${valid.error}: ${valid.message}`);

  const valueNum =
    rule.overrideMode === 'OVERRIDE'
      ? rule.overridePricePaisa ?? 0
      : rule.overrideMode === 'PERCENT_ADJUST'
        ? rule.adjustBps ?? 0
        : rule.overrideMode === 'ABSOLUTE_ADJUST'
          ? rule.adjustPaisa ?? 0
          : 0;

  await runInTenantTx(tenantId, client, async () => {
    await client.query(
      `INSERT INTO unified_pricing_rules
         (id, tenant_id, scope, scope_id, franchise_id, branch_id, channel, target_type, target_id,
          rule_type, value_num, effective_from, effective_to, priority, status,
          guardrail_breach_reason, requested_by, requested_by_role, approved_by, approved_at,
          rejected_by, rejection_reason, notes, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
       ON CONFLICT (tenant_id, id) DO UPDATE SET
         scope = EXCLUDED.scope,
         scope_id = EXCLUDED.scope_id,
         franchise_id = EXCLUDED.franchise_id,
         branch_id = EXCLUDED.branch_id,
         channel = EXCLUDED.channel,
         target_type = EXCLUDED.target_type,
         target_id = EXCLUDED.target_id,
         rule_type = EXCLUDED.rule_type,
         value_num = EXCLUDED.value_num,
         effective_from = EXCLUDED.effective_from,
         effective_to = EXCLUDED.effective_to,
         priority = EXCLUDED.priority,
         status = EXCLUDED.status,
         guardrail_breach_reason = EXCLUDED.guardrail_breach_reason,
         approved_by = EXCLUDED.approved_by,
         approved_at = EXCLUDED.approved_at,
         rejected_by = EXCLUDED.rejected_by,
         rejection_reason = EXCLUDED.rejection_reason,
         notes = EXCLUDED.notes,
         version = unified_pricing_rules.version + 1,
         updated_at = EXCLUDED.updated_at`,
      [
        rule.id,
        tenantId,
        rule.scopeType,
        rule.scopeId,
        rule.scopeType === 'FRANCHISE' ? rule.scopeId : null,
        rule.scopeType === 'BRANCH' ? rule.scopeId : null,
        rule.channel,
        rule.targetType,
        rule.targetId,
        rule.overrideMode,
        valueNum,
        rule.effectiveFrom,
        rule.effectiveTo || null,
        rule.priority,
        rule.status,
        rule.outOfBandReason || null,
        rule.requestedBy,
        rule.requestedByRole,
        rule.approvedBy || null,
        rule.approvedAt || null,
        rule.rejectedBy || null,
        rule.rejectionReason || null,
        rule.notes || null,
        rule.createdAt,
        rule.updatedAt,
      ]
    );
    await insertAuditRow(client, audit);
  });
}

export async function persistPromotionToSql(
  tenantId: string,
  promo: UnifiedPromotionRule,
  client: PricingPgClient,
  audit?: UnifiedPricingAuditEntry
): Promise<void> {
  const valid = validatePromotionEnums(promo);
  if (!valid.ok) throw new Error(`${valid.error}: ${valid.message}`);

  await runInTenantTx(tenantId, client, async () => {
    await client.query(
      `INSERT INTO unified_pricing_promotions
         (id, tenant_id, code, name, scope_type, scope_id, channel, level, stacking_mode, priority,
          discount_type, discount_value, max_discount_paisa, min_order_subtotal_paisa,
          channels_json, branch_ids_json, target_ids_json, effective_from, effective_to,
          active, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18,$19,$20,$21,$22,$23)
       ON CONFLICT (tenant_id, id) DO UPDATE SET
         code = EXCLUDED.code,
         name = EXCLUDED.name,
         scope_type = EXCLUDED.scope_type,
         scope_id = EXCLUDED.scope_id,
         channel = EXCLUDED.channel,
         level = EXCLUDED.level,
         stacking_mode = EXCLUDED.stacking_mode,
         priority = EXCLUDED.priority,
         discount_type = EXCLUDED.discount_type,
         discount_value = EXCLUDED.discount_value,
         max_discount_paisa = EXCLUDED.max_discount_paisa,
         min_order_subtotal_paisa = EXCLUDED.min_order_subtotal_paisa,
         channels_json = EXCLUDED.channels_json,
         branch_ids_json = EXCLUDED.branch_ids_json,
         target_ids_json = EXCLUDED.target_ids_json,
         effective_from = EXCLUDED.effective_from,
         effective_to = EXCLUDED.effective_to,
         active = EXCLUDED.active,
         updated_at = EXCLUDED.updated_at`,
      [
        promo.id,
        tenantId,
        promo.code || null,
        promo.name,
        promo.scopeType,
        promo.scopeId,
        promo.channel,
        promo.level,
        promo.stackingMode,
        promo.priority,
        promo.discountType,
        promo.discountValue,
        promo.maxDiscountPaisa ?? 0,
        promo.minOrderSubtotalPaisa ?? 0,
        JSON.stringify([promo.channel]),
        JSON.stringify(promo.scopeType === 'BRANCH' ? [promo.scopeId] : ['ALL']),
        JSON.stringify(promo.targetItemIds && promo.targetItemIds.length > 0 ? promo.targetItemIds : ['ALL']),
        promo.effectiveFrom,
        promo.effectiveTo || null,
        promo.active,
        promo.createdBy,
        promo.createdAt,
        promo.updatedAt,
      ]
    );
    await insertAuditRow(client, audit);
  });
}

export async function persistOrderPriceSnapshotToSql(
  tenantId: string,
  snapshot: OrderPriceSnapshot,
  client: PricingPgClient,
  audit?: UnifiedPricingAuditEntry
): Promise<void> {
  await runInTenantTx(tenantId, client, async () => {
    await client.query(
      `INSERT INTO order_price_snapshots
         (tenant_id, order_id, invoice_id, branch_id, franchise_id, channel, currency,
          price_book_version, gross_subtotal_paisa, total_discount_paisa, tax_mode,
          tax_paisa, service_charge_paisa, delivery_fee_paisa, rounding_adjustment_paisa,
          grand_total_paisa, snapshot_hash, snapshot_json, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20)
       ON CONFLICT (tenant_id, order_id) DO NOTHING`,
      [
        tenantId,
        snapshot.orderId,
        snapshot.invoiceNumber || null,
        snapshot.branchId || 'HQ',
        snapshot.franchiseId || null,
        snapshot.channel,
        snapshot.pricing.currencyCode,
        Number(snapshot.policyVersion.replace(/^v/i, '')) || 1,
        snapshot.pricing.grossSubtotalPaisa,
        snapshot.pricing.totalDiscountsPaisa,
        snapshot.pricing.taxMode,
        snapshot.pricing.taxPaisa,
        snapshot.pricing.serviceChargePaisa,
        snapshot.pricing.deliveryFeePaisa,
        snapshot.pricing.roundingAdjustmentPaisa,
        snapshot.pricing.grandTotalPaisa,
        snapshot.snapshotHash,
        JSON.stringify(snapshot),
        snapshot.frozenBy,
        snapshot.frozenAt,
      ]
    );
    await insertAuditRow(client, audit);
  });
}

export async function persistTerminalBundleAckToSql(
  tenantId: string,
  ack: TerminalBundleAckRecord,
  client: PricingPgClient
): Promise<void> {
  if (!VALID_BUNDLE_ACK_STATUSES.has(ack.status)) {
    throw new Error(`INVALID_PRICING_ENUM: Invalid bundle ack status "${ack.status}".`);
  }
  await runInTenantTx(tenantId, client, async () => {
    await client.query(
      `INSERT INTO pricing_terminal_bundle_acks
         (tenant_id, branch_id, terminal_id, franchise_id, bundle_version, bundle_checksum_sha256,
          currency, fiscal_tax_rate_bps, effective_from, expires_at, status, detail_message,
          activated_at, last_reconciled_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (tenant_id, branch_id, terminal_id) DO UPDATE SET
         franchise_id = EXCLUDED.franchise_id,
         bundle_version = EXCLUDED.bundle_version,
         bundle_checksum_sha256 = EXCLUDED.bundle_checksum_sha256,
         currency = EXCLUDED.currency,
         fiscal_tax_rate_bps = EXCLUDED.fiscal_tax_rate_bps,
         effective_from = EXCLUDED.effective_from,
         expires_at = EXCLUDED.expires_at,
         status = EXCLUDED.status,
         detail_message = EXCLUDED.detail_message,
         activated_at = EXCLUDED.activated_at,
         last_reconciled_at = EXCLUDED.last_reconciled_at,
         updated_at = EXCLUDED.updated_at`,
      [
        tenantId,
        ack.branchId,
        ack.terminalId,
        ack.franchiseId || null,
        ack.bundleVersion,
        ack.bundleChecksumSha256,
        ack.currency,
        ack.fiscalTaxRateBps,
        ack.effectiveFrom,
        ack.expiresAt,
        ack.status,
        ack.detailMessage || null,
        ack.activatedAt,
        ack.lastReconciledAt || null,
        ack.updatedAt,
      ]
    );
  });
}

export async function comparePricingJsonbVsSqlParity(
  tenantId: string,
  state: TenantUnifiedPricingState,
  client: PricingPgClient
): Promise<{
  inParity: boolean;
  mismatches: string[];
  counts: {
    jsonbRules: number;
    sqlRules: number;
    jsonbPromos: number;
    sqlPromos: number;
    jsonbSnapshots: number;
    sqlSnapshots: number;
  };
}> {
  const mismatches: string[] = [];
  await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);

  const rulesRes = await client.query(
    `SELECT id, status FROM unified_pricing_rules WHERE tenant_id = $1`,
    [tenantId]
  );
  const promosRes = await client.query(
    `SELECT id, active FROM unified_pricing_promotions WHERE tenant_id = $1`,
    [tenantId]
  );
  const snapsRes = await client.query(
    `SELECT order_id, snapshot_hash FROM order_price_snapshots WHERE tenant_id = $1`,
    [tenantId]
  );

  const sqlRuleMap = new Map(rulesRes.rows.map((r) => [String(r.id), String(r.status)]));
  for (const r of state.rules) {
    if (!sqlRuleMap.has(r.id)) {
      mismatches.push(`Missing SQL rule: ${r.id}`);
    } else if (sqlRuleMap.get(r.id) !== r.status) {
      mismatches.push(`Rule ${r.id} status drift: JSONB=${r.status} vs SQL=${sqlRuleMap.get(r.id)}`);
    }
  }

  const sqlPromoIds = new Set(promosRes.rows.map((p) => String(p.id)));
  for (const p of state.promotions) {
    if (!sqlPromoIds.has(p.id)) {
      mismatches.push(`Missing SQL promotion: ${p.id}`);
    }
  }

  const sqlSnapMap = new Map(snapsRes.rows.map((s) => [String(s.order_id), String(s.snapshot_hash)]));
  for (const snap of Object.values(state.snapshots)) {
    if (!sqlSnapMap.has(snap.orderId)) {
      mismatches.push(`Missing SQL snapshot for order: ${snap.orderId}`);
    } else if (sqlSnapMap.get(snap.orderId) !== snap.snapshotHash) {
      mismatches.push(`Snapshot hash drift for order ${snap.orderId}`);
    }
  }

  return {
    inParity: mismatches.length === 0,
    mismatches,
    counts: {
      jsonbRules: state.rules.length,
      sqlRules: rulesRes.rows.length,
      jsonbPromos: state.promotions.length,
      sqlPromos: promosRes.rows.length,
      jsonbSnapshots: Object.keys(state.snapshots).length,
      sqlSnapshots: snapsRes.rows.length,
    },
  };
}
