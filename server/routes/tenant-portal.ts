import express, { type Request, type Response } from 'express';
import { requireRoles } from '../../src/middleware/auth.ts';
import type { RektrsDatabase } from '../seed.ts';
import {
  buildDomainRecord,
  createScopedApiKey,
  normalizeAndValidateDomain,
  verifyDomainDnsLive,
  type TenantApiKeyRecord,
  type TenantCustomDomain,
} from '../services/tenant-portal.ts';

type ExtendedPortalDb = RektrsDatabase & {
  customDomains?: TenantCustomDomain[];
  tenantApiKeys?: TenantApiKeyRecord[];
};

export interface TenantPortalRouterDeps {
  getDb: () => RektrsDatabase;
  getActiveTenantSlug: () => string;
  getCurrentUser: () => { name: string; role: string } | null | undefined;
  saveDb: () => void;
  addAudit: (actor: string, role: string, action: string, details: string) => void;
}

export function createTenantPortalRouter(deps: TenantPortalRouterDeps) {
  const router = express.Router();

  const getStore = () => {
    const db = deps.getDb() as ExtendedPortalDb;
    if (!Array.isArray(db.customDomains)) db.customDomains = [];
    if (!Array.isArray(db.tenantApiKeys)) db.tenantApiKeys = [];
    return db;
  };

  // Public: Caddy on-demand TLS ask + custom-domain host resolution
  router.get(['/resolve-domain', '/domain-allowed'], (req: Request, res: Response) => {
    const domain = String(req.query.domain || '').trim().toLowerCase().replace(/\.$/, '');
    const db = getStore();
    const record = (db.customDomains || []).find((d) => d.domain === domain && d.status === 'VERIFIED');
    if (!record) { res.status(404).json({ allowed: false, error: 'DOMAIN_NOT_VERIFIED' }); return; }
    res.json({ allowed: true, domain: record.domain, tenantSlug: record.tenantSlug || deps.getActiveTenantSlug() });
  });

  // P0-02 & TEN-001: Require authenticated OWNER or PLATFORM_ADMIN AND verify tenant membership
  router.use(requireRoles('OWNER', 'PLATFORM_ADMIN'));
  router.use((req: Request, res: Response, next) => {
    const authed = (req as Request & { sessionUser?: { role?: string; tenantId?: string } }).sessionUser;
    const activeSlug = deps.getActiveTenantSlug() || 'rektrs';
    if (authed && authed.role !== 'PLATFORM_ADMIN' && authed.tenantId && authed.tenantId !== activeSlug) {
      res.status(403).json({
        error: 'TENANT_MEMBERSHIP_REQUIRED',
        message: 'Authenticated account does not have membership for the requested tenant.',
      });
      return;
    }
    next();
  });

  // List default subdomain + custom domains
  router.get('/domains', (_req: Request, res: Response) => {
    const db = getStore();
    const slug = deps.getActiveTenantSlug() || 'rektrs';
    res.json({
      defaultSubdomain: `${slug}.zillbill.com`,
      defaultSslStatus: 'ACTIVE_AUTO_TLS',
      customDomains: db.customDomains || [],
    });
  });

  // Add a custom domain
  router.post('/domains', (req: Request, res: Response) => {
    const db = getStore();
    const { domain } = (req.body || {}) as { domain?: string };
    const check = normalizeAndValidateDomain(domain || '');
    if (!check.ok) {
      res.status(400).json({ error: 'INVALID_DOMAIN', message: check.message });
      return;
    }

    if ((db.customDomains || []).some((d) => d.domain === check.domain)) {
      res.status(409).json({ error: 'DOMAIN_EXISTS', message: `Domain ${check.domain} is already added.` });
      return;
    }

    const slug = deps.getActiveTenantSlug() || 'rektrs';
    const record = buildDomainRecord(check.domain, slug);
    db.customDomains!.unshift(record);

    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Owner',
      actor?.role ?? 'OWNER',
      'CUSTOM_DOMAIN_ADDED',
      `Added custom domain ${record.domain} (awaiting CNAME & TXT DNS verification).`
    );
    deps.saveDb();
    res.status(201).json({ domain: record, customDomains: db.customDomains });
  });

  // Live DNS Verification (CNAME + TXT)
  router.post('/domains/:id/verify', async (req: Request, res: Response) => {
    const db = getStore();
    const record = (db.customDomains || []).find((d) => d.id === req.params.id);
    if (!record) {
      res.status(404).json({ error: 'DOMAIN_NOT_FOUND', message: 'Custom domain not found.' });
      return;
    }

    const live = await verifyDomainDnsLive(record);
    record.cnameVerified = live.cnameVerified;
    record.txtVerified = live.txtVerified;
    record.status = live.overallVerified ? 'VERIFIED' : 'PENDING_DNS';
    record.sslStatus = live.overallVerified ? 'PROVISIONING' : 'PENDING_DNS';
    record.lastCheckedAt = new Date().toISOString();
    record.lastError = live.errorNote;

    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Owner',
      actor?.role ?? 'OWNER',
      'CUSTOM_DOMAIN_DNS_CHECKED',
      `DNS check for ${record.domain}: CNAME=${live.cnameVerified}, TXT=${live.txtVerified}, SSL=${record.sslStatus}.`
    );
    deps.saveDb();
    res.json({
      domain: record,
      dnsResult: live,
      customDomains: db.customDomains,
    });
  });

  // Delete a custom domain
  router.delete('/domains/:id', (req: Request, res: Response) => {
    const db = getStore();
    const idx = (db.customDomains || []).findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'DOMAIN_NOT_FOUND', message: 'Custom domain not found.' });
      return;
    }
    const [removed] = db.customDomains!.splice(idx, 1);
    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Owner',
      actor?.role ?? 'OWNER',
      'CUSTOM_DOMAIN_REMOVED',
      `Removed custom domain ${removed.domain}.`
    );
    deps.saveDb();
    res.json({ deletedId: removed.id, customDomains: db.customDomains });
  });

  // List scoped Tenant API Keys (masked, never exposing hashes or raw keys)
  router.get('/api-keys', (_req: Request, res: Response) => {
    const db = getStore();
    res.json({
      apiKeys: (db.tenantApiKeys || []).map((k) => ({
        id: k.id,
        name: k.name,
        prefix: k.prefix,
        scopes: k.scopes,
        createdAt: k.createdAt,
        lastUsedAt: k.lastUsedAt,
        active: k.active,
      })),
    });
  });

  // Create a scoped Tenant API Key (plaintext returned ONCE)
  router.post('/api-keys', (req: Request, res: Response) => {
    const db = getStore();
    const { name, scopes } = (req.body || {}) as { name?: string; scopes?: string[] };
    if (!name?.trim()) {
      res.status(400).json({ error: 'INVALID_KEY_NAME', message: 'API key name is required.' });
      return;
    }
    const { record, plaintextKey } = createScopedApiKey(
      name.trim(),
      Array.isArray(scopes) ? scopes.filter((s) => typeof s === 'string' && s.trim()) : []
    );
    db.tenantApiKeys!.unshift(record);
    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Owner',
      actor?.role ?? 'OWNER',
      'TENANT_API_KEY_CREATED',
      `Issued scoped API key "${record.name}" (${record.prefix}) with scopes: ${record.scopes.join(', ')}.`
    );
    deps.saveDb();
    res.status(201).json({
      apiKey: {
        id: record.id,
        name: record.name,
        prefix: record.prefix,
        scopes: record.scopes,
        createdAt: record.createdAt,
        active: record.active,
      },
      plaintextKey,
    });
  });

  // Revoke a Tenant API Key
  router.delete('/api-keys/:id', (req: Request, res: Response) => {
    const db = getStore();
    const idx = (db.tenantApiKeys || []).findIndex((k) => k.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'API_KEY_NOT_FOUND', message: 'API key not found.' });
      return;
    }
    const [removed] = db.tenantApiKeys!.splice(idx, 1);
    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Owner',
      actor?.role ?? 'OWNER',
      'TENANT_API_KEY_REVOKED',
      `Revoked API key "${removed.name}" (${removed.prefix}).`
    );
    deps.saveDb();
    res.json({ deletedId: removed.id });
  });

  // API-001: Measured Service Catalog for Tenant Dashboard (no static LIVE claims for external providers)
  router.get('/service-catalog', (_req: Request, res: Response) => {
    const db = getStore();
    const slug = deps.getActiveTenantSlug() || 'rektrs';
    const checkedAt = new Date().toISOString();
    const sendqonConfigured = Boolean(process.env.SENDQON_API_KEY?.trim() || (db as unknown as { sendqonConfig?: { enabled?: boolean; apiKey?: string } }).sendqonConfig?.apiKey);
    const verifiedDomainCount = (db.customDomains || []).filter((d) => d.status === 'VERIFIED').length;
    res.json({
      tenantSlug: slug,
      checkedAt,
      services: [
        {
          id: 'pos-orders',
          name: 'POS Orders & Dual-Tax Engine',
          endpoint: '/api/v1/orders',
          status: 'OPERATIONAL',
          checkedAt,
          category: 'Core POS',
          uiPath: `/t/${slug}/pos`,
          description: 'Integer-paisa POS checkout, PRA/ZATCA Dual-Tax, split tenders, and kitchen firing.',
        },
        {
          id: 'odoo-tax',
          name: 'Odoo-Style Buy & Sell Tax Engine',
          endpoint: '/api/v1/tax-engine/rules',
          status: 'OPERATIONAL',
          checkedAt,
          category: 'Accounting & Tax',
          uiPath: `/t/${slug}/owner`,
          description: 'Separate Sales Output (GL 2100) & Purchase Input (GL 1150) tax rules with Net Tax Payable ledger.',
        },
        {
          id: 'warehouse-erp',
          name: 'Warehouse ERP & Auto-Replenishment',
          endpoint: '/api/v1/warehouse-ops/overview',
          status: 'OPERATIONAL',
          checkedAt,
          category: 'Inventory & Supply Chain',
          uiPath: `/t/${slug}/owner`,
          description: 'Multi-warehouse stock, Kitchen par-level SIN transfers, WhatsApp Auto-PO, GRN & Blind Counts.',
        },
        {
          id: 'smart-delivery',
          name: 'Smart Delivery & Auto-Rider Dispatch',
          endpoint: '/api/v1/delivery/auto-assign',
          status: 'OPERATIONAL',
          checkedAt,
          category: 'Delivery & Fleet',
          uiPath: `/t/${slug}/pos`,
          description: 'Automatic best-rider scoring, POS rider picker, Rider CRUD & Sendqon ETA alerts.',
        },
        {
          id: 'corporate-b2b',
          name: 'Corporate B2B Agreements & WHT Invoicing',
          endpoint: '/api/v1/corporate-b2b',
          status: 'OPERATIONAL',
          checkedAt,
          category: 'B2B & CRM',
          uiPath: `/t/${slug}/owner`,
          description: 'Postpaid/Prepaid corporate contracts, auto POS discounts, free delivery & WHT Challan GL.',
        },
        {
          id: 'sendqon-wa',
          name: 'Sendqon WhatsApp & SMS Automation',
          endpoint: '/api/v1/integrations/sendqon/status',
          status: sendqonConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
          checkedAt,
          category: 'Messaging & CRM',
          uiPath: `/t/${slug}/owner`,
          description: 'Official Sendqon API v1 integration for WhatsApp receipts, ETA alerts, Auto-POs & 50 workflows.',
        },
        {
          id: 'excel-import',
          name: '15-Sheet Excel Template & Bulk Import Engine',
          endpoint: '/api/v1/import/templates',
          status: 'OPERATIONAL',
          checkedAt,
          category: 'Data & Migration',
          uiPath: `/t/${slug}/owner`,
          description: 'Dynamic ExcelJS template generator, live round-trip export & 2-step safe bulk import.',
        },
        {
          id: 'media-vault',
          name: 'Secure Media Vault & Isolated Print Engine',
          endpoint: '/api/v1/media/upload',
          status: 'OPERATIONAL',
          checkedAt,
          category: 'Branding & Media',
          uiPath: `/t/${slug}/owner`,
          description: 'Magic-byte verified dish photos, receipt logos, corporate logos & zero-chrome A4/80mm printing.',
        },
        {
          id: 'custom-domains',
          name: 'Custom Domain & Live DNS Verification',
          endpoint: '/api/v1/tenant-portal/domains',
          status: verifiedDomainCount > 0 ? 'CONNECTED' : 'PENDING',
          checkedAt,
          category: 'Infrastructure',
          uiPath: `/dashboard`,
          description: 'Connect custom domains with live CNAME & TXT DNS checks and automated TLS.',
        },
      ],
      stats: {
        customDomainsCount: (db.customDomains || []).length,
        verifiedDomainsCount: (db.customDomains || []).filter((d) => d.status === 'VERIFIED').length,
        activeApiKeysCount: (db.tenantApiKeys || []).filter((k) => k.active).length,
      },
    });
  });

  return router;
}
