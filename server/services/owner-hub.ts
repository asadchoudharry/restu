import crypto from 'crypto';
import { and, desc, eq } from 'drizzle-orm';
import { sqlDb } from '../../src/db/index.ts';
import {
  zbBranches,
  zbPaymentSlips,
  zbSupportTickets,
  zbTenantMembers,
  zbTenants,
} from '../../src/db/schema.ts';
import { withTransientSqlRetry } from '../../src/db/repository.ts';
import type {
  BranchRecord,
  PaymentSlipSummary,
  PlanId,
  ReceiptBrandingConfig,
  SupportTicketRecord,
  TenantMemberRecord,
  TrialChecklistState,
} from '../types/zillbill.ts';

export const MAX_PAYMENT_SLIP_BYTES = 2 * 1024 * 1024; // Strict 2 MB cap
export const MAX_LOGO_BYTES = 512 * 1024; // 512 KB cap

const ALLOWED_SLIP_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const ALLOWED_LOGO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface StoredPaymentSlipFull extends PaymentSlipSummary {
  data_base64: string;
  account_id: string;
  tenant_slug: string;
  idempotency_key?: string | null;
}

// In-memory mirrors for seamless preview/test operation & zero-latency reads when SQL is unavailable
const slipCache = new Map<string, StoredPaymentSlipFull>();
const slipIdempotencyCache = new Map<string, string>();
const branchCache = new Map<string, BranchRecord>();
const memberCache = new Map<string, TenantMemberRecord>();
const ticketCache = new Map<string, SupportTicketRecord>();
const brandingCache = new Map<string, ReceiptBrandingConfig>();
const checklistCache = new Map<string, TrialChecklistState>();
const provinceCache = new Map<string, string>();

export function resetOwnerHubCachesForTests(): void {
  slipCache.clear();
  slipIdempotencyCache.clear();
  branchCache.clear();
  memberCache.clear();
  ticketCache.clear();
  brandingCache.clear();
  checklistCache.clear();
  provinceCache.clear();
}

function stripDataUrlPrefix(raw: string): { declaredMime?: string; base64: string } {
  const trimmed = raw.trim();
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([\s\S]+)$/.exec(trimmed);
  if (match) {
    return {
      declaredMime: match[1].toLowerCase(),
      base64: match[2].replace(/\s+/g, ''),
    };
  }
  return { base64: trimmed.replace(/\s+/g, '') };
}

function verifyMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 4) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'application/pdf') {
    return buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  return false;
}

export function validatePaymentSlipUpload(input: {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}):
  | { ok: true; cleanBase64: string; mimeType: string; sizeBytes: number; fileName: string }
  | { ok: false; status: number; error: string; message: string } {
  const { declaredMime, base64 } = stripDataUrlPrefix(input.dataBase64 || '');
  const mimeType = (input.mimeType || declaredMime || '').trim().toLowerCase();

  if (!ALLOWED_SLIP_MIMES.has(mimeType)) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_SLIP_MIME',
      message: 'Only JPEG, PNG, WebP images or PDF payment slips are accepted.',
    };
  }

  if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_SLIP_ENCODING',
      message: 'Payment slip file encoding is invalid. Please re-select the image or PDF.',
    };
  }

  // Fast pre-check before allocating full decoded buffer
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes > MAX_PAYMENT_SLIP_BYTES + 4) {
    return {
      ok: false,
      status: 413,
      error: 'SLIP_TOO_LARGE',
      message: 'Payment slip exceeds the strict 2 MB limit. Please compress the image or export a smaller PDF.',
    };
  }

  const buf = Buffer.from(base64, 'base64');
  if (buf.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'EMPTY_SLIP_FILE',
      message: 'Uploaded payment slip is empty.',
    };
  }
  if (buf.length > MAX_PAYMENT_SLIP_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'SLIP_TOO_LARGE',
      message: 'Payment slip exceeds the strict 2 MB limit. Please compress the image or export a smaller PDF.',
    };
  }

  if (!verifyMagicBytes(buf, mimeType)) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_SLIP_SIGNATURE',
      message: 'File content does not match the declared JPEG, PNG, WebP, or PDF format.',
    };
  }

  const safeName = (input.fileName || `payment-slip.${mimeType === 'application/pdf' ? 'pdf' : 'png'}`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);

  return {
    ok: true,
    cleanBase64: buf.toString('base64'),
    mimeType,
    sizeBytes: buf.length,
    fileName: safeName,
  };
}

export function validateReceiptLogoDataUrl(dataUrl?: string):
  | { ok: true; value?: string }
  | { ok: false; status: number; error: string; message: string } {
  if (!dataUrl || !dataUrl.trim()) return { ok: true, value: '' };
  const { declaredMime, base64 } = stripDataUrlPrefix(dataUrl);
  const mime = (declaredMime || '').toLowerCase();
  if (!ALLOWED_LOGO_MIMES.has(mime)) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_LOGO_MIME',
      message: 'Logo must be a PNG, JPEG, or WebP image.',
    };
  }
  const buf = Buffer.from(base64, 'base64');
  if (buf.length === 0 || buf.length > MAX_LOGO_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'LOGO_TOO_LARGE',
      message: 'Receipt logo must be 512 KB or smaller.',
    };
  }
  if (!verifyMagicBytes(buf, mime)) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_LOGO_SIGNATURE',
      message: 'Logo image bytes are invalid or corrupted.',
    };
  }
  return { ok: true, value: `data:${mime};base64,${buf.toString('base64')}` };
}

function toSlipSummary(full: StoredPaymentSlipFull): PaymentSlipSummary {
  const { data_base64: _omit, idempotency_key: _idem, ...summary } = full;
  return summary;
}

export async function savePaymentSlipToStore(input: {
  invoiceId: string;
  accountId: string;
  tenantSlug: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
  submittedAmountPaisa: number;
  paymentMethod: 'IBFT' | 'RAAST' | 'BANK_DEPOSIT';
  bankReference: string;
  idempotencyKey?: string;
}): Promise<{ slip: PaymentSlipSummary; idempotentReplay: boolean }> {
  if (input.idempotencyKey) {
    const cachedId = slipIdempotencyCache.get(input.idempotencyKey);
    if (cachedId && slipCache.has(cachedId)) {
      return { slip: toSlipSummary(slipCache.get(cachedId)!), idempotentReplay: true };
    }
    try {
      const existing = await withTransientSqlRetry(() =>
        sqlDb
          .select()
          .from(zbPaymentSlips)
          .where(eq(zbPaymentSlips.idempotencyKey, input.idempotencyKey!))
          .limit(1)
      );
      if (existing[0]) {
        const row = mapSqlSlipRow(existing[0]);
        slipCache.set(row.id, row);
        slipIdempotencyCache.set(input.idempotencyKey, row.id);
        return { slip: toSlipSummary(row), idempotentReplay: true };
      }
    } catch {
      // Fall through to create
    }
  }

  const nowIso = new Date().toISOString();
  const id = `slip_${crypto.randomBytes(6).toString('hex')}`;
  const full: StoredPaymentSlipFull = {
    id,
    invoice_id: input.invoiceId,
    account_id: input.accountId,
    tenant_slug: input.tenantSlug,
    file_name: input.fileName,
    mime_type: input.mimeType,
    size_bytes: input.sizeBytes,
    data_base64: input.dataBase64,
    submitted_amount_paisa: Math.round(input.submittedAmountPaisa),
    payment_method: input.paymentMethod,
    bank_reference: input.bankReference.trim().slice(0, 120),
    status: 'SUBMITTED',
    reviewer_note: '',
    reviewed_by: '',
    reviewed_at: null,
    idempotency_key: input.idempotencyKey || null,
    created_at: nowIso,
  };

  slipCache.set(id, full);
  if (input.idempotencyKey) {
    slipIdempotencyCache.set(input.idempotencyKey, id);
  }

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .insert(zbPaymentSlips)
        .values({
          id: full.id,
          invoiceId: full.invoice_id,
          accountId: full.account_id,
          tenantSlug: full.tenant_slug,
          fileName: full.file_name,
          mimeType: full.mime_type,
          sizeBytes: full.size_bytes,
          dataBase64: full.data_base64,
          submittedAmountPaisa: full.submitted_amount_paisa,
          paymentMethod: full.payment_method,
          bankReference: full.bank_reference,
          status: full.status,
          reviewerNote: full.reviewer_note,
          reviewedBy: full.reviewed_by,
          idempotencyKey: full.idempotency_key || null,
          createdAt: new Date(nowIso),
        })
        .onConflictDoNothing()
    );
  } catch (err) {
    console.warn('[owner-hub] zb_payment_slips SQL persist fallback (kept in memory):', err instanceof Error ? err.message : String(err));
  }

  return { slip: toSlipSummary(full), idempotentReplay: false };
}

function mapSqlSlipRow(r: typeof zbPaymentSlips.$inferSelect): StoredPaymentSlipFull {
  return {
    id: r.id,
    invoice_id: r.invoiceId,
    account_id: r.accountId,
    tenant_slug: r.tenantSlug,
    file_name: r.fileName,
    mime_type: r.mimeType,
    size_bytes: r.sizeBytes,
    data_base64: r.dataBase64,
    submitted_amount_paisa: Number(r.submittedAmountPaisa),
    payment_method: (r.paymentMethod as 'IBFT' | 'RAAST' | 'BANK_DEPOSIT') || 'IBFT',
    bank_reference: r.bankReference || '',
    status: (r.status as 'SUBMITTED' | 'APPROVED' | 'REJECTED') || 'SUBMITTED',
    reviewer_note: r.reviewerNote || '',
    reviewed_by: r.reviewedBy || '',
    reviewed_at: r.reviewedAt ? r.reviewedAt.toISOString() : null,
    idempotency_key: r.idempotencyKey,
    created_at: r.createdAt.toISOString(),
  };
}

export async function listPaymentSlipsForAccount(accountId: string): Promise<PaymentSlipSummary[]> {
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(zbPaymentSlips)
        .where(eq(zbPaymentSlips.accountId, accountId))
        .orderBy(desc(zbPaymentSlips.createdAt))
    );
    for (const r of rows) {
      slipCache.set(r.id, mapSqlSlipRow(r));
    }
  } catch {
    // Use memory mirror
  }
  return Array.from(slipCache.values())
    .filter((s) => s.account_id === accountId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .map(toSlipSummary);
}

export async function getLatestPaymentSlipForInvoice(
  invoiceId: string
): Promise<StoredPaymentSlipFull | null> {
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(zbPaymentSlips)
        .where(eq(zbPaymentSlips.invoiceId, invoiceId))
        .orderBy(desc(zbPaymentSlips.createdAt))
        .limit(1)
    );
    if (rows[0]) {
      const mapped = mapSqlSlipRow(rows[0]);
      slipCache.set(mapped.id, mapped);
      return mapped;
    }
  } catch {
    // Fall back to memory
  }
  const matches = Array.from(slipCache.values())
    .filter((s) => s.invoice_id === invoiceId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return matches[0] || null;
}

/* ── Plan Tier Branch Caps & Multi-Branch CRUD ── */

export function getBranchCapForPlan(planId: PlanId, enterpriseOverride?: number): number {
  if (typeof enterpriseOverride === 'number' && enterpriseOverride > 0) {
    return enterpriseOverride;
  }
  if (planId === 'pro') return 3;
  return 1;
}

function mapSqlBranchRow(r: typeof zbBranches.$inferSelect): BranchRecord {
  return {
    id: r.id,
    account_id: r.accountId,
    tenant_slug: r.tenantSlug,
    name: r.name,
    code: r.code,
    city: r.city,
    address: r.address,
    phone: r.phone,
    tables_count: r.tablesCount,
    status: (r.status as 'ACTIVE' | 'INACTIVE') || 'ACTIVE',
    is_primary: r.isPrimary,
    created_at: r.createdAt.toISOString(),
    updated_at: r.updatedAt.toISOString(),
  };
}

export async function listBranchesForTenant(params: {
  accountId: string;
  tenantSlug: string;
  primaryBranchName: string;
  primaryTablesCount: number;
}): Promise<BranchRecord[]> {
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(zbBranches)
        .where(eq(zbBranches.tenantSlug, params.tenantSlug))
        .orderBy(desc(zbBranches.isPrimary), zbBranches.createdAt)
    );
    for (const r of rows) {
      branchCache.set(r.id, mapSqlBranchRow(r));
    }
  } catch {
    // Use memory cache
  }

  let list = Array.from(branchCache.values()).filter((b) => b.tenant_slug === params.tenantSlug);
  if (list.length === 0) {
    const nowIso = new Date().toISOString();
    const primary: BranchRecord = {
      id: `br_primary_${params.tenantSlug}`,
      account_id: params.accountId,
      tenant_slug: params.tenantSlug,
      name: params.primaryBranchName || 'Main Branch',
      code: 'MAIN',
      city: 'Lahore',
      address: '',
      phone: '',
      tables_count: params.primaryTablesCount || 12,
      status: 'ACTIVE',
      is_primary: true,
      created_at: nowIso,
      updated_at: nowIso,
    };
    branchCache.set(primary.id, primary);
    try {
      await withTransientSqlRetry(() =>
        sqlDb
          .insert(zbBranches)
          .values({
            id: primary.id,
            accountId: primary.account_id,
            tenantSlug: primary.tenant_slug,
            name: primary.name,
            code: primary.code,
            city: primary.city,
            address: primary.address,
            phone: primary.phone,
            tablesCount: primary.tables_count,
            status: primary.status,
            isPrimary: true,
            createdAt: new Date(nowIso),
            updatedAt: new Date(nowIso),
          })
          .onConflictDoNothing()
      );
    } catch {
      // Kept in memory
    }
    list = [primary];
  }

  return list.sort((a, b) => (a.is_primary === b.is_primary ? a.created_at.localeCompare(b.created_at) : a.is_primary ? -1 : 1));
}

export async function createBranchForTenant(input: {
  accountId: string;
  tenantSlug: string;
  name: string;
  code?: string;
  city?: string;
  address?: string;
  phone?: string;
  tablesCount?: number;
}): Promise<BranchRecord> {
  const nowIso = new Date().toISOString();
  const id = `br_${crypto.randomBytes(5).toString('hex')}`;
  const cleanCode = (input.code || input.name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6) || 'BR')
    .toUpperCase()
    .slice(0, 12);
  const record: BranchRecord = {
    id,
    account_id: input.accountId,
    tenant_slug: input.tenantSlug,
    name: input.name.trim().slice(0, 80),
    code: cleanCode,
    city: (input.city || 'Lahore').trim().slice(0, 60),
    address: (input.address || '').trim().slice(0, 200),
    phone: (input.phone || '').trim().slice(0, 32),
    tables_count: Math.max(0, Math.min(500, Math.round(Number(input.tablesCount) || 12))),
    status: 'ACTIVE',
    is_primary: false,
    created_at: nowIso,
    updated_at: nowIso,
  };
  branchCache.set(record.id, record);

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .insert(zbBranches)
        .values({
          id: record.id,
          accountId: record.account_id,
          tenantSlug: record.tenant_slug,
          name: record.name,
          code: record.code,
          city: record.city,
          address: record.address,
          phone: record.phone,
          tablesCount: record.tables_count,
          status: record.status,
          isPrimary: false,
          createdAt: new Date(nowIso),
          updatedAt: new Date(nowIso),
        })
        .onConflictDoNothing()
    );
  } catch {
    // Kept in memory
  }
  return record;
}

export async function updateBranchForTenant(
  tenantSlug: string,
  branchId: string,
  patch: Partial<{
    name: string;
    code: string;
    city: string;
    address: string;
    phone: string;
    tables_count: number;
    status: 'ACTIVE' | 'INACTIVE';
  }>
): Promise<BranchRecord | null> {
  let existing = branchCache.get(branchId);
  if (!existing) {
    try {
      const rows = await withTransientSqlRetry(() =>
        sqlDb
          .select()
          .from(zbBranches)
          .where(and(eq(zbBranches.id, branchId), eq(zbBranches.tenantSlug, tenantSlug)))
          .limit(1)
      );
      if (rows[0]) {
        existing = mapSqlBranchRow(rows[0]);
        branchCache.set(existing.id, existing);
      }
    } catch {
      // ignore
    }
  }
  if (!existing || existing.tenant_slug !== tenantSlug) return null;

  const nowIso = new Date().toISOString();
  const updated: BranchRecord = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim().slice(0, 80) : existing.name,
    code: patch.code !== undefined ? patch.code.trim().toUpperCase().slice(0, 12) : existing.code,
    city: patch.city !== undefined ? patch.city.trim().slice(0, 60) : existing.city,
    address: patch.address !== undefined ? patch.address.trim().slice(0, 200) : existing.address,
    phone: patch.phone !== undefined ? patch.phone.trim().slice(0, 32) : existing.phone,
    tables_count:
      patch.tables_count !== undefined
        ? Math.max(0, Math.min(500, Math.round(Number(patch.tables_count) || 0)))
        : existing.tables_count,
    status: patch.status === 'INACTIVE' && !existing.is_primary ? 'INACTIVE' : patch.status === 'ACTIVE' ? 'ACTIVE' : existing.status,
    updated_at: nowIso,
  };
  branchCache.set(updated.id, updated);

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .update(zbBranches)
        .set({
          name: updated.name,
          code: updated.code,
          city: updated.city,
          address: updated.address,
          phone: updated.phone,
          tablesCount: updated.tables_count,
          status: updated.status,
          updatedAt: new Date(nowIso),
        })
        .where(and(eq(zbBranches.id, branchId), eq(zbBranches.tenantSlug, tenantSlug)))
    );
  } catch {
    // Kept in memory
  }
  return updated;
}

/* ── Tenant Portal Members (SUB_OWNER & Read-Only ACCOUNTANT) ── */

function mapSqlMemberRow(r: typeof zbTenantMembers.$inferSelect): TenantMemberRecord {
  return {
    id: r.id,
    account_id: r.accountId,
    tenant_slug: r.tenantSlug,
    email: r.email,
    name: r.name,
    role: (r.role as 'SUB_OWNER' | 'ACCOUNTANT') || 'ACCOUNTANT',
    status: (r.status as 'ACTIVE' | 'REVOKED') || 'ACTIVE',
    invited_by: r.invitedBy,
    created_at: r.createdAt.toISOString(),
    revoked_at: r.revokedAt ? r.revokedAt.toISOString() : null,
  };
}

export async function listTenantMembers(tenantSlug: string): Promise<TenantMemberRecord[]> {
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(zbTenantMembers)
        .where(eq(zbTenantMembers.tenantSlug, tenantSlug))
        .orderBy(desc(zbTenantMembers.createdAt))
    );
    for (const r of rows) {
      memberCache.set(r.id, mapSqlMemberRow(r));
    }
  } catch {
    // Use memory cache
  }
  return Array.from(memberCache.values())
    .filter((m) => m.tenant_slug === tenantSlug)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export async function findActiveTenantMemberByEmail(email: string): Promise<TenantMemberRecord | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(zbTenantMembers)
        .where(and(eq(zbTenantMembers.email, clean), eq(zbTenantMembers.status, 'ACTIVE')))
        .limit(1)
    );
    if (rows[0]) {
      const mapped = mapSqlMemberRow(rows[0]);
      memberCache.set(mapped.id, mapped);
      return mapped;
    }
  } catch {
    // Fall back to memory
  }
  return (
    Array.from(memberCache.values()).find(
      (m) => m.email.toLowerCase() === clean && m.status === 'ACTIVE'
    ) || null
  );
}

export async function inviteTenantMember(input: {
  accountId: string;
  tenantSlug: string;
  email: string;
  name: string;
  role: 'SUB_OWNER' | 'ACCOUNTANT';
  invitedBy: string;
}): Promise<TenantMemberRecord> {
  const cleanEmail = input.email.trim().toLowerCase();
  const existing = Array.from(memberCache.values()).find(
    (m) => m.tenant_slug === input.tenantSlug && m.email.toLowerCase() === cleanEmail
  );
  const nowIso = new Date().toISOString();
  const id = existing?.id || `mem_${crypto.randomBytes(5).toString('hex')}`;
  const record: TenantMemberRecord = {
    id,
    account_id: input.accountId,
    tenant_slug: input.tenantSlug,
    email: cleanEmail,
    name: input.name.trim().slice(0, 80) || cleanEmail.split('@')[0],
    role: input.role,
    status: 'ACTIVE',
    invited_by: input.invitedBy,
    created_at: existing?.created_at || nowIso,
    revoked_at: null,
  };
  memberCache.set(record.id, record);

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .insert(zbTenantMembers)
        .values({
          id: record.id,
          accountId: record.account_id,
          tenantSlug: record.tenant_slug,
          email: record.email,
          name: record.name,
          role: record.role,
          status: 'ACTIVE',
          invitedBy: record.invited_by,
          createdAt: new Date(record.created_at),
          revokedAt: null,
        })
        .onConflictDoUpdate({
          target: [zbTenantMembers.tenantSlug, zbTenantMembers.email],
          set: {
            name: record.name,
            role: record.role,
            status: 'ACTIVE',
            revokedAt: null,
          },
        })
    );
  } catch {
    // Kept in memory
  }
  return record;
}

export async function revokeTenantMember(
  tenantSlug: string,
  memberId: string
): Promise<TenantMemberRecord | null> {
  const existing = memberCache.get(memberId);
  const nowIso = new Date().toISOString();
  if (existing && existing.tenant_slug === tenantSlug) {
    existing.status = 'REVOKED';
    existing.revoked_at = nowIso;
    memberCache.set(existing.id, existing);
  }
  try {
    const updated = await withTransientSqlRetry(() =>
      sqlDb
        .update(zbTenantMembers)
        .set({ status: 'REVOKED', revokedAt: new Date(nowIso) })
        .where(and(eq(zbTenantMembers.id, memberId), eq(zbTenantMembers.tenantSlug, tenantSlug)))
        .returning()
    );
    if (updated[0]) {
      const mapped = mapSqlMemberRow(updated[0]);
      memberCache.set(mapped.id, mapped);
      return mapped;
    }
  } catch {
    // Use memory result
  }
  return existing && existing.tenant_slug === tenantSlug ? existing : null;
}

/* ── Support Tickets ── */

function mapSqlTicketRow(r: typeof zbSupportTickets.$inferSelect): SupportTicketRecord {
  return {
    id: r.id,
    account_id: r.accountId,
    tenant_slug: r.tenantSlug,
    subject: r.subject,
    category: r.category,
    priority: (r.priority as 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT') || 'NORMAL',
    message: r.message,
    status: (r.status as 'OPEN' | 'IN_PROGRESS' | 'RESOLVED') || 'OPEN',
    whatsapp_escalated: r.whatsappEscalated,
    created_at: r.createdAt.toISOString(),
    updated_at: r.updatedAt.toISOString(),
  };
}

export async function listSupportTicketsForTenant(tenantSlug: string): Promise<SupportTicketRecord[]> {
  try {
    const rows = await withTransientSqlRetry(() =>
      sqlDb
        .select()
        .from(zbSupportTickets)
        .where(eq(zbSupportTickets.tenantSlug, tenantSlug))
        .orderBy(desc(zbSupportTickets.createdAt))
    );
    for (const r of rows) {
      ticketCache.set(r.id, mapSqlTicketRow(r));
    }
  } catch {
    // Use memory cache
  }
  return Array.from(ticketCache.values())
    .filter((t) => t.tenant_slug === tenantSlug)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export async function createSupportTicketForTenant(input: {
  accountId: string;
  tenantSlug: string;
  subject: string;
  category?: string;
  priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  message: string;
  whatsappEscalated?: boolean;
}): Promise<SupportTicketRecord> {
  const nowIso = new Date().toISOString();
  const record: SupportTicketRecord = {
    id: `tkt_${crypto.randomBytes(5).toString('hex')}`,
    account_id: input.accountId,
    tenant_slug: input.tenantSlug,
    subject: input.subject.trim().slice(0, 140),
    category: (input.category || 'POS_OPS').trim().slice(0, 40),
    priority: input.priority || 'NORMAL',
    message: input.message.trim().slice(0, 2000),
    status: 'OPEN',
    whatsapp_escalated: Boolean(input.whatsappEscalated),
    created_at: nowIso,
    updated_at: nowIso,
  };
  ticketCache.set(record.id, record);

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .insert(zbSupportTickets)
        .values({
          id: record.id,
          accountId: record.account_id,
          tenantSlug: record.tenant_slug,
          subject: record.subject,
          category: record.category,
          priority: record.priority,
          message: record.message,
          status: record.status,
          whatsappEscalated: record.whatsapp_escalated,
          createdAt: new Date(nowIso),
          updatedAt: new Date(nowIso),
        })
        .onConflictDoNothing()
    );
  } catch {
    // Kept in memory
  }
  return record;
}

/* ── Receipt Branding, Province & Trial Checklist ── */

export async function getTenantBrandingAndChecklist(tenantSlug: string): Promise<{
  branding: ReceiptBrandingConfig;
  checklist: TrialChecklistState;
  province: string;
}> {
  if (!brandingCache.has(tenantSlug)) {
    try {
      const rows = await withTransientSqlRetry(() =>
        sqlDb
          .select({
            receiptBrandingJson: zbTenants.receiptBrandingJson,
            checklistJson: zbTenants.checklistJson,
            province: zbTenants.province,
          })
          .from(zbTenants)
          .where(eq(zbTenants.slug, tenantSlug))
          .limit(1)
      );
      if (rows[0]) {
        brandingCache.set(tenantSlug, (rows[0].receiptBrandingJson as ReceiptBrandingConfig) || {});
        checklistCache.set(tenantSlug, (rows[0].checklistJson as TrialChecklistState) || {});
        provinceCache.set(tenantSlug, rows[0].province || 'Punjab');
      }
    } catch {
      // Use memory defaults
    }
  }
  return {
    branding: brandingCache.get(tenantSlug) || {},
    checklist: checklistCache.get(tenantSlug) || {},
    province: provinceCache.get(tenantSlug) || 'Punjab',
  };
}

export async function saveTenantBranding(
  tenantSlug: string,
  branding: ReceiptBrandingConfig,
  province?: string
): Promise<{ branding: ReceiptBrandingConfig; province: string }> {
  const existing = await getTenantBrandingAndChecklist(tenantSlug);
  const nextBranding: ReceiptBrandingConfig = {
    ...existing.branding,
    ...branding,
    updated_at: new Date().toISOString(),
  };
  const nextProvince = (province || nextBranding.province || existing.province || 'Punjab').trim().slice(0, 40);
  nextBranding.province = nextProvince;

  brandingCache.set(tenantSlug, nextBranding);
  provinceCache.set(tenantSlug, nextProvince);

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .update(zbTenants)
        .set({
          receiptBrandingJson: nextBranding,
          province: nextProvince,
        })
        .where(eq(zbTenants.slug, tenantSlug))
    );
  } catch {
    // Kept in memory
  }

  return { branding: nextBranding, province: nextProvince };
}

export async function saveTenantChecklist(
  tenantSlug: string,
  patch: Partial<TrialChecklistState>
): Promise<TrialChecklistState> {
  const existing = await getTenantBrandingAndChecklist(tenantSlug);
  const next: TrialChecklistState = {
    ...existing.checklist,
    ...patch,
    updated_at: new Date().toISOString(),
  };
  checklistCache.set(tenantSlug, next);

  try {
    await withTransientSqlRetry(() =>
      sqlDb
        .update(zbTenants)
        .set({ checklistJson: next })
        .where(eq(zbTenants.slug, tenantSlug))
    );
  } catch {
    // Kept in memory
  }

  return next;
}

/* ── Pro-Rated Upgrade Integer Paisa Calculator ── */

export function computeProRatedUpgradePaisa(params: {
  currentMonthlyPaisa: number;
  targetMonthlyPaisa: number;
  currentPeriodEndIso: string;
  subscriptionStatus: string;
  nowMs?: number;
}): {
  monthlyDeltaPaisa: number;
  remainingDays: number;
  proratedDuePaisa: number;
  effectiveMonthlyPaisa: number;
} {
  const monthlyDeltaPaisa = Math.max(0, Math.round(params.targetMonthlyPaisa - params.currentMonthlyPaisa));
  const nowMs = params.nowMs ?? Date.now();
  const endMs = new Date(params.currentPeriodEndIso).getTime();
  const rawDays = Number.isFinite(endMs) ? Math.ceil((endMs - nowMs) / (24 * 60 * 60 * 1000)) : 30;
  const remainingDays = Math.max(1, Math.min(30, rawDays));

  // Trial accounts pay full first-month difference on their initial invoice; active accounts pay exact integer pro-rata
  const proratedDuePaisa =
    params.subscriptionStatus === 'trial'
      ? monthlyDeltaPaisa
      : Math.round((monthlyDeltaPaisa * remainingDays) / 30);

  return {
    monthlyDeltaPaisa,
    remainingDays,
    proratedDuePaisa,
    effectiveMonthlyPaisa: Math.round(params.targetMonthlyPaisa),
  };
}

/* ── Safe RFC-4180 CSV Formatter (Formula Injection Hardened) ── */

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}
