import type { PoolClient } from 'pg';
import type { TenantFranchiseHierarchyState } from './franchise-hierarchy-engine.ts';

/**
 * Explicit opt-in gate for normalized PostgreSQL write-through of franchise hierarchy & royalty ledger.
 * Default is FALSE until Migration 025 is verified on staging PG 16.15 and Owner approves cutover.
 */
export function isFranchiseSqlWriteThroughEnabled(): boolean {
  return process.env.RESTU_FRANCHISE_SQL_WRITE_THROUGH === 'true';
}

export interface FranchiseSqlClientLike {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

/**
 * Persists legal entities, networks, agreements, outlets, and append-only royalty lines
 * atomically inside a single RLS-scoped PostgreSQL transaction. Rolls back completely on error.
 */
export async function persistFranchiseHierarchyToSql(
  client: FranchiseSqlClientLike | PoolClient,
  tenantId: string,
  state: TenantFranchiseHierarchyState
): Promise<{ persisted: boolean; legalEntities: number; agreements: number; royaltyLines: number }> {
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);

    for (const le of state.legalEntities) {
      await client.query(
        `INSERT INTO franchise_legal_entities (
          tenant_id, id, entity_role, legal_name, tax_registration_no, strn_no,
          jurisdiction_code, tax_payer_status, invoice_email, billing_address, currency, active, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          legal_name = EXCLUDED.legal_name,
          tax_registration_no = EXCLUDED.tax_registration_no,
          strn_no = EXCLUDED.strn_no,
          tax_payer_status = EXCLUDED.tax_payer_status,
          invoice_email = EXCLUDED.invoice_email,
          billing_address = EXCLUDED.billing_address,
          active = EXCLUDED.active,
          updated_at = NOW()`,
        [
          tenantId,
          le.id,
          le.entityRole,
          le.legalName,
          le.taxRegistrationNo ?? null,
          le.strnNo ?? null,
          le.jurisdictionCode,
          le.taxPayerStatus,
          le.invoiceEmail,
          le.billingAddress,
          le.currency,
          le.active,
        ]
      );
    }

    for (const net of state.networks) {
      await client.query(
        `INSERT INTO franchise_networks (
          tenant_id, id, hq_legal_entity_id, network_code, network_name,
          franchise_hq_monthly_paisa, outlet_monthly_paisa, currency, status, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          network_name = EXCLUDED.network_name,
          franchise_hq_monthly_paisa = EXCLUDED.franchise_hq_monthly_paisa,
          outlet_monthly_paisa = EXCLUDED.outlet_monthly_paisa,
          status = EXCLUDED.status,
          updated_at = NOW()`,
        [
          tenantId,
          net.id,
          net.hqLegalEntityId,
          net.networkCode,
          net.networkName,
          net.franchiseHqMonthlyPaisa,
          net.outletMonthlyPaisa,
          net.currency,
          net.status,
        ]
      );
    }

    for (const ag of state.agreements) {
      await client.query(
        `INSERT INTO franchise_agreements (
          tenant_id, id, network_id, franchisee_tenant_id, franchisee_legal_entity_id,
          agreement_code, status, hq_reporting_scope, effective_from, effective_to,
          accepted_at, accepted_by, transfer_history_json, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, NOW())
        ON CONFLICT (tenant_id, id) DO UPDATE SET
          status = EXCLUDED.status,
          hq_reporting_scope = EXCLUDED.hq_reporting_scope,
          accepted_at = EXCLUDED.accepted_at,
          accepted_by = EXCLUDED.accepted_by,
          transfer_history_json = EXCLUDED.transfer_history_json,
          updated_at = NOW()`,
        [
          tenantId,
          ag.id,
          ag.networkId,
          ag.franchiseeTenantId,
          ag.franchiseeLegalEntityId,
          ag.agreementCode,
          ag.status,
          ag.hqReportingScope,
          ag.effectiveFrom,
          ag.effectiveTo,
          ag.acceptedAt,
          ag.acceptedBy,
          JSON.stringify(ag.transferHistory),
        ]
      );
    }

    for (const line of state.royaltyLines) {
      await client.query(
        `INSERT INTO franchise_royalty_lines (
          tenant_id, id, agreement_id, outlet_id, order_id, line_type, royalty_tag,
          sale_amount_paisa, royalty_paisa, marketing_fund_paisa,
          royalty_liability_account, fund_liability_account, idempotency_key, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
        ON CONFLICT (tenant_id, id) DO NOTHING`,
        [
          tenantId,
          line.id,
          line.agreementId,
          line.outletId,
          line.orderId,
          line.lineType,
          line.royaltyTag,
          line.saleAmountPaisa,
          line.royaltyPaisa,
          line.marketingFundPaisa,
          line.royaltyLiabilityAccount,
          line.fundLiabilityAccount,
          line.idempotencyKey ?? null,
          line.notes ?? null,
        ]
      );
    }

    await client.query('COMMIT');
    return {
      persisted: true,
      legalEntities: state.legalEntities.length,
      agreements: state.agreements.length,
      royaltyLines: state.royaltyLines.length,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}
