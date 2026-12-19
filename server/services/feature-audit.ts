// Feature Audit — central classification for the audit middleware.
//
// Every mutating API call in the system passes through one middleware in
// server.ts. This module decides, purely from method + path + body:
//   - whether the call is audit-worthy (relevant logic places only),
//   - which feature area it belongs to,
//   - a clean action name and severity,
//   - a safe one-line summary (never passwords, PINs, tokens or secrets).
//
// Handlers that already write their own specific audit entry are detected
// by the middleware and are not double-logged.

export type AuditSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface FeatureAuditClassification {
  feature: string;
  action: string;
  severity: AuditSeverity;
}

// High-frequency machine traffic that would flood the audit trail without
// telling the owner anything useful.
const EXCLUDED_PATH_PATTERNS: RegExp[] = [
  /\/health(\/|$)/,
  /\/status(\/|$)/,
  /\/heartbeat(\/|$)/,
  /\/telemetry(\/|$)/,
  /\/realtime(\/|$)/,
  /\/print-station\/(claim|jobs\/[^/]+\/(ack|claim))/,
  /\/events\/(surface|stream)(\/|$)/,
  /\/security-push\/notifications\/stream/,
  /\/print-jobs\/(claim|ack)/,
  /\/sla-ops\/(ping|heartbeat)/,
  /\/session\/context$/,
  /\/webhooks?\//,
  /\/aggregator\/webhook/,
  /\/payments\/ipn/,
];

const FEATURE_RULES: Array<{ pattern: RegExp; feature: string }> = [
  { pattern: /^\/(orders|pos|till|checkout|held|tables\/[^/]+\/(order|bill))/, feature: 'POS Orders' },
  { pattern: /^\/(kds|kitchen)/, feature: 'Kitchen / KDS' },
  { pattern: /^\/(catalog|menu|price-books|pricebooks|combos|modifiers|happy-hour)/, feature: 'Menu & Pricing' },
  { pattern: /^\/(warehouse|inventory|stock|ingredients|recipes|sub-recipes|central-kitchen)/, feature: 'Warehouse & Inventory' },
  { pattern: /^\/(buyer|suppliers|procurement|purchase|mandi|rfq)/, feature: 'Buyer Centre' },
  { pattern: /^\/(contacts|customers|khata|corporate)/, feature: 'Contacts & Khata' },
  { pattern: /^\/(hr|staff|workforce|payroll|roster|leaves|attendance|team)/, feature: 'HR & Payroll' },
  { pattern: /^\/(finance|bank|cashflow|cash-flow|treasury|journals|accounting|payouts|expenses)/, feature: 'Finance & Treasury' },
  { pattern: /^\/(feature-modules|modules|platform|super-admin)/, feature: 'Modules & Platform' },
  { pattern: /^\/(business-profile|settings|enterprise-profile|system)/, feature: 'Business Settings' },
  { pattern: /^\/(franchise|branches|branch)/, feature: 'Franchise & Branches' },
  { pattern: /^\/(delivery|riders|dispatch)/, feature: 'Delivery' },
  { pattern: /^\/(reservations|events|catering|banquet|waitlist)/, feature: 'Events & Reservations' },
  { pattern: /^\/(loyalty|gift-cards|coupons|brand|crm|feedback)/, feature: 'Brand, Loyalty & Guest' },
  { pattern: /^\/(integrations|aggregators|foodpanda|sendqon|whatsapp|automations)/, feature: 'Integrations & Automations' },
  { pattern: /^\/(import|export|data-import)/, feature: 'Import & Export' },
  { pattern: /^\/(auth|tenant\/pin|security|devices|sessions)/, feature: 'Login & Security' },
  { pattern: /^\/(hardware|print|printers|print-station)/, feature: 'Hardware & Printing' },
  { pattern: /^\/(tax|fiscal|zatca|fbr|pra)/, feature: 'Tax & Fiscal' },
  { pattern: /^\/(safety|haccp|licenses|certificates|compliance)/, feature: 'Safety & Compliance' },
  { pattern: /^\/(reports|analytics|ai-bi|dashboard)/, feature: 'Reports' },
  { pattern: /^\/(onboarding|tenant)/, feature: 'Tenant & Onboarding' },
];

const CRITICAL_PATTERNS: RegExp[] = [
  /delete-tenant|tenant.*(delete|purge|reset)|purge|factory-reset|wipe/,
  /role.*(change|assign)|assign.*role/,
  /suspend|archive-tenant/,
];

const WARNING_PATTERNS: RegExp[] = [
  /void|refund|reverse|cancel-order/,
  /discount|override|waive|comp\b/,
  /price|rate-change|happy-hour/,
  /payroll|salary|payout|disburse|journal|ledger.*adjust/,
  /module.*(toggle|switch|enable|disable)|feature-modules.*(toggle|update)/,
  /settings|business-profile|tax|fiscal/,
  /pin|password|credential|api-key|secret/,
  /stock.*(adjust|write-?off|wastage)|write-?off|adjustment/,
  /delete|remove|archive/,
  /import\/commit|bulk/,
  /drawer|z-report|shift.*close|day-close/,
];

const SENSITIVE_KEY = /pass|pin|token|secret|otp|credential|api[-_]?key|authorization|card|cvv|iban|account[-_]?number/i;

const SUMMARY_FIELDS = [
  'name', 'title', 'itemName', 'supplierName', 'customerName', 'staffName',
  'amountPaisa', 'amount', 'totalPaisa', 'total', 'pricePaisa', 'price',
  'qty', 'quantity', 'status', 'type', 'method', 'paymentMethod',
  'orderId', 'tableId', 'tableName', 'branchName', 'reason', 'note',
];

export function isAuditWorthyMethod(method: string): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}

/** Path as seen inside /api/v1 (leading slash, no query string). */
export function classifyFeatureAudit(method: string, path: string): FeatureAuditClassification | null {
  if (!isAuditWorthyMethod(method)) return null;
  const cleanPath = path.split('?')[0];
  if (EXCLUDED_PATH_PATTERNS.some((p) => p.test(cleanPath))) return null;

  const feature = FEATURE_RULES.find((r) => r.pattern.test(cleanPath))?.feature || 'System';
  const slug = cleanPath
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && !/^[0-9a-f-]{8,}$/i.test(seg) && !/^\d+$/.test(seg))
    .slice(0, 3)
    .join('_')
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_');
  const action = `${method.toUpperCase()}_${slug || 'ACTION'}`;

  let severity: AuditSeverity = 'INFO';
  if (CRITICAL_PATTERNS.some((p) => p.test(cleanPath))) severity = 'CRITICAL';
  else if (method.toUpperCase() === 'DELETE' || WARNING_PATTERNS.some((p) => p.test(cleanPath))) severity = 'WARNING';

  return { feature, action, severity };
}

/** Safe one-line summary of a request body; sensitive values never appear. */
export function summarizeAuditBody(body: unknown): string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '';
  const record = body as Record<string, unknown>;
  const parts: string[] = [];
  for (const field of SUMMARY_FIELDS) {
    const value = record[field];
    if (value === undefined || value === null || value === '') continue;
    if (SENSITIVE_KEY.test(field)) continue;
    if (typeof value === 'object') continue;
    const text = String(value).slice(0, 60);
    parts.push(`${field}=${text}`);
    if (parts.length >= 5) break;
  }
  // Note presence (never value) of sensitive fields so the trail shows
  // e.g. that a PIN was set, without recording it.
  const sensitivePresent = Object.keys(record).filter(
    (k) => SENSITIVE_KEY.test(k) && record[k] !== undefined && record[k] !== ''
  );
  if (sensitivePresent.length > 0) parts.push(`(${sensitivePresent.join(', ')} set)`);
  return parts.join(' · ');
}

export function buildFeatureAuditDetail(
  classification: FeatureAuditClassification,
  method: string,
  path: string,
  statusCode: number,
  body: unknown
): string {
  const summary = summarizeAuditBody(body);
  const base = `${classification.feature} — ${method.toUpperCase()} ${path.split('?')[0]} (${statusCode})`;
  return summary ? `${base} · ${summary}` : base;
}
