import type { TenantBillingOperationsState } from './billing-operations-engine.ts';

export interface BillingOpsSqlClientLike {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * Explicit opt-in SQL write-through gate. Defaults to FALSE (OFF) until
 * staging Migration 027 + restu_app RLS verification passes.
 */
export function isBillingOpsSqlWriteThroughEnabled(): boolean {
  return process.env.RESTU_BILLING_OPS_SQL_WRITE_THROUGH === 'true';
}

export async function persistBillingOperationsToSql(
  client: BillingOpsSqlClientLike,
  tenantId: string,
  state: TenantBillingOperationsState
): Promise<{ ok: boolean; writtenRows: number; skipped?: boolean; error?: string }> {
  if (!isBillingOpsSqlWriteThroughEnabled()) {
    return { ok: true, writtenRows: 0, skipped: true };
  }

  let writtenRows = 0;
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);

    for (const w of state.wallets) {
      await client.query(
        `INSERT INTO wallet (
          tenant_id, id, currency, balance_minor, reserved_minor, credit_limit_minor,
          auto_topup_enabled, status, version, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          balance_minor = EXCLUDED.balance_minor,
          reserved_minor = EXCLUDED.reserved_minor,
          credit_limit_minor = EXCLUDED.credit_limit_minor,
          status = EXCLUDED.status,
          version = EXCLUDED.version,
          updated_at = NOW()`,
        [
          tenantId,
          w.id,
          w.currency,
          w.balanceMinor,
          w.reservedMinor,
          w.creditLimitMinor,
          w.autoTopupEnabled,
          w.status,
          w.version,
        ]
      );
      writtenRows++;
    }

    for (const entry of state.walletEntries) {
      await client.query(
        `INSERT INTO wallet_entry (
          tenant_id, id, wallet_id, idempotency_key, entry_type, currency,
          delta_minor, balance_after_minor, reference_type, reference_id, actor_id, note, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
        [
          tenantId,
          entry.id,
          entry.walletId,
          entry.idempotencyKey,
          entry.entryType,
          entry.currency,
          entry.deltaMinor,
          entry.balanceAfterMinor,
          entry.referenceType,
          entry.referenceId,
          entry.actorId,
          entry.note ?? null,
          entry.createdAt,
        ]
      );
      writtenRows++;
    }

    for (const inv of state.invoices) {
      await client.query(
        `INSERT INTO invoice (
          tenant_id, id, invoice_number, legal_entity_id, billing_country, currency,
          pricebook_version_id, fiscal_plugin_code, subtotal_minor, tax_minor, total_minor,
          paid_minor, credited_minor, balance_due_minor, status, issued_at, due_at, paid_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          paid_minor = EXCLUDED.paid_minor,
          credited_minor = EXCLUDED.credited_minor,
          balance_due_minor = EXCLUDED.balance_due_minor,
          status = EXCLUDED.status,
          paid_at = EXCLUDED.paid_at,
          updated_at = NOW()`,
        [
          tenantId,
          inv.id,
          inv.invoiceNumber,
          inv.legalEntityId,
          inv.billingCountry,
          inv.currency,
          inv.pricebookVersionId,
          inv.fiscalPluginCode,
          inv.subtotalMinor,
          inv.taxMinor,
          inv.totalMinor,
          inv.paidMinor,
          inv.creditedMinor,
          inv.balanceDueMinor,
          inv.status,
          inv.issuedAt,
          inv.dueAt,
          inv.paidAt,
        ]
      );
      writtenRows++;
    }

    for (const slip of state.bankSlips) {
      await client.query(
        `INSERT INTO bank_slip_review (
          tenant_id, id, invoice_id, idempotency_key, currency, claimed_amount_minor,
          bank_reference, private_storage_key, receipt_sha256, retention_until,
          submitted_by, reviewed_by, approved_by, decision_note, status, payment_id, version,
          submitted_at, decided_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          reviewed_by = EXCLUDED.reviewed_by,
          approved_by = EXCLUDED.approved_by,
          decision_note = EXCLUDED.decision_note,
          status = EXCLUDED.status,
          payment_id = EXCLUDED.payment_id,
          version = EXCLUDED.version,
          decided_at = EXCLUDED.decided_at,
          updated_at = NOW()`,
        [
          tenantId,
          slip.id,
          slip.invoiceId,
          slip.idempotencyKey,
          slip.currency,
          slip.claimedAmountMinor,
          slip.bankReference,
          slip.privateStorageKey,
          slip.receiptSha256,
          slip.retentionUntil,
          slip.submittedBy,
          slip.reviewedBy,
          slip.approvedBy,
          slip.decisionNote,
          slip.status,
          slip.paymentId,
          slip.version,
          slip.submittedAt,
          slip.decidedAt,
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
      // ignore secondary rollback error
    }
    return { ok: false, writtenRows: 0, error: err instanceof Error ? err.message : String(err) };
  }
}
