import nodemailer from 'nodemailer';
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
      enabled: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
    },
    emailTemplates: [
      {
        id: 'tpl-welcome',
        key: 'welcome_tenant',
        name: 'Welcome & Tenant Provisioned',
        subject: 'Welcome to Zill Bill — {{restaurant_name}} is Live!',
        category: 'ONBOARDING',
        variables: ['restaurant_name', 'owner_name', 'tenant_url', 'plan_name'],
        htmlBody: `<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
  <h2 style="color:#101820;margin:0 0 12px;">Welcome to Zill Bill, {{owner_name}}!</h2>
  <p style="color:#475569;font-size:14px;line-height:1.6;">Your restaurant workspace <strong>{{restaurant_name}}</strong> on the <strong>{{plan_name}}</strong> plan is live and ready.</p>
  <p style="margin:20px 0;"><a href="{{tenant_url}}" style="display:inline-block;padding:12px 22px;background:#C8F546;color:#101820;font-weight:700;text-decoration:none;border-radius:8px;">Open Your POS &amp; Dashboard</a></p>
  <p style="color:#64748B;font-size:12px;">Need onboarding assistance? Reply directly to this email.</p>
</div>`,
        updatedAt: now,
      },
      {
        id: 'tpl-price-change',
        key: 'price_change_notice',
        name: 'Subscription Price Change Notification',
        subject: 'Important Plan Pricing Update — {{plan_name}}',
        category: 'PRICING',
        variables: ['restaurant_name', 'plan_name', 'old_price_pkr', 'new_price_pkr', 'effective_date'],
        htmlBody: `<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
  <h2 style="color:#101820;margin:0 0 10px;">Plan Pricing Update Notice</h2>
  <p style="color:#475569;font-size:14px;line-height:1.6;">Dear <strong>{{restaurant_name}}</strong> team, we are updating our <strong>{{plan_name}}</strong> monthly subscription from <strong>Rs {{old_price_pkr}}</strong> to <strong>Rs {{new_price_pkr}}</strong> effective <strong>{{effective_date}}</strong>.</p>
  <p style="color:#475569;font-size:13px;">This includes our latest Warehouse ERP, Odoo Buy/Sell Tax Engine, Smart Auto-Rider Dispatch, and Corporate B2B modules at zero extra add-on cost.</p>
</div>`,
        updatedAt: now,
      },
      {
        id: 'tpl-invoice',
        key: 'invoice_issued',
        name: 'Monthly Tax Invoice Issued',
        subject: 'Invoice {{invoice_number}} — {{restaurant_name}} (Rs {{amount_pkr}})',
        category: 'BILLING',
        variables: ['restaurant_name', 'invoice_number', 'amount_pkr', 'due_date'],
        htmlBody: `<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
  <h2 style="color:#101820;margin:0 0 10px;">Invoice {{invoice_number}}</h2>
  <p style="color:#475569;font-size:14px;">Hi <strong>{{restaurant_name}}</strong>, your monthly Zill Bill invoice for <strong>Rs {{amount_pkr}}</strong> is due on <strong>{{due_date}}</strong>.</p>
  <p style="color:#475569;font-size:13px;">Upload your IBFT/Raast transfer slip in your Tenant Dashboard under Billing &amp; PDF Invoices for instant verification.</p>
</div>`,
        updatedAt: now,
      },
      {
        id: 'tpl-otp',
        key: 'password_reset_otp',
        name: 'Password Reset OTP',
        subject: 'Your Zill Bill Security Code: {{otp_code}}',
        category: 'SECURITY',
        variables: ['owner_name', 'otp_code', 'expires_minutes'],
        htmlBody: `<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
  <h2 style="color:#101820;margin:0 0 10px;">Password Reset Verification</h2>
  <p style="color:#475569;font-size:14px;">Hi {{owner_name}}, use the one-time code below to reset your password:</p>
  <div style="font-size:28px;font-weight:800;letter-spacing:6px;padding:16px;background:#f8fafc;border:1px dashed #94a3b8;text-align:center;border-radius:8px;margin:16px 0;">{{otp_code}}</div>
  <p style="color:#64748B;font-size:12px;">Expires in {{expires_minutes}} minutes. If you did not request this, ignore this email.</p>
</div>`,
        updatedAt: now,
      },
    ],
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
        monthlyPaisa: 950000, // Rs 9,500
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
        monthlyPaisa: 1950000, // Rs 19,500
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
        monthlyPaisa: 4500000, // Rs 45,000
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

export async function sendEmailViaSmtp(
  smtp: PlatformSmtpConfig,
  payload: { to: string; subject: string; html: string }
): Promise<{ status: 'SENT_SMTP' | 'DRY_RUN_LOGGED' | 'FAILED'; messageId?: string; error?: string }> {
  if (!smtp.enabled || !smtp.host || !smtp.username || !smtp.password) {
    return {
      status: 'DRY_RUN_LOGGED',
      messageId: `dryrun-${Date.now().toString(36)}`,
    };
  }
  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: {
        user: smtp.username,
        pass: smtp.password,
      },
      connectionTimeout: 8000,
    });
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
