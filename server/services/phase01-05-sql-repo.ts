/**
 * Phase 06 — Normalized SQL Write-Through Repository for Migrations 033–035
 *
 * Covers all 14 normalized tables introduced in Phases 01–05:
 * - Migration 033 (Shift Management):
 *   1. business_days
 *   2. drawer_assignments
 *   3. shift_reconciliation_records
 *   4. shift_x_read_snapshots
 *   5. shift_offline_sync_events
 * - Migration 034 (Printer Core & Windows Print Agent):
 *   6. print_agent_stations
 *   7. print_devices
 *   8. print_durable_jobs
 *   9. print_job_attempt_logs
 * - Migration 035 (Print Designer Studio & Universal Report Centre):
 *   10. print_designer_templates
 *   11. print_designer_revisions
 *   12. print_designer_assets
 *   13. report_centre_favourites
 *   14. report_centre_export_audit
 *
 * Invariants:
 * - JSONB tenant_module_states remains the governing source of truth.
 * - Every sync runs inside a tenant-isolated transaction (`set_config('app.current_tenant_id', ...)`).
 * - All writes are idempotent (`ON CONFLICT ... DO UPDATE / DO NOTHING`).
 * - Failures are caught by sql-write-through.ts and NEVER block POS.
 */

export interface SqlQueryClient {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

export interface SqlWriteSummary {
  tablesWritten: string[];
  rowsUpserted: number;
}

async function runTenantTx(
  client: SqlQueryClient,
  tenantId: string,
  fn: () => Promise<SqlWriteSummary>
): Promise<SqlWriteSummary> {
  await client.query('BEGIN');
  try {
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
    const summary = await fn();
    await client.query('COMMIT');
    return summary;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore secondary rollback error
    }
    throw err;
  }
}

// ============================================================================
// Migration 033 — Phase 01 Shift Management (5 tables)
// ============================================================================
export async function persistShiftManagementToSql(
  client: SqlQueryClient,
  tenantId: string,
  state: Record<string, any>
): Promise<SqlWriteSummary> {
  return runTenantTx(client, tenantId, async () => {
    const tablesWritten = new Set<string>();
    let rowsUpserted = 0;

    // 1. business_days (derived from reviewTasks / businessDayConfig)
    const bizCfg = state.businessDayConfig || {};
    const reviewTasks = Array.isArray(state.reviewTasks) ? state.reviewTasks : [];
    const seenDates = new Set<string>();
    for (const t of reviewTasks) {
      const bizDate = t.businessDate || new Date().toISOString().slice(0, 10);
      const br = t.branchId || 'main';
      const key = `${br}:${bizDate}`;
      if (seenDates.has(key)) continue;
      seenDates.add(key);
      await client.query(
        `INSERT INTO business_days (id, tenant_id, branch_id, business_date, timezone, cutoff_time, state, auto_close_policy, review_tasks_json, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, NOW())
         ON CONFLICT (tenant_id, branch_id, business_date) DO UPDATE SET
           state = EXCLUDED.state,
           review_tasks_json = EXCLUDED.review_tasks_json,
           updated_at = NOW()`,
        [
          `biz-${br}-${bizDate}`,
          tenantId,
          br,
          bizDate,
          bizCfg.timezone || 'Asia/Karachi',
          bizCfg.cutoffTime || '04:00',
          t.status === 'RESOLVED' ? 'CLOSED' : 'PENDING_REVIEW',
          bizCfg.autoClosePolicy || 'REVIEW_ON_BLOCKER',
          JSON.stringify(reviewTasks.filter((x: any) => x.businessDate === bizDate && (x.branchId || 'main') === br)),
        ]
      );
      tablesWritten.add('business_days');
      rowsUpserted += 1;
    }

    // 2. drawer_assignments
    for (const lease of state.drawerLeases || []) {
      await client.query(
        `INSERT INTO drawer_assignments (id, tenant_id, branch_id, drawer_name, cashier_id, cashier_name, terminal_id, shift_id, lease_id, status, expires_at, released_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (tenant_id, id) DO UPDATE SET
           status = EXCLUDED.status,
           shift_id = EXCLUDED.shift_id,
           released_at = EXCLUDED.released_at`,
        [
          lease.leaseId || lease.id,
          tenantId,
          lease.branchId || 'main',
          lease.drawerName || 'Drawer-1',
          lease.cashierId || 'unknown',
          lease.cashierName || 'Cashier',
          lease.terminalId || 'Counter-01',
          lease.shiftId ?? null,
          lease.leaseId || lease.id,
          lease.status || 'ACTIVE',
          lease.expiresAt ?? null,
          lease.releasedAt ?? null,
        ]
      );
      tablesWritten.add('drawer_assignments');
      rowsUpserted += 1;
    }

    // 3. shift_reconciliation_records
    const reconMap = state.reconciliationsByShiftId || {};
    for (const [shiftId, items] of Object.entries(reconMap)) {
      for (const item of (items as any[]) || []) {
        const recId = item.id || `recon-${shiftId}-${item.method}`;
        await client.query(
          `INSERT INTO shift_reconciliation_records (id, tenant_id, branch_id, shift_id, shift_number, method, expected_paisa, declared_paisa, variance_paisa, commission_paisa, net_settlement_paisa, settlement_ref, journal_id, reconciled_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           ON CONFLICT (tenant_id, shift_id, method) DO UPDATE SET
             declared_paisa = EXCLUDED.declared_paisa,
             variance_paisa = EXCLUDED.variance_paisa,
             net_settlement_paisa = EXCLUDED.net_settlement_paisa`,
          [
            recId,
            tenantId,
            item.branchId || 'main',
            shiftId,
            Number(item.shiftNumber || 1),
            item.method,
            Number(item.expectedPaisa || 0),
            Number(item.declaredPaisa || 0),
            Number(item.variancePaisa || 0),
            Number(item.commissionPaisa || 0),
            Number(item.netSettlementPaisa || 0),
            item.settlementRef ?? null,
            item.journalId ?? null,
            item.reconciledBy || 'System',
          ]
        );
        tablesWritten.add('shift_reconciliation_records');
        rowsUpserted += 1;
      }
    }

    // 4. shift_x_read_snapshots
    const xreadMap = state.xReadSnapshotsByShiftId || {};
    for (const [shiftId, snaps] of Object.entries(xreadMap)) {
      for (const snap of (snaps as any[]) || []) {
        await client.query(
          `INSERT INTO shift_x_read_snapshots (id, tenant_id, branch_id, shift_id, shift_number, read_number, generated_by, generated_role, snapshot_json)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [
            snap.id,
            tenantId,
            snap.branchId || 'main',
            shiftId,
            Number(snap.shiftNumber || 1),
            Number(snap.readNumber || 1),
            snap.generatedBy || 'System',
            snap.generatedRole || 'CASHIER',
            JSON.stringify(snap),
          ]
        );
        tablesWritten.add('shift_x_read_snapshots');
        rowsUpserted += 1;
      }
    }

    // 5. shift_offline_sync_events
    const processed = state.processedOfflineEventIds || {};
    for (const [eventId, syncedAt] of Object.entries(processed)) {
      await client.query(
        `INSERT INTO shift_offline_sync_events (id, tenant_id, branch_id, device_id, event_id, event_type, lease_id, status, payload_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         ON CONFLICT (tenant_id, event_id) DO NOTHING`,
        [
          `sync-${eventId}`,
          tenantId,
          'main',
          'offline-device',
          eventId,
          'OFFLINE_SHIFT_OPEN',
          'lease-synced',
          'SYNCED',
          JSON.stringify({ syncedAt }),
        ]
      );
      tablesWritten.add('shift_offline_sync_events');
      rowsUpserted += 1;
    }

    return { tablesWritten: Array.from(tablesWritten), rowsUpserted };
  });
}

// ============================================================================
// Migration 034 — Phase 02 Printer Core & Phase 03 Windows Print Agent (4 tables)
// ============================================================================
export async function persistPrinterCoreToSql(
  client: SqlQueryClient,
  tenantId: string,
  state: Record<string, any>
): Promise<SqlWriteSummary> {
  return runTenantTx(client, tenantId, async () => {
    const tablesWritten = new Set<string>();
    let rowsUpserted = 0;

    // 6. print_agent_stations
    for (const st of state.stations || []) {
      await client.query(
        `INSERT INTO print_agent_stations (id, tenant_id, branch_id, station_name, status, lan_endpoint_url, agent_version, last_heartbeat_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
         ON CONFLICT (tenant_id, id) DO UPDATE SET
           status = EXCLUDED.status,
           lan_endpoint_url = EXCLUDED.lan_endpoint_url,
           agent_version = EXCLUDED.agent_version,
           last_heartbeat_at = EXCLUDED.last_heartbeat_at,
           updated_at = NOW()`,
        [
          st.id,
          tenantId,
          st.branchId || 'main',
          st.stationName || 'Cashier PC',
          st.status || 'ENROLLED',
          st.lanEndpointUrl ?? null,
          st.agentVersion ?? null,
          st.lastHeartbeatAt ?? null,
        ]
      );
      tablesWritten.add('print_agent_stations');
      rowsUpserted += 1;
    }

    // 7. print_devices
    for (const dev of state.devices || []) {
      await client.query(
        `INSERT INTO print_devices (id, tenant_id, branch_id, station_id, stable_hardware_id, display_name, transport, purpose, bluetooth_name, com_port, status, last_connected_at, active, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
         ON CONFLICT (tenant_id, id) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           status = EXCLUDED.status,
           last_connected_at = EXCLUDED.last_connected_at,
           active = EXCLUDED.active,
           updated_at = NOW()`,
        [
          dev.id,
          tenantId,
          dev.branchId || 'main',
          dev.stationId ?? null,
          dev.stableHardwareId || dev.id,
          dev.displayName || dev.id,
          dev.transport || 'USB',
          dev.purpose || 'BILL_DOCUMENT',
          dev.bluetoothName ?? null,
          dev.comPort ?? null,
          dev.liveStatus || dev.status || 'NOT_CONNECTED',
          dev.lastConnectedAt ?? null,
          dev.active !== false,
        ]
      );
      tablesWritten.add('print_devices');
      rowsUpserted += 1;
    }

    // 8. print_durable_jobs & 9. print_job_attempt_logs
    for (const job of state.jobs || []) {
      await client.query(
        `INSERT INTO print_durable_jobs (id, tenant_id, branch_id, document_type, source_id, allowed_transport, idempotency_key, payload_hash, payload_base64, state, attempts, last_error, acked_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
         ON CONFLICT (tenant_id, id) DO UPDATE SET
           state = EXCLUDED.state,
           attempts = EXCLUDED.attempts,
           last_error = EXCLUDED.last_error,
           acked_at = EXCLUDED.acked_at,
           updated_at = NOW()`,
        [
          job.id,
          tenantId,
          job.branchId || 'main',
          job.documentType || 'BILL',
          job.sourceId || job.id,
          job.allowedTransport || 'USB_COM',
          job.idempotencyKey || job.id,
          job.payloadHash || 'sha256',
          job.payloadBase64 || '',
          job.state || 'QUEUED',
          Number(job.attempts || 0),
          job.lastError ?? null,
          job.ackedAt ?? null,
        ]
      );
      tablesWritten.add('print_durable_jobs');
      rowsUpserted += 1;

      for (const att of job.attemptLogs || []) {
        await client.query(
          `INSERT INTO print_job_attempt_logs (id, tenant_id, job_id, attempt_number, station_id, device_id, outcome, error_message)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [
            att.id || `att-${job.id}-${att.attemptNumber || 1}`,
            tenantId,
            job.id,
            Number(att.attemptNumber || 0),
            att.stationId ?? null,
            att.deviceId ?? null,
            att.outcome || 'CLAIMED',
            att.errorMessage ?? null,
          ]
        );
        tablesWritten.add('print_job_attempt_logs');
        rowsUpserted += 1;
      }
    }

    return { tablesWritten: Array.from(tablesWritten), rowsUpserted };
  });
}

// ============================================================================
// Migration 035 — Phase 04 Print Designer (3 tables)
// ============================================================================
export async function persistPrintDesignerToSql(
  client: SqlQueryClient,
  tenantId: string,
  state: Record<string, any>
): Promise<SqlWriteSummary> {
  return runTenantTx(client, tenantId, async () => {
    const tablesWritten = new Set<string>();
    let rowsUpserted = 0;

    // 10. print_designer_templates & 11. print_designer_revisions
    for (const tpl of state.templates || []) {
      await client.query(
        `INSERT INTO print_designer_templates (id, tenant_id, branch_id, document_type, name, paper_width_mm, active_revision_id, draft_blocks_json, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, NOW())
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           paper_width_mm = EXCLUDED.paper_width_mm,
           active_revision_id = EXCLUDED.active_revision_id,
           draft_blocks_json = EXCLUDED.draft_blocks_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()`,
        [
          tpl.id,
          tenantId,
          tpl.branchId || 'branch-main',
          tpl.documentType || 'RECEIPT',
          tpl.name || 'Receipt',
          Number(tpl.paperWidthMm || 80),
          tpl.activeRevisionId ?? null,
          JSON.stringify(tpl.draftBlocks || []),
          tpl.updatedBy || 'System',
        ]
      );
      tablesWritten.add('print_designer_templates');
      rowsUpserted += 1;

      for (const rev of tpl.revisions || []) {
        await client.query(
          `INSERT INTO print_designer_revisions (id, tenant_id, template_id, revision_number, paper_width_mm, blocks_json, schema_hash, published_by, publish_note)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
           ON CONFLICT (id) DO NOTHING`,
          [
            rev.id,
            tenantId,
            tpl.id,
            Number(rev.revisionNumber || 1),
            Number(rev.paperWidthMm || 80),
            JSON.stringify(rev.blocks || []),
            rev.schemaHash || 'sha256',
            rev.publishedBy || 'System',
            rev.publishNote ?? null,
          ]
        );
        tablesWritten.add('print_designer_revisions');
        rowsUpserted += 1;
      }
    }

    // 12. print_designer_assets
    for (const asset of state.assets || []) {
      await client.query(
        `INSERT INTO print_designer_assets (id, tenant_id, asset_hash, mime_type, width_px, height_px, data_url, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (tenant_id, asset_hash) DO NOTHING`,
        [
          asset.id,
          tenantId,
          asset.assetHash,
          asset.mimeType,
          Number(asset.widthPx || 1),
          Number(asset.heightPx || 1),
          asset.dataUrl,
          asset.uploadedBy || 'System',
        ]
      );
      tablesWritten.add('print_designer_assets');
      rowsUpserted += 1;
    }

    return { tablesWritten: Array.from(tablesWritten), rowsUpserted };
  });
}

// ============================================================================
// Migration 035 — Phase 05 Report Centre (2 tables)
// ============================================================================
export async function persistReportCentreToSql(
  client: SqlQueryClient,
  tenantId: string,
  state: Record<string, any>
): Promise<SqlWriteSummary> {
  return runTenantTx(client, tenantId, async () => {
    const tablesWritten = new Set<string>();
    let rowsUpserted = 0;

    // 13. report_centre_favourites
    const favMap = state.favouritesByUser || {};
    for (const [userId, reportIds] of Object.entries(favMap)) {
      for (const reportId of (reportIds as string[]) || []) {
        await client.query(
          `INSERT INTO report_centre_favourites (id, tenant_id, user_id, report_id)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, user_id, report_id) DO NOTHING`,
          [`fav-${userId}-${reportId}`, tenantId, userId, reportId]
        );
        tablesWritten.add('report_centre_favourites');
        rowsUpserted += 1;
      }
    }

    // 14. report_centre_export_audit
    for (const exp of state.exports || []) {
      await client.query(
        `INSERT INTO report_centre_export_audit (id, tenant_id, branch_id, user_id, user_role, report_id, export_format, filter_json, row_count, snapshot_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
         ON CONFLICT (id) DO NOTHING`,
        [
          exp.id,
          tenantId,
          exp.branchId || 'branch-main',
          exp.actorId || 'System',
          exp.actorRole || 'OWNER',
          exp.reportId,
          exp.format || 'CSV',
          JSON.stringify(exp.filters || {}),
          Number(exp.rowCount || 0),
          exp.snapshotHash || 'sha256',
        ]
      );
      tablesWritten.add('report_centre_export_audit');
      rowsUpserted += 1;
    }

    return { tablesWritten: Array.from(tablesWritten), rowsUpserted };
  });
}
