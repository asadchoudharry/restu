/**
 * SQL write-through dispatcher (owner order 2026-12-17).
 *
 * JSONB tenant_module_states remains the governing source. When a phase flag
 * is ON, every durable save of that module also replays the whole state into
 * the phase SQL tables (idempotent upserts in each phase repo). Failures are
 * logged and never break the JSONB save / POS path.
 */
import { createPool, isSqlConfigured } from '../../src/db/index.ts';
import type { PoolClient } from 'pg';

type SyncFn = (tenantId: string, state: any) => Promise<unknown>;

let pool: ReturnType<typeof createPool> | undefined;
function getPool() {
  if (!pool) pool = createPool();
  return pool;
}

let testSqlClientOverride: { query(text: string, values?: unknown[]): Promise<unknown> } | null = null;
export function setSqlWriteThroughClientForTest(
  client: { query(text: string, values?: unknown[]): Promise<unknown> } | null
): void {
  testSqlClientOverride = client;
}

async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  if (testSqlClientOverride) {
    return await fn(testSqlClientOverride as unknown as PoolClient);
  }
  const client = await getPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

const flagOn = (name: string) => String(process.env[name] || '').toLowerCase() === 'true';

const REGISTRY: Record<string, { flag: string; sync: SyncFn }> = {
  unified_franchise_pricing: {
    flag: 'RESTU_PRICING_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./unified-pricing-sql-repo.ts');
      await withClient(async (client) => {
        if (state.policy) await repo.persistPricingPolicyToSql(tenantId, state.policy, state.version ?? 1, client);
        for (const rule of state.rules ?? []) {
          await repo.persistPricingRuleToSql(tenantId, rule, client);
        }
        for (const promo of state.promotions ?? []) {
          await repo.persistPromotionToSql(tenantId, promo, client);
        }
        for (const snap of Object.values(state.snapshots ?? {})) {
          await repo.persistOrderPriceSnapshotToSql(tenantId, snap as any, client);
        }
        for (const ack of Object.values(state.terminalBundleAcks ?? {})) {
          await repo.persistTerminalBundleAckToSql(tenantId, ack as any, client);
        }
      });
    },
  },
  billing_entitlements: {
    flag: 'RESTU_BILLING_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./unified-billing-sql-repo.ts');
      await withClient((client) => repo.persistTenantBillingToSql(client, tenantId, state));
    },
  },
  franchise_hierarchy: {
    flag: 'RESTU_FRANCHISE_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./franchise-hierarchy-sql-repo.ts');
      await withClient((client) => repo.persistFranchiseHierarchyToSql(client, tenantId, state));
    },
  },
  branch_terminal_subscriptions_v1: {
    flag: 'RESTU_BRANCH_SUB_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./branch-terminal-subscription-sql-repo.ts');
      const result = await withClient((client) =>
        repo.persistBranchSubscriptionsToSql(client, tenantId, state)
      );
      if (result && (result as any).ok === false) throw new Error((result as any).error || 'branch sub sync failed');
    },
  },
  phase05_billing_operations: {
    flag: 'RESTU_BILLING_OPS_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./billing-operations-sql-repo.ts');
      const result = await withClient(async (client) => {
        // Parent rows for bank_slip_review.payment_id FK (repo does not write payments)
        await client.query('BEGIN');
        try {
          await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
          for (const p of state.payments ?? []) {
            await client.query(
              `INSERT INTO payment (tenant_id,id,idempotency_key,provider,provider_payment_ref,currency,amount_minor,refunded_minor,chargeback_minor,status,error_code,error_message)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
               ON CONFLICT (tenant_id,id) DO UPDATE SET status=EXCLUDED.status, refunded_minor=EXCLUDED.refunded_minor, chargeback_minor=EXCLUDED.chargeback_minor, updated_at=NOW()`,
              [tenantId, p.id, p.idempotencyKey ?? p.id, p.provider ?? 'MANUAL', p.providerPaymentRef ?? null,
               p.currency ?? 'PKR', p.amountMinor ?? p.amount_minor ?? 1, p.refundedMinor ?? 0,
               p.chargebackMinor ?? 0, p.status ?? 'INITIATED', p.errorCode ?? null, p.errorMessage ?? null]
            );
          }
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        }
        return repo.persistBillingOperationsToSql(client, tenantId, state);
      });
      if (result && (result as any).ok === false) throw new Error((result as any).error || 'billing ops sync failed');
    },
  },
  phase06_platform_operations: {
    flag: 'RESTU_PLATFORM_OPS_SQL_WRITE_THROUGH',
    sync: async (_tenantId, state) => {
      const repo = await import('./platform-operations-sql-repo.ts');
      const result = await withClient((client) => repo.persistPlatformOperationsToSql(client, state));
      if (result && (result as any).ok === false) throw new Error((result as any).error || 'platform ops sync failed');
    },
  },
  phase07_tenant_workspaces: {
    flag: 'RESTU_WORKSPACES_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./tenant-workspaces-sql-repo.ts');
      const result = await withClient(async (client) => {
        // Parent rows for brief_delivery.schedule_id FK (repo does not write schedules)
        await client.query('BEGIN');
        try {
          await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
          for (const s of state.briefSchedules ?? []) {
            await client.query(
              `INSERT INTO brief_schedule (tenant_id,id,brief_slot,local_time_hhmm,timezone,template_code,recipient_phone_e164,enabled,updated_by)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
               ON CONFLICT (tenant_id,id) DO UPDATE SET local_time_hhmm=EXCLUDED.local_time_hhmm, recipient_phone_e164=EXCLUDED.recipient_phone_e164, enabled=EXCLUDED.enabled, updated_at=NOW()`,
              [tenantId, s.id, s.briefSlot ?? s.slot ?? 'MORNING', s.localTimeHhmm ?? s.localTime ?? '08:00',
               s.timezone ?? 'Asia/Karachi', s.templateCode ?? 'EXECUTIVE_BRIEF', s.recipientPhoneE164 ?? s.recipientPhone ?? '',
               Boolean(s.enabled), s.updatedBy ?? 'system']
            );
          }
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        }
        return repo.persistTenantWorkspacesToSql(client, tenantId, state);
      });
      if (result && (result as any).ok === false) throw new Error((result as any).error || 'workspaces sync failed');
    },
  },
  'operational-intelligence-p08': {
    flag: 'RESTU_OPS_INTEL_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./operational-intelligence-sql-repo.ts');
      // Parent rows for decision/review FKs
      await withClient(async (client) => {
        await client.query('BEGIN');
        try {
          await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
          for (const c of state.matchCandidates ?? []) {
            await client.query(
              `INSERT INTO match_candidate (tenant_id,id,branch_id,pos_item_id,aggregator_item_id,bank_item_id,match_type,variance_minor,confidence_bps,explanation,status)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (tenant_id,id) DO NOTHING`,
              [tenantId, c.id, c.branchId ?? 'main', c.posItemId ?? null, c.aggregatorItemId ?? null,
               c.bankItemId ?? null, c.matchType ?? 'MANUAL', c.varianceMinor ?? 0, c.confidenceBps ?? 0,
               c.explanation ?? '', c.status ?? 'PROPOSED']
            );
          }
          for (const a of state.anomalyEvents ?? []) {
            await client.query(
              `INSERT INTO anomaly_event (tenant_id,id,branch_id,event_type,severity,local_business_date,currency,impact_minor,baseline_bps,observed_bps,evidence_json,explanation,status,dedupe_key)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14) ON CONFLICT (tenant_id,id) DO NOTHING`,
              [tenantId, a.id, a.branchId ?? 'main', a.eventType, a.severity ?? 'LOW',
               a.localBusinessDate ?? new Date().toISOString().slice(0, 10), a.currency ?? 'PKR',
               a.impactMinor ?? 0, a.baselineBps ?? 0, a.observedBps ?? 0,
               JSON.stringify(a.evidence ?? {}), a.explanation ?? '', a.status ?? 'OPEN',
               a.dedupeKey ?? a.id]
            );
          }
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        }
      });
      for (const d of state.reconDecisions ?? []) {
        await repo.persistReconciliationDecisionSql({
          tenantId, id: d.id, branchId: d.branchId, candidateId: d.candidateId,
          itemId: d.itemId, decision: d.decision, reason: d.reason,
          varianceMinor: d.varianceMinor, actorId: d.actorId,
        } as any);
      }
      for (const r of state.reviewActions ?? []) {
        await repo.persistAnomalyReviewActionSql({
          tenantId, id: r.id, anomalyEventId: r.anomalyEventId, action: r.action,
          reviewerId: r.reviewerId, notes: r.notes,
        } as any);
      }
    },
  },
  'gated-differentiators-p09': {
    flag: 'RESTU_GATED_DIFF_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./gated-differentiators-sql-repo.ts');
      for (const a of Object.values(state.approvals ?? {}) as any[]) {
        await repo.persistFeatureApprovalSql({
          tenantId, featureKey: a.featureKey, enabled: Boolean(a.enabled),
          legalApproved: Boolean(a.legalApproved), providerValidated: Boolean(a.providerValidated),
          privacyNoticeApproved: Boolean(a.privacyNoticeApproved),
          jurisdiction: a.jurisdiction ?? null, approvedBy: a.approvedBy ?? null,
        });
      }
      for (const c of state.clipLogs ?? []) {
        await repo.persistClipAccessLogSql({
          tenantId, id: c.id, branchId: c.branchId, cameraId: c.cameraId,
          lawfulPurpose: c.lawfulPurpose, retentionExpiresAt: c.retentionExpiresAt,
          providerName: c.providerName, actorId: c.actorId, status: c.status,
        });
      }
    },
  },
  shift_management_ext: {
    flag: 'RESTU_SHIFT_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./phase01-05-sql-repo.ts');
      await withClient((client) => repo.persistShiftManagementToSql(client, tenantId, state));
    },
  },
  printer_core_state: {
    flag: 'RESTU_PRINTER_CORE_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./phase01-05-sql-repo.ts');
      await withClient((client) => repo.persistPrinterCoreToSql(client, tenantId, state));
    },
  },
  print_designer_state: {
    flag: 'RESTU_PRINT_DESIGNER_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./phase01-05-sql-repo.ts');
      await withClient((client) => repo.persistPrintDesignerToSql(client, tenantId, state));
    },
  },
  report_centre_state: {
    flag: 'RESTU_REPORT_CENTRE_SQL_WRITE_THROUGH',
    sync: async (tenantId, state) => {
      const repo = await import('./phase01-05-sql-repo.ts');
      await withClient((client) => repo.persistReportCentreToSql(client, tenantId, state));
    },
  },
};

export function isWriteThroughModule(moduleKey: string): boolean {
  return moduleKey in REGISTRY;
}

export async function dispatchSqlWriteThrough(
  tenantId: string,
  moduleKey: string,
  state: unknown
): Promise<{ synced: boolean; skipped?: boolean; error?: string }> {
  const entry = REGISTRY[moduleKey];
  if (!entry) return { synced: false, skipped: true };
  if (!flagOn(entry.flag) || (!isSqlConfigured() && !testSqlClientOverride)) return { synced: false, skipped: true };
  try {
    // Clone so later in-place mutations do not change what we replay
    const snapshot = JSON.parse(JSON.stringify(state ?? {}));
    await entry.sync(tenantId, snapshot);
    return { synced: true };
  } catch (err: any) {
    console.error(`[sql-write-through:${moduleKey}] tenant=${tenantId} failed:`, err?.message || err);
    return { synced: false, error: String(err?.message || err) };
  }
}
