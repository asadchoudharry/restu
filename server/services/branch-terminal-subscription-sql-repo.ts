import type { TenantBranchSubscriptionState } from './branch-terminal-subscription-engine.ts';

export interface SqlClientLike {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

export function isBranchSubSqlWriteThroughEnabled(): boolean {
  return process.env.RESTU_BRANCH_SUB_SQL_WRITE_THROUGH === 'true';
}

export async function persistBranchSubscriptionsToSql(
  client: SqlClientLike,
  tenantId: string,
  state: TenantBranchSubscriptionState
): Promise<{ ok: boolean; writtenRows: number; skipped?: boolean; error?: string }> {
  if (!isBranchSubSqlWriteThroughEnabled()) {
    return { ok: true, writtenRows: 0, skipped: true };
  }

  let writtenRows = 0;
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);

    for (const sub of state.branchSubscriptions) {
      await client.query(
        `INSERT INTO resource_subscription (
          tenant_id, id, resource_type, resource_id, branch_name, archetype_code,
          charge_category, status, monthly_rate_paisa, currency, cycle_start, cycle_end,
          hibernate_scheduled_at, hibernated_at, resumed_at, pre_hibernate_modules_json, updated_at
        ) VALUES ($1,$2,'BRANCH',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          charge_category = EXCLUDED.charge_category,
          status = EXCLUDED.status,
          monthly_rate_paisa = EXCLUDED.monthly_rate_paisa,
          hibernate_scheduled_at = EXCLUDED.hibernate_scheduled_at,
          hibernated_at = EXCLUDED.hibernated_at,
          resumed_at = EXCLUDED.resumed_at,
          pre_hibernate_modules_json = EXCLUDED.pre_hibernate_modules_json,
          updated_at = NOW()`,
        [
          tenantId,
          sub.id,
          sub.branchId,
          sub.branchName,
          sub.archetypeCode,
          sub.chargeCategory,
          sub.status,
          sub.monthlyRatePaisa,
          sub.currency,
          sub.cycleStart,
          sub.cycleEnd,
          sub.hibernateScheduledAt,
          sub.hibernatedAt,
          sub.resumedAt,
          JSON.stringify(sub.preHibernateModules),
        ]
      );
      writtenRows++;
    }

    for (const mod of state.branchModules) {
      await client.query(
        `INSERT INTO branch_module (
          tenant_id, branch_id, module_key, status, monthly_price_paisa,
          data_retained, activated_at, disabled_at, updated_by, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
        ON CONFLICT (tenant_id, branch_id, module_key) DO UPDATE SET
          status = EXCLUDED.status,
          monthly_price_paisa = EXCLUDED.monthly_price_paisa,
          data_retained = EXCLUDED.data_retained,
          activated_at = EXCLUDED.activated_at,
          disabled_at = EXCLUDED.disabled_at,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()`,
        [
          tenantId,
          mod.branchId,
          mod.moduleKey,
          mod.status,
          mod.monthlyPricePaisa,
          mod.dataRetained,
          mod.activatedAt,
          mod.disabledAt,
          mod.updatedBy,
        ]
      );
      writtenRows++;
    }

    for (const term of state.terminals) {
      await client.query(
        `INSERT INTO device_assignment (
          tenant_id, id, device_fingerprint, terminal_name, device_role,
          branch_id, status, fee_waived, waiver_reason, monthly_fee_paisa,
          assigned_at, reassigned_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          branch_id = EXCLUDED.branch_id,
          status = EXCLUDED.status,
          fee_waived = EXCLUDED.fee_waived,
          waiver_reason = EXCLUDED.waiver_reason,
          monthly_fee_paisa = EXCLUDED.monthly_fee_paisa,
          reassigned_at = EXCLUDED.reassigned_at,
          updated_at = NOW()`,
        [
          tenantId,
          term.id,
          term.deviceFingerprint,
          term.terminalName,
          term.deviceRole,
          term.branchId,
          term.status,
          term.feeWaived,
          term.waiverReason,
          term.monthlyFeePaisa,
          term.assignedAt,
          term.reassignedAt,
        ]
      );
      writtenRows++;
    }

    for (const cn of state.creditNotes) {
      await client.query(
        `INSERT INTO credit_note (
          tenant_id, id, credit_note_number, resource_subscription_id, reason,
          amount_paisa, currency, period_start, period_end, status, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (tenant_id, id) DO NOTHING`,
        [
          tenantId,
          cn.id,
          cn.creditNoteNumber,
          cn.resourceSubscriptionId,
          cn.reason,
          cn.amountPaisa,
          cn.currency,
          cn.periodStart,
          cn.periodEnd,
          cn.status,
          cn.createdBy,
        ]
      );
      writtenRows++;
    }

    await client.query('COMMIT');
    return { ok: true, writtenRows };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    return {
      ok: false,
      writtenRows: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
