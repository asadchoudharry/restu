import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type RegulatoryAuthority =
  | 'PFA'
  | 'PRA_FBR'
  | 'CIVIL_DEFENCE_FIRE'
  | 'MUNICIPAL_TRADE'
  | 'BOILER_GAS';

export type LicenseStatus = 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED';

export interface ComplianceLicenseRecord {
  id: string;
  authority: RegulatoryAuthority;
  licenseTitle: string;
  licenseNumber: string;
  branchId: string;
  branchName: string;
  issuedDate: string; // YYYY-MM-DD
  expiryDate: string; // YYYY-MM-DD
  renewalFeePaisa: number;
  lastRenewalJournalId?: string;
  lastRenewedAt?: string;
}

export interface InspectionChecklistItem {
  id: string;
  authority: RegulatoryAuthority;
  title: string;
  critical: boolean;
  completed: boolean;
  updatedAt: string;
}

export interface TenantLicenseVaultState {
  licenses: ComplianceLicenseRecord[];
  checklist: InspectionChecklistItem[];
}

const VALID_AUTHORITIES = new Set<RegulatoryAuthority>([
  'PFA',
  'PRA_FBR',
  'CIVIL_DEFENCE_FIRE',
  'MUNICIPAL_TRADE',
  'BOILER_GAS',
]);

const tenantVaults = new DurableTenantStore<TenantLicenseVaultState>('license_compliance_vault');

function isoOffset(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

export function classifyLicenseStatus(expiryDate: string): { status: LicenseStatus; daysRemaining: number } {
  const expMs = new Date(`${expiryDate}T23:59:59Z`).getTime();
  const daysRemaining = Math.ceil((expMs - Date.now()) / 86_400_000);
  if (daysRemaining < 0) return { status: 'EXPIRED', daysRemaining };
  if (daysRemaining <= 30) return { status: 'EXPIRING_SOON', daysRemaining };
  return { status: 'ACTIVE', daysRemaining };
}

function buildSeedState(db: RektrsDatabase): TenantLicenseVaultState {
  const defaultBranchId = db.franchiseBranches?.[0]?.id || 'branch-main';
  const defaultBranchName = db.franchiseBranches?.[0]?.branchName || db.branchName || 'Main Branch';
  const nowIso = new Date().toISOString();

  const licenses: ComplianceLicenseRecord[] = [
    {
      id: 'lic-pfa-1',
      authority: 'PFA',
      licenseTitle: 'Punjab Food Authority Restaurant License',
      licenseNumber: 'PFA-LHR-2026-88412',
      branchId: defaultBranchId,
      branchName: defaultBranchName,
      issuedDate: isoOffset(-345),
      expiryDate: isoOffset(20), // Expiring soon
      renewalFeePaisa: 2_500_000, // PKR 25,000
    },
    {
      id: 'lic-fire-1',
      authority: 'CIVIL_DEFENCE_FIRE',
      licenseTitle: 'Civil Defence Fire Safety NOC',
      licenseNumber: 'CD-NOC-2026-1094',
      branchId: defaultBranchId,
      branchName: defaultBranchName,
      issuedDate: isoOffset(-200),
      expiryDate: isoOffset(165),
      renewalFeePaisa: 1_500_000,
    },
    {
      id: 'lic-trade-1',
      authority: 'MUNICIPAL_TRADE',
      licenseTitle: 'Municipal Corporation Trade License',
      licenseNumber: 'MCL-TRD-2025-4410',
      branchId: defaultBranchId,
      branchName: defaultBranchName,
      issuedDate: isoOffset(-375),
      expiryDate: isoOffset(-10), // Expired
      renewalFeePaisa: 1_200_000,
    },
  ];

  const checklist: InspectionChecklistItem[] = [
    {
      id: 'chk-1',
      authority: 'PFA',
      title: 'PFA Food License & Hygiene Grade Framed at Main Counter',
      critical: true,
      completed: true,
      updatedAt: nowIso,
    },
    {
      id: 'chk-2',
      authority: 'PFA',
      title: 'Monthly Pest Control Certificate & Bait Map Signed',
      critical: true,
      completed: true,
      updatedAt: nowIso,
    },
    {
      id: 'chk-3',
      authority: 'CIVIL_DEFENCE_FIRE',
      title: 'CO2 & ABC Fire Extinguishers Pressure-Checked & Tagged',
      critical: true,
      completed: true,
      updatedAt: nowIso,
    },
    {
      id: 'chk-4',
      authority: 'BOILER_GAS',
      title: 'Kitchen LPG / Gas Leak Solenoid Valve Tested',
      critical: true,
      completed: false,
      updatedAt: nowIso,
    },
    {
      id: 'chk-5',
      authority: 'MUNICIPAL_TRADE',
      title: 'Valid Trade License & Signage Fee Receipt On-Site',
      critical: false,
      completed: false,
      updatedAt: nowIso,
    },
  ];

  return { licenses, checklist };
}

export function getTenantLicenseVaultState(tenantId: string, db: RektrsDatabase): TenantLicenseVaultState {
  const existing = tenantVaults.get(tenantId);
  if (existing) return existing;
  const fresh = buildSeedState(db);
  tenantVaults.set(tenantId, fresh);
  return tenantVaults.get(tenantId)!;
}

export function upsertComplianceLicense(
  state: TenantLicenseVaultState,
  db: RektrsDatabase,
  payload: {
    id?: string;
    authority?: RegulatoryAuthority;
    licenseTitle?: string;
    licenseNumber?: string;
    branchId?: string;
    issuedDate?: string;
    expiryDate?: string;
    renewalFeePaisa?: number;
  }
): { ok: true; license: ComplianceLicenseRecord; created: boolean } | { ok: false; status: number; code: string; error: string } {
  const authority = payload.authority as RegulatoryAuthority;
  const licenseTitle = String(payload.licenseTitle || '').trim();
  const licenseNumber = String(payload.licenseNumber || '').trim();
  const expiryDate = String(payload.expiryDate || '').trim();

  if (!VALID_AUTHORITIES.has(authority)) {
    return { ok: false, status: 400, code: 'INVALID_AUTHORITY', error: 'Select a valid regulatory authority.' };
  }
  if (!licenseTitle || !licenseNumber) {
    return { ok: false, status: 400, code: 'MISSING_FIELDS', error: 'License title and number are required.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    return { ok: false, status: 400, code: 'INVALID_EXPIRY_DATE', error: 'Expiry date must be YYYY-MM-DD.' };
  }

  const branchId = String(payload.branchId || db.franchiseBranches?.[0]?.id || 'branch-main');
  const branchObj = db.franchiseBranches?.find((b) => b.id === branchId);
  const branchName = branchObj?.branchName || db.branchName || 'Main Branch';
  const issuedDate =
    payload.issuedDate && /^\d{4}-\d{2}-\d{2}$/.test(payload.issuedDate)
      ? payload.issuedDate
      : new Date().toISOString().slice(0, 10);
  const renewalFeePaisa = Math.max(0, Math.round(Number(payload.renewalFeePaisa) || 0));

  const existing = payload.id
    ? state.licenses.find((l) => l.id === payload.id)
    : state.licenses.find((l) => l.licenseNumber.toLowerCase() === licenseNumber.toLowerCase() && l.branchId === branchId);

  if (existing) {
    existing.authority = authority;
    existing.licenseTitle = licenseTitle;
    existing.licenseNumber = licenseNumber;
    existing.branchId = branchId;
    existing.branchName = branchName;
    existing.issuedDate = issuedDate;
    existing.expiryDate = expiryDate;
    existing.renewalFeePaisa = renewalFeePaisa;
    return { ok: true, license: existing, created: false };
  }

  const created: ComplianceLicenseRecord = {
    id: `lic-${crypto.randomUUID().slice(0, 8)}`,
    authority,
    licenseTitle,
    licenseNumber,
    branchId,
    branchName,
    issuedDate,
    expiryDate,
    renewalFeePaisa,
  };
  state.licenses.unshift(created);
  return { ok: true, license: created, created: true };
}

export function renewComplianceLicense(
  state: TenantLicenseVaultState,
  db: RektrsDatabase,
  licenseId: string,
  payload: { newExpiryDate?: string; renewalFeePaisa?: number; paymentRef?: string }
): { ok: true; license: ComplianceLicenseRecord; journalId: string } | { ok: false; status: number; code: string; error: string } {
  const lic = state.licenses.find((l) => l.id === licenseId);
  if (!lic) {
    return { ok: false, status: 404, code: 'LICENSE_NOT_FOUND', error: 'License record not found.' };
  }
  const newExpiryDate = String(payload.newExpiryDate || isoOffset(365)).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newExpiryDate)) {
    return { ok: false, status: 400, code: 'INVALID_EXPIRY_DATE', error: 'New expiry date must be YYYY-MM-DD.' };
  }
  const feePaisa = Math.round(Number(payload.renewalFeePaisa ?? lic.renewalFeePaisa));
  if (!Number.isFinite(feePaisa) || feePaisa <= 0) {
    return { ok: false, status: 400, code: 'INVALID_FEE', error: 'Renewal fee must be a positive integer in paisa.' };
  }

  const nowIso = new Date().toISOString();
  const journalId = `jrn-lic-${crypto.randomUUID().slice(0, 8)}`;
  const ref = String(payload.paymentRef || `REN-${lic.licenseNumber}`).trim();

  db.journals.unshift({
    id: journalId,
    ref,
    sourceModule: 'LICENSE_COMPLIANCE_VAULT',
    description: `${lic.authority} renewal fee for ${lic.licenseTitle} (${lic.licenseNumber}) — ${lic.branchName}`,
    createdAt: nowIso,
    lines: [
      {
        accountCode: '6100',
        accountName: 'Regulatory & Licensing Expense',
        debitPaisa: feePaisa,
        creditPaisa: 0,
      },
      {
        accountCode: '1010',
        accountName: 'Cash & Bank Treasury',
        debitPaisa: 0,
        creditPaisa: feePaisa,
      },
    ],
    balanced: true,
  });

  lic.expiryDate = newExpiryDate;
  lic.renewalFeePaisa = feePaisa;
  lic.lastRenewalJournalId = journalId;
  lic.lastRenewedAt = nowIso;

  return { ok: true, license: lic, journalId };
}

export function toggleInspectionChecklistItem(
  state: TenantLicenseVaultState,
  itemId: string,
  completed: boolean
): { ok: true; item: InspectionChecklistItem } | { ok: false; status: number; code: string; error: string } {
  const item = state.checklist.find((c) => c.id === itemId);
  if (!item) {
    return { ok: false, status: 404, code: 'CHECKLIST_ITEM_NOT_FOUND', error: 'Inspection checklist item not found.' };
  }
  item.completed = Boolean(completed);
  item.updatedAt = new Date().toISOString();
  return { ok: true, item };
}

export function buildLicenseVaultOverview(state: TenantLicenseVaultState, db: RektrsDatabase) {
  const enrichedLicenses = state.licenses.map((lic) => {
    const cls = classifyLicenseStatus(lic.expiryDate);
    return {
      ...lic,
      status: cls.status,
      daysRemaining: cls.daysRemaining,
    };
  });

  const activeCount = enrichedLicenses.filter((l) => l.status === 'ACTIVE').length;
  const expiringSoonCount = enrichedLicenses.filter((l) => l.status === 'EXPIRING_SOON').length;
  const expiredCount = enrichedLicenses.filter((l) => l.status === 'EXPIRED').length;
  const completedChecks = state.checklist.filter((c) => c.completed).length;
  const inspectionReadinessPct =
    state.checklist.length > 0 ? Math.round((completedChecks / state.checklist.length) * 100) : 100;

  const branches =
    db.franchiseBranches && db.franchiseBranches.length > 0
      ? db.franchiseBranches.map((b) => ({ id: b.id, branchCode: b.branchCode, branchName: b.branchName }))
      : [{ id: 'branch-main', branchCode: 'MAIN', branchName: db.branchName || 'Main Branch' }];

  return {
    kpis: {
      totalLicenses: enrichedLicenses.length,
      activeCount,
      expiringSoonCount,
      expiredCount,
      inspectionReadinessPct,
    },
    licenses: enrichedLicenses,
    checklist: state.checklist,
    branches,
  };
}
