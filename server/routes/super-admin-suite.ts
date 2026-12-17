import express, { type Request, type Response } from 'express';
import {
  applyEnvSmtpRelayOverride,
  buildDefaultSuperAdminState,
  normalizeSmtpPassword,
  renderHtmlTemplate,
  sendEmailViaSmtp,
  type CrmStage,
  type EditablePlanRecord,
  type ExternalCrmConnector,
  type HtmlEmailTemplate,
  type SaasCrmLead,
  type SuperAdminSuiteState,
  type TenantBroadcastRecord,
} from '../services/super-admin-suite.ts';
import { ensureZillBillEmailTemplates } from '../services/zillbill-email-templates.ts';
import {
  getFeatureModuleCatalog,
  provisionPlanSelectionToTenants,
  validatePlanSelection,
  type PricingPlanTier,
} from '../services/feature-modules-engine.ts';

function planTierFor(planId: string): PricingPlanTier {
  const id = planId.toLowerCase();
  if (id.includes('enterprise')) return 'ENTERPRISE';
  if (id.includes('growth')) return 'GROWTH';
  if (id.includes('pro')) return 'PRO';
  return 'STARTER';
}
function selectionFeatureNames(moduleCodes: string[], featureIds: string[]): string[] {
  const catalog = getFeatureModuleCatalog();
  const names: string[] = [];
  for (const mod of catalog) {
    if (moduleCodes.includes(mod.moduleCode)) names.push(mod.name);
    for (const f of mod.features) if (featureIds.includes(f.featureId)) names.push(f.name);
  }
  return [...new Set(names)];
}

let platformState: SuperAdminSuiteState = buildDefaultSuperAdminState();

// Durable persistence: plans/CRM/comms/SLA edits must survive restarts and
// deploys. State can hold SMTP/CRM secrets, so it is stored AES-256-GCM
// encrypted (BYOC vault) in the platform control-state table.
let suiteHydrated: Promise<void> | null = null;
function ensureSuiteHydrated(): Promise<void> {
  if (!suiteHydrated) {
    suiteHydrated = (async () => {
      try {
        const { loadKeyedControlState } = await import('../services/zillbill-control-plane.ts');
        const { decryptByocSecret } = await import('../../src/lib/crypto-vault.ts');
        const stored = await loadKeyedControlState<{ encryptedState?: unknown }>('super-admin-suite');
        if (stored?.encryptedState) {
          const parsed = JSON.parse(
            decryptByocSecret(stored.encryptedState as Parameters<typeof decryptByocSecret>[0])
          ) as SuperAdminSuiteState;
          if (parsed && Array.isArray(parsed.plans)) {
            platformState = { ...buildDefaultSuperAdminState(), ...parsed };
          }
          // Canonical pricing ruling 2026-12-16: Starter 6,000 / Growth 12,000 / Pro 24,000.
          const canonical: Record<string, number> = { starter: 600000, growth: 1200000, pro: 2400000, enterprise: 2400000 };
          let pricingChanged = false;
          for (const plan of platformState.plans) {
            const target = canonical[plan.id];
            if (target && plan.monthlyPaisa !== target) { plan.monthlyPaisa = target; pricingChanged = true; }
          }
          // Phase A trust fix: remove invented CRM leads seeded before.
          const leadsBefore = platformState.crmLeads?.length || 0;
          platformState.crmLeads = (platformState.crmLeads || []).filter(
            (l) => l.id !== 'lead-101' && l.id !== 'lead-102'
          );
          const leadsPurged = platformState.crmLeads.length !== leadsBefore;
          if (leadsPurged || ensureZillBillEmailTemplates(platformState) || pricingChanged || applyEnvSmtpRelayOverride(platformState)) persistSuiteState();
        }
      } catch (err) {
        console.warn('[super-admin-suite] hydrate failed, using defaults:', err instanceof Error ? err.message : String(err));
      }
    })();
  }
  return suiteHydrated;
}

function persistSuiteState(): void {
  void (async () => {
    try {
      const { saveKeyedControlState } = await import('../services/zillbill-control-plane.ts');
      const { encryptByocSecret } = await import('../../src/lib/crypto-vault.ts');
      await saveKeyedControlState('super-admin-suite', {
        encryptedState: encryptByocSecret(JSON.stringify(platformState)),
      });
    } catch (err) {
      console.warn('[super-admin-suite] persist failed:', err instanceof Error ? err.message : String(err));
    }
  })();
}

export function getSuperAdminSuiteState(): SuperAdminSuiteState {
  return platformState;
}

export function createSuperAdminSuiteRouter(deps?: {
  onBroadcastCreated?: (bc: TenantBroadcastRecord) => void;
}) {
  const router = express.Router();

  router.use((_req: Request, res: Response, next: express.NextFunction) => {
    void ensureSuiteHydrated().then(() => {
      if (_req.method !== 'GET' && _req.method !== 'HEAD') {
        res.on('finish', () => {
          if (res.statusCode < 400) persistSuiteState();
        });
      }
      next();
    });
  });

  // PUBLIC: Live Frontend Pricing Plans (consumed by /pricing so Super Admin edits go live immediately!)
  router.get(['/plans/public', '/pricing/public'], (_req: Request, res: Response) => {
    res.json({
      plans: platformState.plans.filter((plan) => plan.active !== false),
      updatedAt: new Date().toISOString(),
    });
  });

  // PUBLIC: Active Tenant Broadcasts & Price Change Notifications
  router.get('/broadcasts/public', (_req: Request, res: Response) => {
    res.json({
      broadcasts: platformState.broadcasts.slice(0, 25),
    });
  });

  // PUBLIC: Facebook Lead Ads Webhook Verification (GET) & Lead Ingestion (POST)
  router.get('/crm/webhooks/facebook', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const fb = platformState.crmConnectors.find((c) => c.id === 'FACEBOOK_META');
    if (mode === 'subscribe' && fb?.verifyToken && token === fb.verifyToken) {
      res.status(200).send(String(challenge || ''));
      return;
    }
    res.status(403).json({ error: 'FB_VERIFY_FAILED' });
  });

  router.post('/crm/webhooks/facebook', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      restaurantName?: string;
      contactName?: string;
      phone?: string;
      email?: string;
      city?: string;
      campaignId?: string;
    };
    const now = new Date().toISOString();
    const lead: SaasCrmLead = {
      id: `lead-fb-${Date.now().toString(36)}`,
      restaurantName: body.restaurantName?.trim() || 'Facebook Ad Lead',
      contactName: body.contactName?.trim() || 'Prospect',
      phone: body.phone?.trim() || '',
      email: body.email?.trim() || '',
      city: body.city?.trim() || 'Lahore',
      source: 'FACEBOOK_LEAD_AD',
      stage: 'NEW',
      estimatedMrrPaisa: 1950000,
      branchesCount: 1,
      externalCampaignId: body.campaignId,
      createdAt: now,
      updatedAt: now,
    };
    platformState.crmLeads.unshift(lead);
    const fb = platformState.crmConnectors.find((c) => c.id === 'FACEBOOK_META');
    if (fb) {
      fb.syncedLeadsCount += 1;
      fb.lastSyncedAt = now;
    }
    res.status(201).json({ ok: true, lead });
  });

  // All remaining Super Admin routes require a verified platform-admin session.
  router.use((req: Request, res: Response, next) => {
    const role = (req as Request & { sessionUser?: { role?: string } }).sessionUser?.role;
    if (role !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'MASTER_ADMIN_REQUIRED', message: 'Master admin sign-in is required for this page.' });
      return;
    }
    next();
  });

  // --- SMTP SETTINGS ---
  router.get('/smtp', (_req: Request, res: Response) => {
    const s = platformState.smtp;
    res.json({
      smtp: {
        ...s,
        password: s.password ? '••••••••••••' : '',
        hasPassword: Boolean(s.password),
      },
      emailLogs: platformState.emailLogs.slice(0, 30),
    });
  });

  router.put('/smtp', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<typeof platformState.smtp>;
    if (body.host !== undefined) platformState.smtp.host = body.host.trim();
    if (body.port !== undefined) platformState.smtp.port = Math.max(1, Math.min(65535, Number(body.port) || 587));
    if (typeof body.secure === 'boolean') platformState.smtp.secure = body.secure;
    if (body.username !== undefined) platformState.smtp.username = body.username.trim();
    if (body.password && body.password !== '••••••••••••') {
      platformState.smtp.password = normalizeSmtpPassword(platformState.smtp.host, body.password);
    }
    if (body.fromName !== undefined) platformState.smtp.fromName = body.fromName.trim();
    if (body.fromEmail !== undefined) platformState.smtp.fromEmail = body.fromEmail.trim();
    if (body.replyTo !== undefined) platformState.smtp.replyTo = body.replyTo.trim();
    if (typeof body.enabled === 'boolean') platformState.smtp.enabled = body.enabled;
    res.json({
      ok: true,
      smtp: {
        ...platformState.smtp,
        password: platformState.smtp.password ? '••••••••••••' : '',
        hasPassword: Boolean(platformState.smtp.password),
      },
    });
  });

  router.post('/smtp/test', async (req: Request, res: Response) => {
    const { to } = (req.body || {}) as { to?: string };
    const recipient = to?.trim() || platformState.smtp.fromEmail;
    const result = await sendEmailViaSmtp(platformState.smtp, {
      to: recipient,
      subject: 'Zill Bill SMTP Test Verification',
      html: `<div style="font-family:Arial,sans-serif;padding:20px;"><h2>Zill Bill SMTP Connected ✓</h2><p>Your Super Admin SMTP configuration is verified and ready to send live transactional HTML emails.</p></div>`,
    });
    const log = {
      id: `eml-${Date.now().toString(36)}`,
      to: recipient,
      subject: 'Zill Bill SMTP Test Verification',
      templateKey: 'smtp_test',
      status: result.status,
      error: result.error,
      sentAt: new Date().toISOString(),
    };
    platformState.emailLogs.unshift(log);
    if (result.status === 'SENT_SMTP') {
      platformState.smtp.lastVerifiedAt = log.sentAt;
    }
    res.json({ result, log });
  });

  // --- HTML EMAIL TEMPLATES STUDIO ---
  router.get('/email-templates', (_req: Request, res: Response) => {
    res.json({ templates: platformState.emailTemplates });
  });

  router.post('/email-templates', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<HtmlEmailTemplate>;
    if (!body.name?.trim() || !body.subject?.trim() || !body.htmlBody?.trim()) {
      res.status(400).json({ error: 'INVALID_TEMPLATE', message: 'Name, subject, and HTML body are required.' });
      return;
    }
    const tpl: HtmlEmailTemplate = {
      id: `tpl-${Date.now().toString(36)}`,
      key: (body.key?.trim() || body.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')),
      name: body.name.trim(),
      subject: body.subject.trim(),
      category: body.category || 'MARKETING',
      htmlBody: body.htmlBody,
      variables: Array.isArray(body.variables) ? body.variables : [],
      updatedAt: new Date().toISOString(),
    };
    platformState.emailTemplates.unshift(tpl);
    res.status(201).json({ template: tpl, templates: platformState.emailTemplates });
  });

  router.put('/email-templates/:id', (req: Request, res: Response) => {
    const tpl = platformState.emailTemplates.find((t) => t.id === req.params.id);
    if (!tpl) {
      res.status(404).json({ error: 'TEMPLATE_NOT_FOUND' });
      return;
    }
    const body = (req.body || {}) as Partial<HtmlEmailTemplate>;
    if (body.name?.trim()) tpl.name = body.name.trim();
    if (body.subject?.trim()) tpl.subject = body.subject.trim();
    if (body.htmlBody?.trim()) tpl.htmlBody = body.htmlBody;
    if (body.category) tpl.category = body.category;
    if (Array.isArray(body.variables)) tpl.variables = body.variables;
    tpl.updatedAt = new Date().toISOString();
    res.json({ template: tpl, templates: platformState.emailTemplates });
  });

  router.post('/email-templates/:id/send', async (req: Request, res: Response) => {
    const tpl = platformState.emailTemplates.find((t) => t.id === req.params.id);
    if (!tpl) {
      res.status(404).json({ error: 'TEMPLATE_NOT_FOUND' });
      return;
    }
    const { to, variables = {} } = (req.body || {}) as {
      to?: string;
      variables?: Record<string, string>;
    };
    if (!to?.trim()) {
      res.status(400).json({ error: 'RECIPIENT_REQUIRED', message: 'Recipient email address is required.' });
      return;
    }
    const renderedSubject = renderHtmlTemplate(tpl.subject, variables);
    const renderedHtml = renderHtmlTemplate(tpl.htmlBody, variables);
    const result = await sendEmailViaSmtp(platformState.smtp, {
      to: to.trim(),
      subject: renderedSubject,
      html: renderedHtml,
    });
    const log = {
      id: `eml-${Date.now().toString(36)}`,
      to: to.trim(),
      subject: renderedSubject,
      templateKey: tpl.key,
      status: result.status,
      error: result.error,
      sentAt: new Date().toISOString(),
    };
    platformState.emailLogs.unshift(log);
    res.json({ result, log, renderedSubject, renderedHtml });
  });

  // --- PLATFORM SENDQON ---
  router.get('/sendqon', (_req: Request, res: Response) => {
    const sq = platformState.sendqon;
    res.json({
      sendqon: {
        ...sq,
        apiKey: sq.apiKey ? `${sq.apiKey.slice(0, 6)}••••••` : '',
        hasApiKey: Boolean(sq.apiKey),
      },
    });
  });

  router.put('/sendqon', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<typeof platformState.sendqon>;
    if (body.apiBaseUrl?.trim()) platformState.sendqon.apiBaseUrl = body.apiBaseUrl.trim();
    if (body.apiKey && !body.apiKey.includes('••••')) platformState.sendqon.apiKey = body.apiKey.trim();
    if (body.whatsappAccountId !== undefined) platformState.sendqon.whatsappAccountId = body.whatsappAccountId.trim();
    if (typeof body.enabled === 'boolean') platformState.sendqon.enabled = body.enabled;
    platformState.sendqon.lastTestedAt = new Date().toISOString();
    res.json({
      ok: true,
      sendqon: {
        ...platformState.sendqon,
        apiKey: platformState.sendqon.apiKey ? `${platformState.sendqon.apiKey.slice(0, 6)}••••••` : '',
        hasApiKey: Boolean(platformState.sendqon.apiKey),
      },
    });
  });

  // --- LIVE FRONTEND PRICING EDITOR + AUTO PRICE CHANGE NOTIFICATION ---
  router.get('/module-catalog', (_req: Request, res: Response) => {
    res.json({ ok: true, modules: getFeatureModuleCatalog() });
  });

  router.get('/plans', (_req: Request, res: Response) => {
    res.json({ plans: platformState.plans });
  });

  router.post('/plans', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<{ id: string; name: string; tagline: string; badge: string; monthlyPkr: number; annualDiscountPct: number; maxBranches: number; features: string[]; moduleCodes: string[]; featureIds: string[]; highlighted: boolean; active: boolean }>;
    const name = body.name?.trim();
    if (!name) { res.status(400).json({ error: 'PLAN_NAME_REQUIRED', message: 'Plan name is required.' }); return; }
    const baseId = (body.id?.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).replace(/^-+|-+$/g, '');
    if (!baseId) { res.status(400).json({ error: 'PLAN_ID_INVALID', message: 'Plan ID is invalid.' }); return; }
    if (platformState.plans.some((plan) => plan.id === baseId)) { res.status(409).json({ error: 'PLAN_EXISTS', message: `Plan ID ${baseId} already exists.` }); return; }
    const selection = validatePlanSelection(body.moduleCodes, body.featureIds);
    if (!selection.ok) { res.status(400).json({ error: 'INVALID_MODULE_SELECTION', message: `Unknown module/feature: ${selection.bad.join(', ')}` }); return; }
    const plan: EditablePlanRecord = {
      id: baseId, name, tagline: body.tagline?.trim() || '', badge: body.badge?.trim() || undefined,
      monthlyPaisa: Math.max(0, Math.round((Number(body.monthlyPkr) || 0) * 100)),
      annualDiscountPct: Math.max(0, Math.min(50, Math.round(Number(body.annualDiscountPct) || 0))),
      maxBranches: Math.max(1, Math.round(Number(body.maxBranches) || 1)),
      features: selection.moduleCodes.length || selection.featureIds.length ? selectionFeatureNames(selection.moduleCodes, selection.featureIds) : (Array.isArray(body.features) ? body.features.map((x) => String(x).trim()).filter(Boolean) : []),
      moduleCodes: selection.moduleCodes, featureIds: selection.featureIds,
      highlighted: Boolean(body.highlighted), active: body.active !== false, updatedAt: new Date().toISOString(),
    };
    platformState.plans.push(plan);
    const provisionedTenants = provisionPlanSelectionToTenants(planTierFor(plan.id), selection.moduleCodes, selection.featureIds);
    res.status(201).json({ plan, plans: platformState.plans, provisionedTenants });
  });

  router.put('/plans/:id', (req: Request, res: Response) => {
    const plan = platformState.plans.find((p) => p.id === req.params.id);
    if (!plan) {
      res.status(404).json({ error: 'PLAN_NOT_FOUND' });
      return;
    }
    const body = (req.body || {}) as Partial<{
      name: string;
      tagline: string;
      badge: string;
      monthlyPkr: number;
      annualDiscountPct: number;
      maxBranches: number;
      features: string[];
      moduleCodes: string[];
      featureIds: string[];
      highlighted: boolean;
      active: boolean;
      notifyTenantsOnPriceChange: boolean;
      effectiveDate: string;
    }>;

    const oldMonthlyPaisa = plan.monthlyPaisa;
    if (body.name?.trim()) plan.name = body.name.trim();
    if (body.tagline !== undefined) plan.tagline = body.tagline.trim();
    if (body.badge !== undefined) plan.badge = body.badge.trim() || undefined;
    if (typeof body.monthlyPkr === 'number' && Number.isFinite(body.monthlyPkr) && body.monthlyPkr >= 0) {
      plan.monthlyPaisa = Math.round(body.monthlyPkr * 100);
    }
    if (typeof body.annualDiscountPct === 'number') {
      plan.annualDiscountPct = Math.max(0, Math.min(50, Math.round(body.annualDiscountPct)));
    }
    if (typeof body.maxBranches === 'number') {
      plan.maxBranches = Math.max(1, Math.round(body.maxBranches));
    }
    let provisionedTenants = 0;
    if (body.moduleCodes !== undefined || body.featureIds !== undefined) {
      const selection = validatePlanSelection(body.moduleCodes ?? plan.moduleCodes ?? [], body.featureIds ?? plan.featureIds ?? []);
      if (!selection.ok) { res.status(400).json({ error: 'INVALID_MODULE_SELECTION', message: `Unknown module/feature: ${selection.bad.join(', ')}` }); return; }
      plan.moduleCodes = selection.moduleCodes;
      plan.featureIds = selection.featureIds;
      plan.features = selectionFeatureNames(selection.moduleCodes, selection.featureIds);
      provisionedTenants = provisionPlanSelectionToTenants(planTierFor(plan.id), selection.moduleCodes, selection.featureIds);
    } else if (Array.isArray(body.features)) {
      plan.features = body.features.map((f) => String(f).trim()).filter(Boolean);
    }
    if (typeof body.highlighted === 'boolean') plan.highlighted = body.highlighted;
    if (typeof body.active === 'boolean') plan.active = body.active;
    plan.updatedAt = new Date().toISOString();

    let priceChangeBroadcast: TenantBroadcastRecord | null = null;
    if (body.notifyTenantsOnPriceChange && plan.monthlyPaisa !== oldMonthlyPaisa) {
      const oldPkr = Math.round(oldMonthlyPaisa / 100).toLocaleString('en-PK');
      const newPkr = Math.round(plan.monthlyPaisa / 100).toLocaleString('en-PK');
      const eff = body.effectiveDate || new Date(Date.now() + 15 * 86400_000).toISOString().slice(0, 10);
      priceChangeBroadcast = {
        id: `bc-price-${Date.now().toString(36)}`,
        type: 'PRICE_CHANGE',
        severity: 'WARNING',
        title: `Plan Pricing Update: ${plan.name} (Rs ${oldPkr} → Rs ${newPkr}/mo)`,
        body: `Effective ${eff}, the ${plan.name} subscription rate is updated from Rs ${oldPkr} to Rs ${newPkr}/month. All existing modules and new Enterprise features remain included.`,
        targetPlans: [plan.id],
        channels: { dashboard: true, email: true, whatsapp: true },
        createdBy: 'Super Admin Pricing Control',
        createdAt: new Date().toISOString(),
      };
      platformState.broadcasts.unshift(priceChangeBroadcast);
      deps?.onBroadcastCreated?.(priceChangeBroadcast);
    }

    res.json({ plan, plans: platformState.plans, priceChangeBroadcast, provisionedTenants });
  });

  // --- TENANT BROADCAST NOTIFICATIONS ---
  router.get('/broadcasts', (_req: Request, res: Response) => {
    res.json({ broadcasts: platformState.broadcasts });
  });

  router.post('/broadcasts', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<TenantBroadcastRecord>;
    if (!body.title?.trim() || !body.body?.trim()) {
      res.status(400).json({ error: 'INVALID_BROADCAST', message: 'Title and message body are required.' });
      return;
    }
    const bc: TenantBroadcastRecord = {
      id: `bc-${Date.now().toString(36)}`,
      type: body.type || 'SYSTEM_ADVISORY',
      severity: body.severity || 'INFO',
      title: body.title.trim(),
      body: body.body.trim(),
      targetPlans: Array.isArray(body.targetPlans) && body.targetPlans.length > 0 ? body.targetPlans : ['ALL'],
      channels: body.channels || { dashboard: true, email: false, whatsapp: false },
      createdBy: 'Super Admin',
      createdAt: new Date().toISOString(),
    };
    platformState.broadcasts.unshift(bc);
    deps?.onBroadcastCreated?.(bc);
    res.status(201).json({ broadcast: bc, broadcasts: platformState.broadcasts });
  });

  // --- SAAS CRM PIPELINE & EXTERNAL CRM CONNECTORS ---
  router.get('/crm/leads', (_req: Request, res: Response) => {
    const leads = platformState.crmLeads;
    const totalPipelineMrrPaisa = leads
      .filter((l) => l.stage !== 'LOST')
      .reduce((s, l) => s + l.estimatedMrrPaisa, 0);
    res.json({
      totalLeads: leads.length,
      wonCount: leads.filter((l) => l.stage === 'WON').length,
      totalPipelineMrrPaisa,
      leads,
      connectors: platformState.crmConnectors.map((c) => ({
        ...c,
        apiKeyRaw: undefined,
      })),
    });
  });

  router.post('/crm/leads', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<{
      restaurantName: string;
      contactName: string;
      phone: string;
      email: string;
      city: string;
      source: SaasCrmLead['source'];
      estimatedMrrPkr: number;
      branchesCount: number;
      notes: string;
    }>;
    if (!body.restaurantName?.trim() || !body.contactName?.trim()) {
      res.status(400).json({ error: 'INVALID_LEAD', message: 'Restaurant name and contact name are required.' });
      return;
    }
    const now = new Date().toISOString();
    const lead: SaasCrmLead = {
      id: `lead-${Date.now().toString(36)}`,
      restaurantName: body.restaurantName.trim(),
      contactName: body.contactName.trim(),
      phone: body.phone?.trim() || '',
      email: body.email?.trim() || '',
      city: body.city?.trim() || 'Lahore',
      source: (['FACEBOOK_LEAD_AD','WEBSITE','WHATSAPP','REFERRAL','OUTBOUND'] as const).includes(body.source as never) ? body.source! : 'WEBSITE',
      stage: 'NEW',
      estimatedMrrPaisa: Math.max(0, Math.round((Number(body.estimatedMrrPkr) || 19500) * 100)),
      branchesCount: Math.max(1, Math.round(Number(body.branchesCount) || 1)),
      notes: body.notes?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };
    platformState.crmLeads.unshift(lead);
    res.status(201).json({ lead, leads: platformState.crmLeads });
  });

  router.patch('/crm/leads/:id', (req: Request, res: Response) => {
    const lead = platformState.crmLeads.find((l) => l.id === req.params.id);
    if (!lead) {
      res.status(404).json({ error: 'LEAD_NOT_FOUND' });
      return;
    }
    const body = (req.body || {}) as Partial<{ stage: CrmStage; notes: string; provisionedSlug: string }>;
    if (body.stage && (['NEW','CONTACTED','DEMO_SCHEDULED','PROPOSAL_SENT','WON','LOST'] as const).includes(body.stage)) lead.stage = body.stage;
    if (body.notes !== undefined) lead.notes = body.notes;
    if (body.provisionedSlug) lead.provisionedSlug = body.provisionedSlug;
    lead.updatedAt = new Date().toISOString();
    res.json({ lead, leads: platformState.crmLeads });
  });

  router.delete('/crm/leads/:id', (req: Request, res: Response) => {
    const idx = platformState.crmLeads.findIndex((l) => l.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'LEAD_NOT_FOUND' });
      return;
    }
    const [removed] = platformState.crmLeads.splice(idx, 1);
    res.json({ deletedId: removed.id, leads: platformState.crmLeads });
  });

  router.put('/crm/connectors/:id', (req: Request, res: Response) => {
    const conn = platformState.crmConnectors.find((c) => c.id === req.params.id);
    if (!conn) {
      res.status(404).json({ error: 'CONNECTOR_NOT_FOUND' });
      return;
    }
    const body = (req.body || {}) as Partial<ExternalCrmConnector> & { apiKey?: string };
    if (typeof body.enabled === 'boolean') conn.enabled = body.enabled;
    if (body.webhookUrl !== undefined) conn.webhookUrl = body.webhookUrl.trim();
    if (body.pixelId !== undefined) conn.pixelId = body.pixelId.trim();
    if (body.apiKey && !body.apiKey.includes('••••')) {
      conn.apiKeyRaw = body.apiKey.trim();
      conn.apiKeyMasked = `${body.apiKey.trim().slice(0, 6)}••••••`;
    }
    conn.lastSyncedAt = new Date().toISOString();
    res.json({
      connector: { ...conn, apiKeyRaw: undefined },
      connectors: platformState.crmConnectors.map((c) => ({ ...c, apiKeyRaw: undefined })),
    });
  });

  return router;
}
