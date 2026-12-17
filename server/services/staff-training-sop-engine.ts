import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type CertificationType =
  | 'MEDICAL_FITNESS'
  | 'FOOD_HANDLER_PFA'
  | 'FIRE_SAFETY'
  | 'ALLERGEN_AWARENESS'
  | 'POS_CASH_CONTROL'
  | 'HYGIENE_HACCP'
  | 'FIRST_AID'
  | 'POLICE_CHARACTER'
  | 'PFA_FOOD_BUSINESS_LICENCE'
  | 'TRADE_LICENCE'
  | 'FIRE_NOC';

// Certificates a Pakistan restaurant must keep on file for food-handling
// staff (Punjab Food Authority medical screening + food handler card).
// Everything else is tracked as recommended/optional.
export const REQUIRED_CERTIFICATES: Array<{
  certType: CertificationType;
  label: string;
  required: boolean;
  scope: 'STAFF' | 'BUSINESS';
  note: string;
}> = [
  {
    certType: 'PFA_FOOD_BUSINESS_LICENCE',
    label: 'Punjab Food Authority Food Business Licence',
    required: true,
    scope: 'BUSINESS',
    note: 'Food business licence for the restaurant premises. Enter the fee and invoice number manually; renewal alert shows before expiry.',
  },
  {
    certType: 'TRADE_LICENCE',
    label: 'Trade Licence',
    required: false,
    scope: 'BUSINESS',
    note: 'Municipal trade licence for the premises, where applicable.',
  },
  {
    certType: 'FIRE_NOC',
    label: 'Fire Safety NOC',
    required: false,
    scope: 'BUSINESS',
    note: 'Fire safety clearance for the premises, where applicable.',
  },
  {
    certType: 'MEDICAL_FITNESS',
    label: 'Medical Fitness Certificate',
    required: true,
    scope: 'STAFF',
    note: 'Medical screening for food handlers (typhoid, hepatitis B/C, TB). Required for kitchen and serving staff.',
  },
  {
    certType: 'FOOD_HANDLER_PFA',
    label: 'PFA Food Handler Card',
    required: true,
    scope: 'STAFF',
    note: 'Food Authority food handler card for staff who handle food.',
  },
  {
    certType: 'FIRE_SAFETY',
    label: 'Fire & Kitchen Safety',
    required: false,
    scope: 'STAFF',
    note: 'Recommended for kitchen leads and shift managers.',
  },
  {
    certType: 'HYGIENE_HACCP',
    label: 'HACCP Hygiene Certified',
    required: false,
    scope: 'STAFF',
    note: 'Recommended for kitchen supervisors.',
  },
  {
    certType: 'FIRST_AID',
    label: 'First Aid',
    required: false,
    scope: 'STAFF',
    note: 'Recommended: at least one trained person per shift.',
  },
  {
    certType: 'POLICE_CHARACTER',
    label: 'Police Character Certificate',
    required: false,
    scope: 'STAFF',
    note: 'Often kept on file at hiring for cash-handling staff.',
  },
];

export type SopTemplateCode = 'OPENING_KITCHEN' | 'CLOSING_CASH_SECURITY' | 'MID_SHIFT_HYGIENE';

export interface StaffCertificationRecord {
  id: string;
  staffId: string;
  staffName: string;
  staffRole: string;
  certType: CertificationType;
  certNumber: string;
  issuedDate: string;
  expiryDate: string;
  documentName?: string;
  documentDataUrl?: string;
  documentUploadedAt?: string;
  feePaisa?: number;
  invoiceNumber?: string;
  renewalNotifyDays?: number;
  updatedAt: string;
}

export interface SopChecklistItem {
  id: string;
  label: string;
  critical: boolean;
  checked: boolean;
}

export interface SopChecklistRun {
  id: string;
  runCode: string;
  templateCode: SopTemplateCode;
  templateTitle: string;
  shiftLabel: string;
  assignedStaffId: string;
  assignedStaffName: string;
  items: SopChecklistItem[];
  completionPct: number;
  status: 'IN_PROGRESS' | 'SIGNED_OFF';
  signedOffBy?: string;
  signedOffAt?: string;
  createdAt: string;
}

export interface TenantStaffTrainingSopState {
  certifications: StaffCertificationRecord[];
  sopRuns: SopChecklistRun[];
}

const SOP_TEMPLATES: Record<
  SopTemplateCode,
  { title: string; items: Array<{ id: string; label: string; critical: boolean }> }
> = {
  OPENING_KITCHEN: {
    title: 'Opening Kitchen & Cold-Chain SOP',
    items: [
      { id: 'op-1', label: 'Verify walk-in chiller temp <= 4°C & freezer <= -18°C', critical: true },
      { id: 'op-2', label: 'Sanitize prep tables, cutting boards & knives', critical: true },
      { id: 'op-3', label: 'Check gas line valves, exhaust hood & fire extinguisher gauge', critical: true },
      { id: 'op-4', label: 'Verify FEFO date labels on prepped sauces & marinades', critical: false },
    ],
  },
  CLOSING_CASH_SECURITY: {
    title: 'Closing Cash Drawer & Security SOP',
    items: [
      { id: 'cl-1', label: 'Complete blind cash drawer count & vault deposit slip', critical: true },
      { id: 'cl-2', label: 'Shut off main gas manifold & deep fryers', critical: true },
      { id: 'cl-3', label: 'Clear KDS pending tickets & verify POS offline sync', critical: false },
      { id: 'cl-4', label: 'Lock back receiving door & arm CCTV motion alerts', critical: true },
    ],
  },
  MID_SHIFT_HYGIENE: {
    title: 'Mid-Shift PFA Hygiene & Allergen Audit',
    items: [
      { id: 'hy-1', label: 'Verify all kitchen staff wearing hairnets, gloves & clean aprons', critical: true },
      { id: 'hy-2', label: 'Test sanitizer dip concentration & hand-wash soap stock', critical: true },
      { id: 'hy-3', label: 'Check raw-vs-cooked separation in line chillers', critical: true },
      { id: 'hy-4', label: 'Inspect washroom cleanliness & log check sheet', critical: false },
    ],
  },
};

const tenantStates = new DurableTenantStore<TenantStaffTrainingSopState>('staff_training_sop');

export function getTenantStaffTrainingSopState(tenantId: string): TenantStaffTrainingSopState {
  let state = tenantStates.get(tenantId);
  if (!state) {
    state = {
      certifications: [],
      sopRuns: [],
    };
    tenantStates.set(tenantId, state);
    state = tenantStates.get(tenantId)!;
  }
  return state;
}

export function upsertStaffCertification(
  state: TenantStaffTrainingSopState,
  db: RektrsDatabase,
  input: {
    staffId?: string;
    certType?: CertificationType;
    certNumber?: string;
    issuedDate?: string;
    expiryDate?: string;
    documentName?: string;
    documentDataUrl?: string;
    feePaisa?: number;
    invoiceNumber?: string;
    renewalNotifyDays?: number;
  }
): { ok: true; certification: StaffCertificationRecord } | { ok: false; error: string } {
  const businessLicenceTypes: CertificationType[] = [
    'PFA_FOOD_BUSINESS_LICENCE',
    'TRADE_LICENCE',
    'FIRE_NOC',
  ];
  const isBusinessLicence = businessLicenceTypes.includes(input.certType as CertificationType);
  const member = isBusinessLicence
    ? { id: 'BUSINESS', name: 'Business Licence', role: 'BUSINESS' }
    : db.staff.find((s) => s.id === input.staffId);
  if (!member) {
    return { ok: false, error: 'Staff member not found.' };
  }

  const validTypes: CertificationType[] = [
    'MEDICAL_FITNESS',
    'FOOD_HANDLER_PFA',
    'FIRE_SAFETY',
    'ALLERGEN_AWARENESS',
    'POS_CASH_CONTROL',
    'HYGIENE_HACCP',
    'FIRST_AID',
    'POLICE_CHARACTER',
    'PFA_FOOD_BUSINESS_LICENCE',
    'TRADE_LICENCE',
    'FIRE_NOC',
  ];
  const certType: CertificationType = validTypes.includes(input.certType as CertificationType)
    ? (input.certType as CertificationType)
    : 'FOOD_HANDLER_PFA';

  const now = new Date();
  const issuedDate = String(input.issuedDate || now.toISOString().slice(0, 10)).slice(0, 10);
  const defaultExpiry = new Date(now.getTime() + 180 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const expiryDate = String(input.expiryDate || defaultExpiry).slice(0, 10);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(issuedDate) || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    return { ok: false, error: 'issuedDate and expiryDate must be YYYY-MM-DD.' };
  }

  // Uploaded certificate scan/photo (optional). Images and PDF only,
  // capped so the durable store and the 6mb JSON body limit stay safe.
  let documentName: string | undefined;
  let documentDataUrl: string | undefined;
  if (input.documentDataUrl) {
    const dataUrl = String(input.documentDataUrl);
    if (!/^data:(image\/(png|jpeg|webp)|application\/pdf);base64,/.test(dataUrl)) {
      return { ok: false, error: 'Certificate upload must be a PNG, JPG, WebP image or a PDF.' };
    }
    if (dataUrl.length > 4_200_000) {
      return { ok: false, error: 'Certificate file is too large. Upload a file under 3 MB.' };
    }
    documentDataUrl = dataUrl;
    documentName = String(input.documentName || 'certificate').slice(0, 160);
  }

  const feePaisa =
    input.feePaisa === undefined || input.feePaisa === null
      ? undefined
      : Math.max(0, Math.round(Number(input.feePaisa) || 0));
  const invoiceNumber = String(input.invoiceNumber || '').trim().slice(0, 80) || undefined;
  const renewalNotifyDays =
    input.renewalNotifyDays === undefined || input.renewalNotifyDays === null
      ? 30
      : Math.min(180, Math.max(0, Math.round(Number(input.renewalNotifyDays) || 0)));

  const certNumber =
    String(input.certNumber || '').trim() ||
    `CERT-${certType.slice(0, 3)}-${Math.floor(1000 + Math.random() * 9000)}`;

  const existing = state.certifications.find(
    (c) => c.staffId === member.id && c.certType === certType
  );
  if (existing) {
    existing.certNumber = certNumber;
    existing.issuedDate = issuedDate;
    existing.expiryDate = expiryDate;
    if (feePaisa !== undefined) existing.feePaisa = feePaisa;
    if (invoiceNumber !== undefined) existing.invoiceNumber = invoiceNumber;
    existing.renewalNotifyDays = renewalNotifyDays;
    if (documentDataUrl) {
      existing.documentName = documentName;
      existing.documentDataUrl = documentDataUrl;
      existing.documentUploadedAt = now.toISOString();
    }
    existing.updatedAt = now.toISOString();
    return { ok: true, certification: stripDocument(existing) };
  }

  const cert: StaffCertificationRecord = {
    id: `crt-${crypto.randomUUID().slice(0, 8)}`,
    staffId: member.id,
    staffName: member.name,
    staffRole: member.role,
    certType,
    certNumber,
    issuedDate,
    expiryDate,
    documentName,
    documentDataUrl,
    documentUploadedAt: documentDataUrl ? now.toISOString() : undefined,
    feePaisa,
    invoiceNumber,
    renewalNotifyDays,
    updatedAt: now.toISOString(),
  };
  state.certifications.unshift(cert);
  return { ok: true, certification: stripDocument(cert) };
}

// List/overview responses never carry the uploaded file itself.
export function stripDocument(cert: StaffCertificationRecord): StaffCertificationRecord {
  const { documentDataUrl: _omitted, ...rest } = cert;
  return rest as StaffCertificationRecord;
}

export function getCertificationDocument(
  state: TenantStaffTrainingSopState,
  certId: string
): { ok: true; documentName: string; documentDataUrl: string } | { ok: false; error: string } {
  const cert = state.certifications.find((c) => c.id === certId);
  if (!cert || !cert.documentDataUrl) {
    return { ok: false, error: 'No uploaded document for this certificate.' };
  }
  return {
    ok: true,
    documentName: cert.documentName || 'certificate',
    documentDataUrl: cert.documentDataUrl,
  };
}

export function startSopChecklistRun(
  state: TenantStaffTrainingSopState,
  db: RektrsDatabase,
  input: {
    templateCode?: SopTemplateCode;
    assignedStaffId?: string;
    shiftLabel?: string;
  }
): { ok: true; run: SopChecklistRun } | { ok: false; error: string } {
  const code = String(input.templateCode || 'OPENING_KITCHEN').toUpperCase() as SopTemplateCode;
  const tpl = SOP_TEMPLATES[code];
  if (!tpl) {
    return { ok: false, error: 'Invalid SOP templateCode.' };
  }

  const staff = db.staff.find((s) => s.id === input.assignedStaffId) || db.staff[0];
  if (!staff) {
    return { ok: false, error: 'No staff member found to assign SOP checklist.' };
  }

  const now = new Date();
  const runCode = `SOP-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${String(
    state.sopRuns.length + 1
  ).padStart(3, '0')}`;

  const run: SopChecklistRun = {
    id: `sop-${crypto.randomUUID().slice(0, 8)}`,
    runCode,
    templateCode: code,
    templateTitle: tpl.title,
    shiftLabel: String(input.shiftLabel || 'Evening Shift').trim(),
    assignedStaffId: staff.id,
    assignedStaffName: staff.name,
    items: tpl.items.map((it) => ({ ...it, checked: false })),
    completionPct: 0,
    status: 'IN_PROGRESS',
    createdAt: now.toISOString(),
  };

  state.sopRuns.unshift(run);
  return { ok: true, run };
}

export function toggleSopChecklistItem(
  state: TenantStaffTrainingSopState,
  runId: string,
  itemId: string,
  checked: boolean
): { ok: true; run: SopChecklistRun } | { ok: false; error: string } {
  const run = state.sopRuns.find((r) => r.id === runId);
  if (!run) return { ok: false, error: 'SOP run not found.' };
  if (run.status === 'SIGNED_OFF') {
    return { ok: false, error: 'Cannot modify items on a signed-off SOP checklist.' };
  }

  const item = run.items.find((i) => i.id === itemId);
  if (!item) return { ok: false, error: 'SOP checklist item not found.' };

  item.checked = Boolean(checked);
  const done = run.items.filter((i) => i.checked).length;
  run.completionPct = Math.round((done / Math.max(1, run.items.length)) * 100);
  return { ok: true, run };
}

export function signOffSopChecklistRun(
  state: TenantStaffTrainingSopState,
  runId: string,
  managerName?: string
):
  | { ok: true; run: SopChecklistRun }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'ALREADY_SIGNED_OFF' | 'CRITICAL_ITEMS_INCOMPLETE';
      error: string;
    } {
  const run = state.sopRuns.find((r) => r.id === runId);
  if (!run) return { ok: false, code: 'NOT_FOUND', error: 'SOP run not found.' };
  if (run.status === 'SIGNED_OFF') {
    return { ok: false, code: 'ALREADY_SIGNED_OFF', error: 'SOP run is already signed off.' };
  }

  const incompleteCritical = run.items.filter((i) => i.critical && !i.checked);
  if (incompleteCritical.length > 0) {
    return {
      ok: false,
      code: 'CRITICAL_ITEMS_INCOMPLETE',
      error: `${incompleteCritical.length} critical SOP item(s) must be checked before manager sign-off.`,
    };
  }

  run.status = 'SIGNED_OFF';
  run.signedOffBy = String(managerName || 'Branch Manager').trim();
  run.signedOffAt = new Date().toISOString();
  return { ok: true, run };
}

export function buildStaffTrainingSopOverview(
  state: TenantStaffTrainingSopState,
  db: RektrsDatabase
) {
  const todayMs = new Date(new Date().toISOString().slice(0, 10)).getTime();

  const certifications = state.certifications.map((c) => {
    const expMs = new Date(c.expiryDate).getTime();
    const daysToExpiry = Math.floor((expMs - todayMs) / (24 * 3600 * 1000));
    const status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' =
      daysToExpiry < 0 ? 'EXPIRED' : daysToExpiry <= 30 ? 'EXPIRING_SOON' : 'VALID';
    const { documentDataUrl: _omitted, ...rest } = c;
    return {
      ...rest,
      hasDocument: Boolean(c.documentDataUrl),
      daysToExpiry,
      status,
    };
  });

  const avgSopCompliancePct =
    state.sopRuns.length > 0
      ? Math.round(
          state.sopRuns.reduce((s, r) => s + r.completionPct, 0) / state.sopRuns.length
        )
      : 100;

  const requiredTypes = REQUIRED_CERTIFICATES.filter(
    (r) => r.required && r.scope === 'STAFF'
  ).map((r) => r.certType);
  const missingBusinessLicences = REQUIRED_CERTIFICATES.filter(
    (r) => r.required && r.scope === 'BUSINESS'
  )
    .filter(
      (r) => !certifications.some((c) => c.certType === r.certType && c.status !== 'EXPIRED')
    )
    .map((r) => ({ certType: r.certType, label: r.label }));
  const renewalAlerts = certifications
    .filter((c) => c.daysToExpiry <= (c.renewalNotifyDays ?? 30))
    .map((c) => ({
      id: c.id,
      staffName: c.staffName,
      certType: c.certType,
      certNumber: c.certNumber,
      expiryDate: c.expiryDate,
      daysToExpiry: c.daysToExpiry,
      status: c.status,
      feePaisa: c.feePaisa,
      invoiceNumber: c.invoiceNumber,
    }));
  const missingRequired = db.staff.flatMap((member) =>
    requiredTypes
      .filter(
        (type) =>
          !certifications.some(
            (c) => c.staffId === member.id && c.certType === type && c.status !== 'EXPIRED'
          )
      )
      .map((type) => ({ staffId: member.id, staffName: member.name, certType: type }))
  );

  return {
    requiredCertificates: REQUIRED_CERTIFICATES,
    missingRequired,
    missingBusinessLicences,
    renewalAlerts,
    kpis: {
      missingRequiredCount: missingRequired.length + missingBusinessLicences.length,
      renewalAlertCount: renewalAlerts.length,
      totalCertifications: certifications.length,
      validCertsCount: certifications.filter((c) => c.status === 'VALID').length,
      expiringSoonCount: certifications.filter((c) => c.status === 'EXPIRING_SOON').length,
      expiredCertsCount: certifications.filter((c) => c.status === 'EXPIRED').length,
      sopSignedOffCount: state.sopRuns.filter((r) => r.status === 'SIGNED_OFF').length,
      avgSopCompliancePct,
    },
    certifications,
    sopRuns: state.sopRuns,
    templates: Object.entries(SOP_TEMPLATES).map(([code, tpl]) => ({
      templateCode: code,
      title: tpl.title,
      itemCount: tpl.items.length,
    })),
    staffList: db.staff.map((s) => ({ id: s.id, name: s.name, role: s.role })),
  };
}
