import nodemailer from 'nodemailer';
import dns from 'node:dns';
import { buildZillBillEmailTemplates } from './zillbill-email-templates.ts';
import crypto from 'node:crypto';

export interface PlatformSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
  replyTo?: string;
  enabled: boolean;
  lastVerifiedAt?: string;
}

export interface HtmlEmailTemplate {
  id: string;
  key: string;
  name: string;
  subject: string;
  category: 'ONBOARDING' | 'BILLING' | 'PRICING' | 'SECURITY' | 'MARKETING';
  htmlBody: string;
  variables: string[];
  updatedAt: string;
}

export interface PlatformSendqonConfig {
  apiBaseUrl: string;
  apiKey: string;
  whatsappAccountId: string;
  enabled: boolean;
  lastTestedAt?: string;
}

export interface TenantBroadcastRecord {
  id: string;
  type: 'PRICE_CHANGE' | 'FEATURE_UPDATE' | 'SYSTEM_ADVISORY' | 'MAINTENANCE';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  body: string;
  targetPlans: string[]; // ['ALL'] or specific plan IDs
  channels: { dashboard: boolean; email: boolean; whatsapp: boolean };
  createdBy: string;
  createdAt: string;
}

export interface EditablePlanRecord {
  id: string;
  name: string;
  tagline: string;
  badge?: string;
  monthlyPaisa: number;
  annualDiscountPct: number;
  maxBranches: number;
  features: string[];
  moduleCodes?: string[];
  featureIds?: string[];
  highlighted?: boolean;
  active: boolean;
  updatedAt: string;
}

export type CrmStage = 'NEW' | 'CONTACTED' | 'DEMO_SCHEDULED' | 'PROPOSAL_SENT' | 'WON' | 'LOST';

export interface SaasCrmLead {
  id: string;
  restaurantName: string;
  contactName: string;
  phone: string;
  email: string;
  city: string;
  source: 'FACEBOOK_LEAD_AD' | 'WEBSITE' | 'WHATSAPP' | 'REFERRAL' | 'OUTBOUND';
  stage: CrmStage;
  estimatedMrrPaisa: number;
  branchesCount: number;
  notes?: string;
  externalCampaignId?: string;
  provisionedSlug?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalCrmConnector {
  id: 'FACEBOOK_META' | 'HUBSPOT' | 'ZOHO_CRM' | 'GOHIGHLEVEL' | 'ZAPIER';
  name: string;
  enabled: boolean;
  webhookUrl: string;
  apiKeyMasked?: string;
  apiKeyRaw?: string;
  pixelId?: string;
  verifyToken?: string;
  lastSyncedAt?: string;
  syncedLeadsCount: number;
}

export interface EmailSendLog {
  id: string;
  to: string;
  subject: string;
  templateKey?: string;
  status: 'SENT_SMTP' | 'DRY_RUN_LOGGED' | 'FAILED';
  error?: string;
  sentAt: string;
}

export interface SuperAdminSuiteState {
  smtp: PlatformSmtpConfig;
  emailTemplates: HtmlEmailTemplate[];
  emailLogs: EmailSendLog[];
  sendqon: PlatformSendqonConfig;
  broadcasts: TenantBroadcastRecord[];
  plans: EditablePlanRecord[];
  crmLeads: SaasCrmLead[];
  crmConnectors: ExternalCrmConnector[];
}

export function renderHtmlTemplate(template: string, variables: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = variables[key];
    return val !== undefined ? String(val) : `{{${key}}}`;
  });
}

export function buildDefaultSuperAdminState(): SuperAdminSuiteState {
  const now = new Date().toISOString();
  return {
    smtp: {
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      username: process.env.SMTP_USER || '',
      password: process.env.SMTP_PASS || '',
      fromName: 'Zill Bill Restaurant OS',
      fromEmail: process.env.SMTP_FROM || 'noreply@zillbill.com',
      replyTo: 'support@zillbill.com',
      enabled: Boolean(process.env.SMTP_HOST && (process.env.SMTP_USER || process.env.SMTP_RELAY_NO_AUTH === 'true')),
    },
    emailTemplates: buildZillBillEmailTemplates(now),
    emailLogs: [],
    sendqon: {
      apiBaseUrl: 'https://sendqon.rektrs.com/api/v1',
      apiKey: process.env.SENDQON_API_KEY || '',
      whatsappAccountId: process.env.SENDQON_WHATSAPP_ACCOUNT_ID || '',
      enabled: Boolean(process.env.SENDQON_API_KEY),
    },
    broadcasts: [
      {
        id: 'bc-welcome',
        type: 'FEATURE_UPDATE',
        severity: 'INFO',
        title: 'Warehouse ERP, Odoo Tax Engine & Smart Delivery Now Live',
        body: 'All tenants now have access to Multi-Warehouse ERP, Odoo Buy/Sell Tax Engine, Smart Auto-Rider Dispatch, and Custom Domains.',
        targetPlans: ['ALL'],
        channels: { dashboard: true, email: false, whatsapp: false },
        createdBy: 'Zill Bill Platform',
        createdAt: now,
      },
    ],
    plans: [
      {
        id: 'starter',
        active: true,
        name: 'Starter POS',
        tagline: 'For cafes, takeaways & single-counter kitchens',
        monthlyPaisa: 600000, // Rs 6,000 canonical
        annualDiscountPct: 15,
        maxBranches: 1,
        features: [
          'POS Till, Waiter App & KDS',
          'PRA / FBR Dual-Tax (16% Cash / 8% Digital)',
          'Recipe BOM & Ingredient Deduction',
          'Daily Close-Z & Double-Entry Accounting',
        ],
        updatedAt: now,
      },
      {
        id: 'growth',
        active: true,
        name: 'Growth OS',
        tagline: 'Full restaurant ERP with delivery, warehouse & WhatsApp',
        badge: 'Most Popular',
        highlighted: true,
        monthlyPaisa: 1200000, // Rs 12,000 canonical
        annualDiscountPct: 20,
        maxBranches: 5,
        features: [
          'Everything in Starter POS',
          'Multi-Warehouse ERP, Auto-PO & Blind Counts',
          'Smart Auto-Rider Dispatch & Sendqon WhatsApp',
          'Foodpanda / Yango Sync + Corporate B2B Invoicing',
          'Custom Domain & Live DNS Auto-TLS',
        ],
        updatedAt: now,
      },
      {
        id: 'enterprise',
        active: true,
        name: 'Enterprise Chain',
        tagline: 'Multi-branch chains, central commissary & franchise royalties',
        badge: 'Unlimited Scale',
        monthlyPaisa: 2400000, // Rs 24,000 canonical
        annualDiscountPct: 20,
        maxBranches: 50,
        features: [
          'Everything in Growth OS',
          'Central Kitchen Production & Inter-Branch Transfers',
          'Consolidated Multi-Branch P&L & Franchise Royalty',
          'Dedicated SLA Monitoring & Priority WhatsApp Alerts',
        ],
        updatedAt: now,
      },
    ],
    crmLeads: [
      {
        id: 'lead-101',
        restaurantName: 'Butt Karahi Express',
        contactName: 'Salman Butt',
        phone: '0300-4411223',
        email: 'salman@buttkarahi.pk',
        city: 'Lahore',
        source: 'FACEBOOK_LEAD_AD',
        stage: 'DEMO_SCHEDULED',
        estimatedMrrPaisa: 1950000,
        branchesCount: 3,
        notes: 'Interested in Warehouse ERP + Auto-Rider Dispatch',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'lead-102',
        restaurantName: 'Cafe Zouk Multan',
        contactName: 'Hina Tariq',
        phone: '0321-7788990',
        email: 'hina@cafezouk.pk',
        city: 'Multan',
        source: 'WEBSITE',
        stage: 'PROPOSAL_SENT',
        estimatedMrrPaisa: 4500000,
        branchesCount: 4,
        notes: 'Needs Corporate B2B & Odoo Buy/Sell Tax Engine',
        createdAt: now,
        updatedAt: now,
      },
    ],
    crmConnectors: [
      {
        id: 'FACEBOOK_META',
        name: 'Facebook Lead Ads & Meta CAPI',
        enabled: true,
        webhookUrl: '/api/v1/super-admin/crm/webhooks/facebook',
        pixelId: '',
        verifyToken: `zb_fb_${crypto.randomBytes(6).toString('hex')}`,
        syncedLeadsCount: 1,
      },
      {
        id: 'HUBSPOT',
        name: 'HubSpot CRM',
        enabled: false,
        webhookUrl: '',
        syncedLeadsCount: 0,
      },
      {
        id: 'ZOHO_CRM',
        name: 'Zoho CRM',
        enabled: false,
        webhookUrl: '',
        syncedLeadsCount: 0,
      },
      {
        id: 'GOHIGHLEVEL',
        name: 'GoHighLevel',
        enabled: false,
        webhookUrl: '',
        syncedLeadsCount: 0,
      },
      {
        id: 'ZAPIER',
        name: 'Zapier / Make Webhook',
        enabled: false,
        webhookUrl: '',
        syncedLeadsCount: 0,
      },
    ],
  };
}

/**
 * Google shows app passwords in 4 groups of 4 characters separated by
 * spaces; pasting that display form must not send the spaces as part of
 * the credential (that produced Gmail 534-5.7.9 invalid-login failures).
 */
/**
 * Owner-ordered Google Workspace SMTP relay route (2026-12-16): when the
 * deployment env pins the relay (SMTP_RELAY_NO_AUTH=true), stored legacy
 * smtp.gmail.com app-password settings (534-5.7.9 blocked) are migrated to
 * smtp-relay.gmail.com:587 STARTTLS on hydrate, so SMTP save/test works
 * without re-typing credentials. Sender identity is preserved.
 */
export function applyEnvSmtpRelayOverride(state: SuperAdminSuiteState): boolean {
  if (process.env.SMTP_RELAY_NO_AUTH !== 'true') return false;
  const host = (process.env.SMTP_HOST || 'smtp-relay.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const fromEmail = (process.env.SMTP_FROM || state.smtp.fromEmail || '').trim();
  const before = JSON.stringify([state.smtp.host, state.smtp.port, state.smtp.secure, state.smtp.enabled, state.smtp.fromEmail]);
  state.smtp.host = host;
  state.smtp.port = port;
  state.smtp.secure = process.env.SMTP_SECURE === 'true';
  state.smtp.enabled = true;
  if (fromEmail) state.smtp.fromEmail = fromEmail;
  if (!state.smtp.username && fromEmail) state.smtp.username = fromEmail;
  return before !== JSON.stringify([state.smtp.host, state.smtp.port, state.smtp.secure, state.smtp.enabled, state.smtp.fromEmail]);
}

export function normalizeSmtpPassword(host: string, raw: string): string {
  const trimmed = String(raw || '').trim();
  const googleHost = /(^|\.)(smtp\.gmail\.com|smtp-relay\.gmail\.com)$/i.test(String(host || '').trim());
  if (googleHost && trimmed.replace(/\s+/g, '').length === 16) {
    return trimmed.replace(/\s+/g, '');
  }
  return trimmed;
}

export async function sendEmailViaSmtp(
  smtp: PlatformSmtpConfig,
  payload: { to: string; subject: string; html: string }
): Promise<{ status: 'SENT_SMTP' | 'DRY_RUN_LOGGED' | 'FAILED'; messageId?: string; error?: string }> {
  const relayHost = /^smtp-relay\.gmail\.com$/i.test(String(smtp.host || '').trim());
  const credential = normalizeSmtpPassword(smtp.host, smtp.password);
  // Google Workspace SMTP relay can authenticate by allowlisted server IP
  // alone; every other host still requires username + credential.
  if (!smtp.enabled || !smtp.host || (!relayHost && (!smtp.username || !credential))) {
    return {
      status: 'DRY_RUN_LOGGED',
      messageId: `dryrun-${Date.now().toString(36)}`,
    };
  }
  try {
    const googleHost = /gmail\.com$/i.test(String(smtp.host || '').trim());
    // Pin Google hosts to IPv4: nodemailer otherwise races IPv4/IPv6 and
    // the VPS IPv6 egress is not in the Workspace relay IP allowlist
    // (421 at EHLO). TLS still verifies against the real hostname.
    let connectHost = smtp.host;
    if (googleHost) {
      const ipv4 = await dns.promises.resolve4(smtp.host).catch(() => [] as string[]);
      if (ipv4[0]) connectHost = ipv4[0];
    }
    const ehloDomain = String(smtp.fromEmail || '').split('@')[1] || 'zillbill.com';
    const transporter = nodemailer.createTransport({
      host: connectHost,
      port: smtp.port,
      secure: smtp.secure,
      // EHLO must present a real domain; the container hostname made
      // Google relay terminate the session at EHLO (421-4.7.0).
      name: ehloDomain,
      ...(connectHost !== smtp.host ? { tls: { servername: smtp.host } } : {}),
      // Port 587 is STARTTLS: never fall back to a plaintext session.
      requireTLS: !smtp.secure && smtp.port === 587,
      // Workspace SMTP relay authenticates by allowlisted server IP +
      // sender domain + TLS; sending the (broken) app-password auth
      // first only produced 534-5.7.9. Other hosts still authenticate.
      ...(!relayHost && smtp.username && credential
        ? { auth: { user: smtp.username, pass: credential } }
        : {}),
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    } as Parameters<typeof nodemailer.createTransport>[0]);
    const info = await transporter.sendMail({
      from: `"${smtp.fromName}" <${smtp.fromEmail}>`,
      replyTo: smtp.replyTo || smtp.fromEmail,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
    });
    return { status: 'SENT_SMTP', messageId: info.messageId };
  } catch (err) {
    return {
      status: 'FAILED',
      error: err instanceof Error ? err.message : 'SMTP delivery failed',
    };
  }
}
