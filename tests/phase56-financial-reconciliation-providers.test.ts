import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  __resetFinancialReconciliationForTests,
  assertHonestSettlementTransition,
  evaluateFiscalProviderReadiness,
  evaluatePaymentProviderReadiness,
  listFinancialReconciliationRuns,
  recordProviderVerificationEvidence,
  requeueDeadLetterFiscalEntries,
  runTenantFinancialReconciliation,
  UnverifiedSettlementError,
} from '../server/services/financial-reconciliation.ts';
import { clearAllDurableStoreMemoryCaches, flushAllDurableStores } from '../server/services/durable-module-store.ts';
import { getTenantFiscalConfig, updateTenantFiscalConfig } from '../server/services/fiscal-zatca-engine.ts';

test('Phase 6 Gate: Migration 017 enforces RLS, Dr === Cr trial balance CHECK, and receipt-backed VERIFIED_LIVE CHECK', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'migrations', '017_financial_reconciliation.sql'),
    'utf-8',
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS financial_reconciliation_runs/i);
  assert.match(sql, /ALTER TABLE financial_reconciliation_runs FORCE ROW LEVEL SECURITY/i);
  assert.match(sql, /trial_balance_balanced = \(trial_balance_debit_paisa = trial_balance_credit_paisa\)/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS provider_verification_evidence/i);
  assert.match(sql, /ALTER TABLE provider_verification_evidence FORCE ROW LEVEL SECURITY/i);
  assert.match(sql, /verification_status <> 'VERIFIED_LIVE'/i);
});

test('Phase 6 Gate: Honest provider verification blocks placeholder/missing creds, never fakes VERIFIED_LIVE without receipt, and enforces Non-Filer suppression', async () => {
  __resetFinancialReconciliationForTests();
  const tid = 'p6-honest-provider-tenant';

  // 1. Placeholder credentials -> CONFIG_MISSING
  const placeholder = evaluatePaymentProviderReadiness({
    tenantId: tid,
    provider: 'JAZZCASH',
    environment: 'PRODUCTION',
    credentials: { merchantId: 'demo', password: 'changeme', integritySalt: 'xxxx1234' },
  });
  assert.equal(placeholder.verificationStatus, 'CONFIG_MISSING');
  assert.deepEqual(placeholder.missingFields, ['merchantId', 'password', 'integritySalt']);

  // 2. Real-looking credentials without authoritative handshake -> UNVERIFIED (never VERIFIED_LIVE)
  const unverified = evaluatePaymentProviderReadiness({
    tenantId: tid,
    provider: 'JAZZCASH',
    environment: 'PRODUCTION',
    credentials: { merchantId: 'MC98765', password: 'prodSecretPassword!1', integritySalt: 'S9a8b7c6d5e4' },
  });
  assert.equal(unverified.verificationStatus, 'UNVERIFIED');
  assert.ok(unverified.credentialFingerprintSha256);

  // 3. Reject marking verified without receipt
  await assert.rejects(
    () =>
      recordProviderVerificationEvidence({
        tenantId: tid,
        providerCategory: 'PAYMENT',
        providerCode: 'JAZZCASH',
        environment: 'PRODUCTION',
        credentialFingerprintSha256: unverified.credentialFingerprintSha256!,
        authoritativeReceiptRef: '',
        verifiedBy: 'owner-1',
      }),
    UnverifiedSettlementError,
  );

  // 4. Record authoritative receipt -> VERIFIED_LIVE
  const verified = await recordProviderVerificationEvidence({
    tenantId: tid,
    providerCategory: 'PAYMENT',
    providerCode: 'JAZZCASH',
    environment: 'PRODUCTION',
    credentialFingerprintSha256: unverified.credentialFingerprintSha256!,
    authoritativeReceiptRef: 'JC-LIVE-TXN-20261215-9911',
    verifiedBy: 'owner-1',
  });
  assert.equal(verified.verificationStatus, 'VERIFIED_LIVE');

  const afterVerify = evaluatePaymentProviderReadiness({
    tenantId: tid,
    provider: 'JAZZCASH',
    environment: 'PRODUCTION',
    credentials: { merchantId: 'MC98765', password: 'prodSecretPassword!1', integritySalt: 'S9a8b7c6d5e4' },
  });
  assert.equal(afterVerify.verificationStatus, 'VERIFIED_LIVE');

  // 5. Rotating credentials invalidates prior VERIFIED_LIVE back to UNVERIFIED
  const rotated = evaluatePaymentProviderReadiness({
    tenantId: tid,
    provider: 'JAZZCASH',
    environment: 'PRODUCTION',
    credentials: { merchantId: 'MC98765', password: 'newRotatedPassword!2', integritySalt: 'S9a8b7c6d5e4' },
  });
  assert.equal(rotated.verificationStatus, 'UNVERIFIED');

  // 6. Pakistan Non-Filer regime suppresses fiscal authority claims cleanly
  updateTenantFiscalConfig(tid, { regime: 'PAKISTAN_NON_FILER' });
  const fiscalNonFiler = evaluateFiscalProviderReadiness({
    tenantId: tid,
    config: getTenantFiscalConfig(tid),
  });
  assert.equal(fiscalNonFiler.providerCode, 'PAKISTAN_NON_FILER');
  assert.equal(fiscalNonFiler.verificationStatus, 'UNVERIFIED');
});

test('Phase 6 Gate: Settlement guard blocks unverified PAID/SETTLED transitions and enforces exact integer-paisa refund ceilings', () => {
  assert.throws(
    () =>
      assertHonestSettlementTransition({
        targetStatus: 'SETTLED',
        signatureVerified: false,
        providerTxnId: 'TXN-12345',
        amountPaisa: 150000,
      }),
    UnverifiedSettlementError,
  );

  assert.throws(
    () =>
      assertHonestSettlementTransition({
        targetStatus: 'PAID',
        signatureVerified: true,
        providerTxnId: '',
        amountPaisa: 150000,
      }),
    UnverifiedSettlementError,
  );

  // Valid verified settlement passes
  assert.doesNotThrow(() =>
    assertHonestSettlementTransition({
      targetStatus: 'SETTLED',
      signatureVerified: true,
      providerTxnId: 'RAAST-99887766',
      amountPaisa: 150000,
    }),
  );

  // Over-refund blocked
  assert.throws(
    () =>
      assertHonestSettlementTransition({
        targetStatus: 'REFUNDED',
        signatureVerified: true,
        providerTxnId: 'RAAST-99887766',
        amountPaisa: 60000,
        alreadyRefundedPaisa: 100000,
        settledAmountPaisa: 150000,
      }),
    UnverifiedSettlementError,
  );
});

test('Phase 6 Gate: Reconciliation engine audits Dr===Cr, Account 1020 clearing, fiscal dead-letters, and survives simulated restart', async () => {
  __resetFinancialReconciliationForTests();
  const tid = 'p6-recon-tenant';

  // Balanced run
  const cleanRun = await runTenantFinancialReconciliation({
    tenantId: tid,
    createdBy: 'owner-1',
    journalEntries: [
      {
        id: 'JE-1',
        lines: [
          { accountCode: '1020', debitPaisa: 250000, creditPaisa: 0 },
          { accountCode: '4000', debitPaisa: 0, creditPaisa: 250000 },
        ],
      },
    ],
    paymentGatewayTxns: [
      { merchantTxnRef: 'ORD-1', status: 'SETTLED', amountPaisa: 250000, refundedPaisa: 0, ipnVerified: true, ipnRawRef: 'JC-777' },
    ],
    fiscalOutbox: [{ orderId: 'ORD-1', invoiceNo: 'PRA-9001', status: 'SUCCEEDED' }],
    orders: [{ id: 'ORD-1', fiscalInvoiceNo: 'PRA-9001', status: 'PAID' }],
  });
  assert.equal(cleanRun.status, 'BALANCED');
  assert.equal(cleanRun.trialBalanceBalanced, true);
  assert.equal(cleanRun.clearing1020VariancePaisa, 0);
  assert.equal(cleanRun.findings.length, 0);

  // Corrupted ledger + dead-letter fiscal + provisional invoice -> UNBALANCED_LEDGER
  const badOutbox = [
    { orderId: 'ORD-2', invoiceNo: 'PROVISIONAL-PRA-02', status: 'DEAD_LETTER', attempts: 5 },
    { orderId: 'ORD-1', invoiceNo: 'PRA-9001', status: 'SUCCEEDED', attempts: 1 },
  ];
  const badRun = await runTenantFinancialReconciliation({
    tenantId: tid,
    createdBy: 'owner-1',
    journalEntries: [
      {
        id: 'JE-BAD',
        lines: [
          { accountCode: '1000', debitPaisa: 100000, creditPaisa: 0 },
          { accountCode: '4000', debitPaisa: 0, creditPaisa: 90000 },
        ],
      },
    ],
    paymentGatewayTxns: [
      { merchantTxnRef: 'ORD-2', status: 'PENDING', amountPaisa: 50000, refundedPaisa: 0 },
    ],
    fiscalOutbox: badOutbox,
    orders: [{ id: 'ORD-2', fiscalInvoiceNo: 'PROVISIONAL-PRA-02', status: 'PAID' }],
  });
  assert.equal(badRun.status, 'UNBALANCED_LEDGER');
  assert.equal(badRun.trialBalanceBalanced, false);
  assert.equal(badRun.unbalancedJournalCount, 1);
  assert.equal(badRun.clearing1020VariancePaisa, 50000);
  assert.equal(badRun.fiscalDeadLetterCount, 1);
  assert.equal(badRun.provisionalFiscalOrderCount, 1);

  // Dead-letter requeue resets only DEAD_LETTER/FAILED items
  const requeue = requeueDeadLetterFiscalEntries(badOutbox);
  assert.equal(requeue.requeuedCount, 1);
  assert.equal(requeue.skippedCount, 1);
  assert.equal(badOutbox[0].status, 'PENDING_LOCAL_IMS');
  assert.equal(badOutbox[0].attempts, 0);

  // Restart survival check
  await flushAllDurableStores();
  clearAllDurableStoreMemoryCaches();
  const afterRestart = listFinancialReconciliationRuns(tid);
  assert.equal(afterRestart.length, 2);
  assert.equal(afterRestart[0].runId, badRun.runId);
  assert.equal(listFinancialReconciliationRuns('other-tenant-isolated').length, 0);
});
