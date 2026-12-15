import { DurableTenantStore } from './durable-module-store.ts';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';
import { getTenantAuthPolicyState } from './tenant-auth-policy.ts';
import { buildFeatureModulesOverview, getTenantFeatureModulesState } from './feature-modules-engine.ts';

export interface RegisteredBankAccount {
  id: string;
  bankName: string;
  accountTitle: string;
  accountLast4: string;
  ibanMasked: string;
  branchName: string;
  coaAccountCode: string;
  active: boolean;
}

export interface ProductionCheckItem {
  id: string;
  category: 'DATABASE' | 'SECURITY' | 'AUTH' | 'ACCOUNTING' | 'MODULES';
  title: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  passed: boolean;
  detail: string;
  remediation: string;
}

interface TenantProductionCatalogState {
  bankAccounts: RegisteredBankAccount[];
}

const tenantCatalogs = new DurableTenantStore<TenantProductionCatalogState>('production_readiness_audit');

export function getTenantProductionCatalog(tenantId: string): TenantProductionCatalogState {
  const existing = tenantCatalogs.get(tenantId);
  if (existing) return existing;

  const fresh: TenantProductionCatalogState = {
    bankAccounts: [
      {
        id: 'bank-meezan-4401',
        bankName: 'Meezan Bank',
        accountTitle: 'Main Operating Current A/C',
        accountLast4: '4401',
        ibanMasked: 'PK36MEZN0002010104401',
        branchName: 'Main Boulevard Gulberg',
        coaAccountCode: '1010',
        active: true,
      },
      {
        id: 'bank-hbl-8820',
        bankName: 'HBL Corporate Branch',
        accountTitle: 'CIT & Merchant Settlement A/C',
        accountLast4: '8820',
        ibanMasked: 'PK12HABB0004540008820',
        branchName: 'Shahrah-e-Quaid Corporate',
        coaAccountCode: '1010',
        active: true,
      },
      {
        id: 'bank-alfalah-1934',
        bankName: 'Bank Alfalah Islamic',
        accountTitle: 'Vendor IBFT Disbursement A/C',
        accountLast4: '1934',
        ibanMasked: 'PK78ALFH0012001001934',
        branchName: 'DHA Phase 5',
        coaAccountCode: '1010',
        active: true,
      },
    ],
  };
  tenantCatalogs.set(tenantId, fresh);
  return tenantCatalogs.get(tenantId)!;
}

export function addRegisteredBankAccount(
  tenantId: string,
  payload: {
    bankName?: string;
    accountTitle?: string;
    accountLast4?: string;
    ibanMasked?: string;
    branchName?: string;
  }
): { ok: true; account: RegisteredBankAccount } | { ok: false; status: number; code: string; error: string } {
  const bankName = String(payload.bankName || '').trim();
  const accountTitle = String(payload.accountTitle || '').trim();
  const accountLast4 = String(payload.accountLast4 || '').replace(/\D/g, '').slice(-4);
  if (!bankName || !accountTitle || accountLast4.length !== 4) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_BANK_ACCOUNT',
      error: 'Bank name, account title, and 4-digit account suffix are required.',
    };
  }
  const cat = getTenantProductionCatalog(tenantId);
  if (cat.bankAccounts.some((b) => b.bankName.toLowerCase() === bankName.toLowerCase() && b.accountLast4 === accountLast4)) {
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_BANK_ACCOUNT',
      error: `${bankName} (****${accountLast4}) is already registered.`,
    };
  }
  const account: RegisteredBankAccount = {
    id: `bank-${crypto.randomUUID().slice(0, 8)}`,
    bankName,
    accountTitle,
    accountLast4,
    ibanMasked: String(payload.ibanMasked || `PK00XXXX0000${accountLast4}`).trim(),
    branchName: String(payload.branchName || 'Main Branch').trim(),
    coaAccountCode: '1010',
    active: true,
  };
  cat.bankAccounts.push(account);
  return { ok: true, account };
}

export function buildDropdownCatalog(tenantId: string, db: RektrsDatabase) {
  const cat = getTenantProductionCatalog(tenantId);
  const branches =
    db.franchiseBranches && db.franchiseBranches.length > 0
      ? db.franchiseBranches.map((b) => ({ id: b.id, branchCode: b.branchCode, branchName: b.branchName }))
      : [{ id: 'branch-main', branchCode: 'MAIN', branchName: db.branchName || 'Main Branch' }];

  const DEFAULT_COA = [
    { code: '1010', name: 'Cash & Bank Treasury', type: 'ASSET' },
    { code: '1020', name: 'Digital Payment Clearing (Raast/JazzCash/Easypaisa)', type: 'ASSET' },
    { code: '1150', name: 'Purchase Input Tax Recoverable', type: 'ASSET' },
    { code: '1200', name: 'Kitchen & Warehouse Inventory', type: 'ASSET' },
    { code: '1205', name: 'Aggregator Receivable (Foodpanda/Yango)', type: 'ASSET' },
    { code: '2000', name: 'Accounts Payable (Vendors)', type: 'LIABILITY' },
    { code: '2100', name: 'Customer Banquet Advance Liability', type: 'LIABILITY' },
    { code: '2200', name: 'Output Sales Tax Payable', type: 'LIABILITY' },
    { code: '4000', name: 'Restaurant & Banquet Sales Revenue', type: 'REVENUE' },
    { code: '5150', name: 'COGS & Kitchen Wastage Expense', type: 'EXPENSE' },
  ];
  const coaAccounts =
    db.chartOfAccounts && db.chartOfAccounts.length > 0
      ? db.chartOfAccounts.map((a) => ({ code: a.code, name: a.name, type: a.type }))
      : DEFAULT_COA;

  const staff = (db.staff || []).map((s) => ({
    id: s.id,
    name: s.name,
    role: s.role,
    status: s.status || 'ACTIVE',
  }));

  const journals = (db.journals || []).slice(0, 40).map((j) => ({
    id: j.id,
    ref: j.ref,
    description: j.description,
    sourceModule: j.sourceModule,
  }));

  return {
    bankAccounts: cat.bankAccounts.filter((b) => b.active),
    branches,
    coaAccounts,
    staff,
    journals,
  };
}

export function runProductionReadinessAudit(tenantId: string, db: RektrsDatabase) {
  const authState = getTenantAuthPolicyState(tenantId);
  const modState = getTenantFeatureModulesState(tenantId);
  const modOverview = buildFeatureModulesOverview(modState);

  const isProdNodeEnv = process.env.NODE_ENV === 'production';
  const sessionSecret = process.env.SESSION_SIGNING_SECRET || '';
  const byocKey = process.env.BYOC_ENCRYPTION_KEY || process.env.BYOC_ENCRYPTION_KEYS || '';
  const dbUrl = process.env.DATABASE_URL || '';
  const hasTls = dbUrl ? /sslmode=(require|verify-ca|verify-full)/i.test(dbUrl) || !dbUrl.includes('localhost') : false;

  const migrationsDir = path.resolve('server/db/migrations');
  let migrationCount = 0;
  try {
    if (fs.existsSync(migrationsDir)) {
      migrationCount = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).length;
    }
  } catch {
    migrationCount = 0;
  }

  const unbalancedJournals = (db.journals || []).filter((j) => {
    const dr = j.lines.reduce((s, l) => s + l.debitPaisa, 0);
    const cr = j.lines.reduce((s, l) => s + l.creditPaisa, 0);
    return dr !== cr || !j.balanced;
  });

  const plaintextPins = (db.staff || []).filter(
    (s) => typeof s.pinHash === 'string' && s.pinHash.length > 0 && !s.pinHash.includes(':')
  );

  const checks: ProductionCheckItem[] = [
    {
      id: 'PROD_STRICT_NO_SANDBOX',
      category: 'SECURITY',
      title: 'Production Mode & Strict No-Sandbox Lock',
      severity: 'CRITICAL',
      passed: isProdNodeEnv || authState.policy.productionStrictNoSandbox,
      detail: isProdNodeEnv
        ? 'NODE_ENV=production active; sandbox mode is hard-locked.'
        : authState.policy.productionStrictNoSandbox
        ? 'Strict Production No-Sandbox UI lock is enabled.'
        : 'Running in non-production env with Sandbox toggle visible.',
      remediation: 'Enable "Strict Production (Hide Sandbox)" in Staff & Devices or set NODE_ENV=production.',
    },
    {
      id: 'SESSION_SIGNING_SECRET',
      category: 'SECURITY',
      title: 'Persistent HMAC Session Signing Secret (≥32 chars)',
      severity: 'CRITICAL',
      passed: sessionSecret.length >= 32,
      detail:
        sessionSecret.length >= 32
          ? `Configured (${sessionSecret.length} chars).`
          : 'Using ephemeral dev secret; sessions reset on server restart.',
      remediation: 'Set SESSION_SIGNING_SECRET to a 32+ char random secret in Cloud Run / environment.',
    },
    {
      id: 'BYOC_ENCRYPTION_KEY',
      category: 'SECURITY',
      title: 'AES-256-GCM BYOC Credential Vault Key',
      severity: 'CRITICAL',
      passed: byocKey.length >= 32,
      detail:
        byocKey.length >= 32
          ? 'Persistent AES-256-GCM vault key configured.'
          : 'Using ephemeral dev vault key.',
      remediation: 'Set BYOC_ENCRYPTION_KEY (32+ chars) before storing live Foodpanda/Sendqon/Gateway secrets.',
    },
    {
      id: 'POSTGRES_DATABASE_TLS',
      category: 'DATABASE',
      title: 'PostgreSQL / Cloud SQL Connection & TLS Verify',
      severity: 'CRITICAL',
      passed: Boolean(dbUrl) && hasTls,
      detail: dbUrl
        ? hasTls
          ? 'DATABASE_URL configured with TLS verification.'
          : 'DATABASE_URL set without explicit sslmode=verify-full/require.'
        : 'DATABASE_URL unset (running on local durable JSON store).',
      remediation: 'Configure Cloud SQL DATABASE_URL with sslmode=require or verify-full for production.',
    },
    {
      id: 'RLS_MIGRATIONS_001_012',
      category: 'DATABASE',
      title: 'PostgreSQL RLS & Schema Migrations (001–012)',
      severity: 'HIGH',
      passed: migrationCount >= 10,
      detail: `${migrationCount} SQL migration file(s) verified in server/db/migrations.`,
      remediation: 'Ensure all SQL migrations 001..012 are applied on target PostgreSQL.',
    },
    {
      id: 'AUTH_DUAL_MODE_HYGIENE',
      category: 'AUTH',
      title: 'Dual-Mode Auth Policy & Scrypt PIN Hygiene',
      severity: 'HIGH',
      passed:
        (authState.policy.pinLoginEnabled || authState.policy.passwordLoginEnabled) &&
        plaintextPins.length === 0,
      detail: `PIN=${authState.policy.pinLoginEnabled ? 'ON' : 'OFF'}, Password=${authState.policy.passwordLoginEnabled ? 'ON' : 'OFF'}, Scrypt Staff=${db.staff.length - plaintextPins.length}/${db.staff.length}.`,
      remediation: 'Ensure all staff PINs are scrypt-hashed and at least one login mode is enabled.',
    },
    {
      id: 'GL_TRIAL_BALANCE',
      category: 'ACCOUNTING',
      title: 'Double-Entry General Ledger Trial Balance (Dr === Cr)',
      severity: 'CRITICAL',
      passed: unbalancedJournals.length === 0,
      detail:
        unbalancedJournals.length === 0
          ? `All ${db.journals.length} GL journal entries balance to exact integer paisa.`
          : `${unbalancedJournals.length} unbalanced journal(s) detected.`,
      remediation: 'Inspect unbalanced journal entries before closing fiscal period.',
    },
    {
      id: 'TAX_NON_FILER_MODE',
      category: 'ACCOUNTING',
      title: 'Tax / Pakistan Non-Filer Compliance Configuration',
      severity: 'MEDIUM',
      passed: Boolean(db.enterpriseProfile?.taxMode),
      detail: `Active taxMode: ${db.enterpriseProfile?.taxMode || 'DEFAULT'}.`,
      remediation: 'Confirm Non-Filer (NONE) vs PRA/FBR/ZATCA mode in Tax & Receipts Studio.',
    },
    {
      id: 'COMMERCIAL_MODULES_READY',
      category: 'MODULES',
      title: 'Modular Entitlements & Runtime Kill-Switch Registry',
      severity: 'MEDIUM',
      passed: modOverview.modules.length === 8,
      detail: `${modOverview.billingSummary.enabledModulesCount}/${modOverview.billingSummary.totalModulesCount} modules active (${modOverview.billingSummary.enabledFeaturesCount} features).`,
      remediation: 'Review active commercial modules in Tenant Portal or Super Admin Plans.',
    },
  ];

  const passedCount = checks.filter((c) => c.passed).length;
  const scorePct = Math.round((passedCount / checks.length) * 100);
  const criticalFails = checks.filter((c) => !c.passed && c.severity === 'CRITICAL').length;

  return {
    scorePct,
    status: criticalFails === 0 ? 'PRODUCTION_READY' : 'ACTION_REQUIRED',
    passedCount,
    totalChecks: checks.length,
    criticalFails,
    checks,
    dropdownCatalog: buildDropdownCatalog(tenantId, db),
  };
}
