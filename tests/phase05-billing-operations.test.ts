import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  allocatePaymentToInvoice,
  commitUsageReservation,
  computeProviderWebhookSignature,
  configurePaymentProvider,
  configureSendqonDunning,
  createBillingInvoice,
  createProviderPaymentIntent,
  decideBankSlipReview,
  evaluateBillingOpsPosContinuity,
  getActiveRegionalPricebook,
  getTenantBillingOperationsState,
  migrateTenantBillingCurrency,
  PROVIDER_CAPABILITY_REGISTRY,
  publishRegionalPricebookVersion,
  recordPaymentRefundOrChargeback,
  releaseUsageReservation,
  reserveMeteredUsage,
  roundMinorUnits,
  runAutomatedDunningForInvoice,
  setWalletCreditLimit,
  submitBankSlipReview,
  topupUsageWallet,
  verifyAndProcessProviderWebhook,
  verifyRegionalPricebookEligibility,
  verifyWalletLedgerConservation,
} from '../server/services/billing-operations-engine.ts';
import {
  isBillingOpsSqlWriteThroughEnabled,
  persistBillingOperationsToSql,
} from '../server/services/billing-operations-sql-repo.ts';

const REPO_ROOT = process.cwd();

function sha256File(relPath: string): string {
  const buf = fs.readFileSync(path.join(REPO_ROOT, relPath));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('P05-1: Migrations 019-026 remain byte-identical and Migration 027 is additive, idempotent, RLS-hardened with append-only ledger triggers', () => {
  const lockedHashes: Record<string, string> = {
    'migrations/019_accounting_gl_petty_and_master_roadmap.sql':
      'd781162f5a67ba33e0602f98c9333098a2880b16df7168ae95e8d7ae1610de17',
    'migrations/020_gl_posting_failures_and_aging_due_date.sql':
      'e1f7e8ff0ef36927b4f488908527539559dce2f4f4a4b24a20249c015d5c9b67',
    'migrations/021_pg_safety_f01_f08_forward_fixes.sql':
      'c85e2bb10525f9832452736e2bdf70509f681a7e6ecae80de77ac0891b51a0ed',
    'migrations/022_unified_franchise_pricing_engine.sql':
      'b1f0d5b5ef1916b8dccd74890a75aa234d93e5fbb961121d4b8bbf143edb75ca',
    'migrations/023_pricing_integration_closure.sql':
      '7437b3c780759d77713a91fba452cbbabe8f507997de5b2708bc62b0b019b7c8',
    'migrations/024_unified_billing_and_entitlements.sql':
      '6dd55b81e2d266d1ba57206859260f7c68a4a5ec147bdbdc0285d3bc16295806',
    'migrations/025_franchise_legal_hierarchy_and_inheritance.sql':
      '88a97d544785e145a42a5153ea17a8a858e974a5634697ce40812dc55465cc32',
    'migrations/026_branch_and_terminal_subscription_controls.sql':
      '3170d4a1835ccd9f2b5d2fde93cc8d4fbfccd94634b9ce3cfec6cb991505a81f',
  };
  for (const [rel, expected] of Object.entries(lockedHashes)) {
    assert.equal(sha256File(rel), expected, `${rel} must remain byte-identical`);
  }

  const sql = fs.readFileSync(
    path.join(REPO_ROOT, 'migrations/027_billing_operations_usage_and_payment_providers.sql'),
    'utf8'
  );
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\s+TABLE\b/i);
  for (const tbl of [
    'regional_pricebook_version',
    'wallet',
    'wallet_entry',
    'usage_reservation',
    'usage_event',
    'invoice',
    'invoice_line',
    'payment',
    'allocation',
    'bank_slip_review',
    'dunning_policy',
    'collection_attempt',
    'provider_event',
    'billing_outbox',
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${tbl}\\b`));
  }
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /app\.current_tenant_id/);
  assert.match(sql, /IN \(''platform_admin'', ''on''\)/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON %I/);
  assert.match(sql, /BEFORE TRUNCATE ON %I/);
  assert.match(sql, /REVOKE TRUNCATE, DELETE ON %I FROM restu_app/);
  // Canonical PKR seed present; international currencies seeded unconfigured (FALSE)
  assert.match(sql, /600000, 1200000, 2400000/);
  assert.match(sql, /'rpb_sar_v1', 'SAR', 1, '\["SA"\]'::jsonb, NULL, NULL, NULL, NULL, NULL, NULL, '\{\}'::jsonb, FALSE/);
});

test('P05-2: Canonical PKR unchanged, international rates never invented, anti-arbitrage & controlled currency migration', () => {
  const tenantId = `t_p05_pb_${Date.now()}`;
  const pkr = getActiveRegionalPricebook(tenantId, 'PKR');
  assert.ok(pkr);
  assert.equal(pkr.starterMonthlyMinor, 600000);
  assert.equal(pkr.growthMonthlyMinor, 1200000);
  assert.equal(pkr.proMonthlyMinor, 2400000);
  assert.equal(pkr.extraBranchMinor, 1000000);
  assert.equal(pkr.franchiseOutletMinor, 1000000);
  assert.equal(pkr.franchiseHqMinor, 1500000);

  // International currencies are UNCONFIGURED until Super-Admin publishes them
  assert.equal(getActiveRegionalPricebook(tenantId, 'SAR'), null);
  assert.equal(getActiveRegionalPricebook(tenantId, 'AED'), null);
  assert.equal(getActiveRegionalPricebook(tenantId, 'USD'), null);
  assert.equal(getActiveRegionalPricebook(tenantId, 'GBP'), null);

  // Non-Super-Admin cannot publish pricebooks
  assert.throws(
    () =>
      publishRegionalPricebookVersion(tenantId, {
        currency: 'SAR',
        starterMonthlyMinor: 10000,
        growthMonthlyMinor: 20000,
        proMonthlyMinor: 30000,
        extraBranchMinor: 15000,
        franchiseOutletMinor: 15000,
        franchiseHqMinor: 25000,
        actorId: 'tenant_user',
        isSuperAdmin: false,
      }),
    /Super-Admin/i
  );

  // Super-Admin publishes SAR pricebook
  const sar = publishRegionalPricebookVersion(tenantId, {
    currency: 'SAR',
    eligibleCountries: ['SA'],
    starterMonthlyMinor: 25000,
    growthMonthlyMinor: 50000,
    proMonthlyMinor: 90000,
    extraBranchMinor: 35000,
    franchiseOutletMinor: 35000,
    franchiseHqMinor: 55000,
    meterRatesMinor: { WHATSAPP: 15, SMS: 20, AI: 50, OCR: 100, ONLINE_ORDERS: 25 },
    actorId: 'asadchoudhary@rektrs.com',
    isSuperAdmin: true,
  });
  assert.equal(sar.isPublished, true);

  // Anti-arbitrage: PK billing country cannot use SAR pricebook
  const badCheck = verifyRegionalPricebookEligibility(tenantId, {
    billingCountry: 'PK',
    legalEntityId: 'le_pk_1',
    requestedCurrency: 'SAR',
  });
  assert.equal(badCheck.eligible, false);
  assert.match(badCheck.reason || '', /ANTI_ARBITRAGE_COUNTRY_MISMATCH/);

  // Controlled migration with verified SA legal entity succeeds
  const migrated = migrateTenantBillingCurrency(tenantId, {
    targetCurrency: 'SAR',
    billingCountry: 'SA',
    legalEntityId: 'le_sa_cr_7001234567',
    evidenceRef: 'CR-7001234567-VERIFIED',
    actorId: 'asadchoudhary@rektrs.com',
    isSuperAdmin: true,
  });
  assert.equal(migrated.activeCurrency, 'SAR');
  assert.equal(migrated.migrationHistory.length, 1);
});

test('P05-3: Metered usage wallets (reserve/commit/release), insufficient funds, deduplication, rounding & ledger conservation', () => {
  const tenantId = `t_p05_wal_${Date.now()}`;

  // Unconfigured meter rate fails explicitly (412)
  assert.throws(
    () =>
      reserveMeteredUsage(tenantId, {
        meterKey: 'WHATSAPP',
        quantity: 10,
        idempotencyKey: 'res_unconf_1',
      }),
    /not configured/i
  );

  // Super-Admin configures PKR meter rates while keeping canonical PKR plan rates intact
  publishRegionalPricebookVersion(tenantId, {
    currency: 'PKR',
    eligibleCountries: ['PK'],
    starterMonthlyMinor: 600000,
    growthMonthlyMinor: 1200000,
    proMonthlyMinor: 2400000,
    extraBranchMinor: 1000000,
    franchiseOutletMinor: 1000000,
    franchiseHqMinor: 1500000,
    meterRatesMinor: { WHATSAPP: 500, SMS: 300, AI: 1000, OCR: 1500, ONLINE_ORDERS: 200 },
    actorId: 'asadchoudhary@rektrs.com',
    isSuperAdmin: true,
  });

  // Insufficient funds blocked (no negative balance unless approved credit)
  assert.throws(
    () =>
      reserveMeteredUsage(tenantId, {
        meterKey: 'WHATSAPP',
        quantity: 2,
        idempotencyKey: 'res_insuff_1',
      }),
    /Insufficient wallet balance/i
  );

  // Top up wallet (idempotent)
  const t1 = topupUsageWallet(tenantId, {
    currency: 'PKR',
    amountMinor: 5000,
    idempotencyKey: 'topup_1',
    referenceType: 'BANK_SLIP',
    referenceId: 'slip_ref_1',
    actorId: 'finance_admin',
  });
  const t1Dup = topupUsageWallet(tenantId, {
    currency: 'PKR',
    amountMinor: 5000,
    idempotencyKey: 'topup_1',
    referenceType: 'BANK_SLIP',
    referenceId: 'slip_ref_1',
    actorId: 'finance_admin',
  });
  assert.equal(t1.deduplicated, false);
  assert.equal(t1Dup.deduplicated, true);
  assert.equal(t1Dup.wallet.balanceMinor, 5000);

  // Reserve 4 WhatsApp messages (2000 minor), commit 3 (1500 minor, 500 released)
  const r1 = reserveMeteredUsage(tenantId, {
    meterKey: 'WHATSAPP',
    quantity: 4,
    idempotencyKey: 'res_wa_1',
  });
  assert.equal(r1.wallet.reservedMinor, 2000);
  const c1 = commitUsageReservation(tenantId, {
    reservationId: r1.reservation.id,
    actualQuantity: 3,
    providerChannel: 'SENDQON',
    actorId: 'system_worker',
  });
  assert.equal(c1.reservation.committedMinor, 1500);
  assert.equal(c1.reservation.releasedMinor, 500);

  // Duplicate commit is idempotent
  const c1Dup = commitUsageReservation(tenantId, {
    reservationId: r1.reservation.id,
    actualQuantity: 3,
    actorId: 'system_worker',
  });
  assert.equal(c1Dup.deduplicated, true);

  // Reserve + full release
  const r2 = reserveMeteredUsage(tenantId, {
    meterKey: 'OCR',
    quantity: 1,
    idempotencyKey: 'res_ocr_1',
  });
  const rel = releaseUsageReservation(tenantId, r2.reservation.id);
  assert.equal(rel.reservation.status, 'RELEASED');
  assert.equal(rel.wallet.reservedMinor, 0);

  // Approved credit limit permits controlled negative balance
  setWalletCreditLimit(tenantId, { currency: 'PKR', creditLimitMinor: 1000, isSuperAdmin: true });
  const r3 = reserveMeteredUsage(tenantId, {
    meterKey: 'AI',
    quantity: 4, // 4000 minor vs 3500 balance + 1000 credit = 4500 available
    idempotencyKey: 'res_ai_credit',
  });
  commitUsageReservation(tenantId, { reservationId: r3.reservation.id, actorId: 'system_worker' });

  // Ledger conservation invariant: SUM(deltaMinor) === balanceMinor
  const cons = verifyWalletLedgerConservation(tenantId, 'PKR');
  assert.equal(cons.conserved, true);
  assert.equal(cons.walletBalanceMinor, -500);
  assert.equal(cons.ledgerSumMinor, -500);

  // Exact integer rounding check (FLOOR vs HALF_UP)
  assert.equal(roundMinorUnits(5, 2, 'FLOOR'), 2);
  assert.equal(roundMinorUnits(5, 2, 'HALF_UP'), 3);
});

test('P05-4: Invoice tax=0 without fiscal plugin, bank-slip maker-checker, concurrent approval lock, and chargeback/refund reversal', () => {
  const tenantId = `t_p05_inv_${Date.now()}`;
  const inv = createBillingInvoice(tenantId, {
    lines: [{ lineType: 'SUBSCRIPTION', description: 'Growth Plan Monthly', quantity: 1, unitAmountMinor: 1200000 }],
  });
  assert.equal(inv.taxMinor, 0, 'Tax must be 0 when no fiscal plugin is configured');
  assert.equal(inv.totalMinor, 1200000);

  // Bank slip requires private storage key (rejects public URL)
  assert.throws(
    () =>
      submitBankSlipReview(tenantId, {
        invoiceId: inv.id,
        claimedAmountMinor: 1200000,
        bankReference: 'HBL-998877',
        privateStorageKey: 'https://public-bucket.example.com/slip.png',
        receiptSha256: 'a'.repeat(64),
        idempotencyKey: 'slip_bad_url',
        submittedBy: 'maker@restaurant.com',
      }),
    /private object storage key/i
  );

  // Valid submission does NOT auto-credit invoice
  const sub = submitBankSlipReview(tenantId, {
    invoiceId: inv.id,
    claimedAmountMinor: 1200000,
    bankReference: 'HBL-998877',
    privateStorageKey: 'private/slips/2026/12/hbl-998877.pdf',
    receiptSha256: 'b'.repeat(64),
    idempotencyKey: 'slip_ok_1',
    submittedBy: 'maker@restaurant.com',
  });
  assert.equal(sub.slip.status, 'PENDING_REVIEW');
  assert.equal(getTenantBillingOperationsState(tenantId).invoices[0].balanceDueMinor, 1200000);

  // Maker-checker blocks self-approval
  assert.throws(
    () =>
      decideBankSlipReview(tenantId, {
        slipId: sub.slip.id,
        decision: 'APPROVE',
        expectedVersion: 1,
        actorId: 'maker@restaurant.com',
        isAdmin: true,
      }),
    /Maker-checker/i
  );

  // Checker approves at version 1
  const approved = decideBankSlipReview(tenantId, {
    slipId: sub.slip.id,
    decision: 'APPROVE',
    expectedVersion: 1,
    actorId: 'checker@rektrs.com',
    isAdmin: true,
  });
  assert.equal(approved.slip.status, 'APPROVED');
  assert.equal(approved.invoice.status, 'PAID');
  assert.equal(approved.invoice.balanceDueMinor, 0);

  // Concurrent second approval with stale version 1 fails deterministically (409)
  assert.throws(
    () =>
      decideBankSlipReview(tenantId, {
        slipId: sub.slip.id,
        decision: 'APPROVE',
        expectedVersion: 1,
        actorId: 'checker2@rektrs.com',
        isAdmin: true,
      }),
    /already been processed/i
  );

  // Chargeback reverses allocation and re-opens invoice balance due
  const cb = recordPaymentRefundOrChargeback(tenantId, {
    paymentId: approved.payment!.id,
    kind: 'CHARGEBACK',
    amountMinor: 1200000,
    idempotencyKey: 'cb_1',
    actorId: 'risk_ops',
  });
  assert.equal(cb.payment.status, 'CHARGEBACK');
  assert.equal(cb.affectedInvoices[0].status, 'OPEN');
  assert.equal(cb.affectedInvoices[0].balanceDueMinor, 1200000);
});

test('P05-5: Payment providers validate-or-error, timeout unknown outcome reconciliation, invalid/duplicate webhook security', () => {
  const tenantId = `t_p05_prov_${Date.now()}`;
  assert.equal(PROVIDER_CAPABILITY_REGISTRY.STRIPE_BILLING.entitlementAuthority, false);
  assert.equal(PROVIDER_CAPABILITY_REGISTRY.PAYFAST.entitlementAuthority, false);
  assert.equal(PROVIDER_CAPABILITY_REGISTRY.PAYTABS.entitlementAuthority, false);

  // Unconfigured provider fails with 503 (never fake success)
  assert.throws(
    () =>
      createProviderPaymentIntent(tenantId, {
        provider: 'PAYFAST',
        amountMinor: 600000,
        currency: 'PKR',
        idempotencyKey: 'pi_unconf_1',
      }),
    /not configured/i
  );

  // Enabling provider without required credentials fails validation
  assert.throws(
    () =>
      configurePaymentProvider(tenantId, {
        provider: 'PAYFAST',
        enabled: true,
        environment: 'SANDBOX',
        actorId: 'asadchoudhary@rektrs.com',
        isSuperAdmin: true,
      }),
    /missing required credentials/i
  );

  // Configure PayFast properly
  const webhookSecret = 'whsec_test_payfast_secret_123456';
  configurePaymentProvider(tenantId, {
    provider: 'PAYFAST',
    enabled: true,
    environment: 'SANDBOX',
    merchantId: 'PF-MERCHANT-01',
    apiKey: 'pf_live_key_12345678',
    webhookSecret,
    actorId: 'asadchoudhary@rektrs.com',
    isSuperAdmin: true,
  });

  // Unsupported currency for PayFast (USD) rejected
  assert.throws(
    () =>
      createProviderPaymentIntent(tenantId, {
        provider: 'PAYFAST',
        amountMinor: 5000,
        currency: 'USD',
        idempotencyKey: 'pi_pf_usd',
      }),
    /does not support USD/i
  );

  const inv = createBillingInvoice(tenantId, {
    lines: [{ lineType: 'SUBSCRIPTION', description: 'Starter Monthly', quantity: 1, unitAmountMinor: 600000 }],
  });

  // Timeout unknown outcome puts payment in UNKNOWN_TIMEOUT + queues reconciliation outbox
  const pi = createProviderPaymentIntent(tenantId, {
    provider: 'PAYFAST',
    amountMinor: 600000,
    currency: 'PKR',
    idempotencyKey: 'pi_timeout_1',
    invoiceId: inv.id,
    simulatedTransportOutcome: 'TIMEOUT_UNKNOWN',
  });
  assert.equal(pi.payment.status, 'UNKNOWN_TIMEOUT');

  const rawPayload = JSON.stringify({
    providerEventId: 'evt_pf_001',
    eventType: 'PAYMENT_SETTLED',
    paymentId: pi.payment.id,
    providerPaymentRef: 'PF-TXN-8899',
  });

  // Invalid webhook signature rejected with 401
  assert.throws(
    () =>
      verifyAndProcessProviderWebhook(tenantId, {
        provider: 'PAYFAST',
        providerEventId: 'evt_pf_001',
        eventType: 'PAYMENT_SETTLED',
        paymentId: pi.payment.id,
        rawPayload,
        signatureHex: '0'.repeat(64),
      }),
    /signature verification failed/i
  );

  // Valid signed webhook reconciles UNKNOWN_TIMEOUT -> SETTLED & pays invoice
  const validSig = computeProviderWebhookSignature(webhookSecret, rawPayload);
  const ok1 = verifyAndProcessProviderWebhook(tenantId, {
    provider: 'PAYFAST',
    providerEventId: 'evt_pf_001',
    eventType: 'PAYMENT_SETTLED',
    paymentId: pi.payment.id,
    providerPaymentRef: 'PF-TXN-8899',
    rawPayload,
    signatureHex: validSig,
  });
  assert.equal(ok1.deduplicated, false);
  assert.equal(ok1.payment?.status, 'SETTLED');
  assert.equal(getTenantBillingOperationsState(tenantId).invoices[0].status, 'PAID');

  // Duplicate webhook is deduplicated without double allocation
  const ok2 = verifyAndProcessProviderWebhook(tenantId, {
    provider: 'PAYFAST',
    providerEventId: 'evt_pf_001',
    eventType: 'PAYMENT_SETTLED',
    paymentId: pi.payment.id,
    rawPayload,
    signatureHex: validSig,
  });
  assert.equal(ok2.deduplicated, true);
  assert.equal(getTenantBillingOperationsState(tenantId).allocations.length, 1);
});

test('P05-6: Automated dunning uses Sendqon only (never fake success) & POS checkout continuity invariant', () => {
  const tenantId = `t_p05_dun_${Date.now()}`;
  const inv = createBillingInvoice(tenantId, {
    lines: [{ lineType: 'SUBSCRIPTION', description: 'Pro Monthly', quantity: 1, unitAmountMinor: 2400000 }],
  });

  // Reject non-Sendqon direct Meta URL
  assert.throws(
    () =>
      configureSendqonDunning(tenantId, {
        enabled: true,
        baseUrl: 'https://graph.facebook.com/v19.0',
        actorId: 'admin',
        isAdmin: true,
      }),
    /Sendqon/i
  );

  // Unconfigured Sendqon never fakes success
  const unconf = runAutomatedDunningForInvoice(tenantId, {
    invoiceId: inv.id,
    daysOverdue: 10,
    idempotencyKey: 'dun_10d',
  });
  assert.equal(unconf.attempt.status, 'UNCONFIGURED');
  assert.equal(unconf.attempt.errorCode, 'SENDQON_NOT_CONFIGURED');
  assert.equal(unconf.posCheckoutAllowedMidShift, true);
  assert.equal(unconf.softDegradationActive, true);

  // Configure Sendqon properly -> queues SENDQON_DUNNING outbox
  configureSendqonDunning(tenantId, {
    enabled: true,
    baseUrl: 'https://sendqon.rektrs.com/api/v1',
    channel: 'whatsapp',
    apiKeyConfigured: true,
    recipientPhone: '03001234567',
    actorId: 'admin',
    isAdmin: true,
  });
  const queued = runAutomatedDunningForInvoice(tenantId, {
    invoiceId: inv.id,
    daysOverdue: 14,
    idempotencyKey: 'dun_14d',
  });
  assert.equal(queued.attempt.status, 'QUEUED');
  assert.equal(queued.posCheckoutAllowedMidShift, true);

  const continuity = evaluateBillingOpsPosContinuity(tenantId);
  assert.equal(continuity.posCheckoutAllowedMidShift, true);
  assert.equal(continuity.offlineContinuityAllowed, true);
});

test('P05-7: SQL write-through OFF by default, atomic BEGIN->set_config->COMMIT & ROLLBACK on error, and UI obeys owner rules', async () => {
  const prev = process.env.RESTU_BILLING_OPS_SQL_WRITE_THROUGH;
  delete process.env.RESTU_BILLING_OPS_SQL_WRITE_THROUGH;
  assert.equal(isBillingOpsSqlWriteThroughEnabled(), false);

  const tenantId = `t_p05_sql_${Date.now()}`;
  const state = getTenantBillingOperationsState(tenantId);
  const queries: string[] = [];
  const mockClient = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rows: [] };
    },
  };

  const skipped = await persistBillingOperationsToSql(mockClient, tenantId, state);
  assert.equal(skipped.skipped, true);
  assert.equal(queries.length, 0);

  process.env.RESTU_BILLING_OPS_SQL_WRITE_THROUGH = 'true';
  try {
    const okRes = await persistBillingOperationsToSql(mockClient, tenantId, state);
    assert.equal(okRes.ok, true);
    assert.equal(queries[0], 'BEGIN');
    assert.match(queries[1], /set_config\('app\.current_tenant_id'/);
    assert.equal(queries[queries.length - 1], 'COMMIT');

    const failQueries: string[] = [];
    const failingClient = {
      query: async (sql: string) => {
        failQueries.push(sql);
        if (sql.includes('INSERT INTO wallet')) throw new Error('DB_WRITE_FAILED');
        return { rows: [] };
      },
    };
    const failRes = await persistBillingOperationsToSql(failingClient, tenantId, state);
    assert.equal(failRes.ok, false);
    assert.equal(failQueries[failQueries.length - 1], 'ROLLBACK');
  } finally {
    if (prev === undefined) delete process.env.RESTU_BILLING_OPS_SQL_WRITE_THROUGH;
    else process.env.RESTU_BILLING_OPS_SQL_WRITE_THROUGH = prev;
  }

  // UI Business English & owner rules check
  const uiCode = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/BillingOperationsCenterPanel.tsx'),
    'utf8'
  );
  assert.doesNotMatch(uiCode, /\bRektrs\b/i);
  assert.doesNotMatch(uiCode, /\bPhase\s*0?[0-9]\b/i);
  assert.doesNotMatch(uiCode, /\b(P-0\d|M-0\d|E-0\d)\b/);
  assert.match(uiCode, /Loading billing centre/);
  assert.match(uiCode, /Access Restricted/);
  assert.match(uiCode, /Retry/);
});
