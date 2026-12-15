// Zill Bill email template kit — design adapted from the Operqon/Rektrs
// email kit (rektrs-mail): dark header with wordmark + tagline, eyebrow,
// heading, CTA button with printed fallback link, stay-safe note, dark
// footer with socials, company line, small print and disclaimer.
// Branding here is Zill Bill (logo + name); Rektrs is named as the parent
// company ("Zill Bill is part of Rektrs (Private) Limited").
// Email-safe: table layout, 600px, fully inline CSS.
import type { HtmlEmailTemplate } from './super-admin-suite.ts';

export const ZB_EMAIL_KIT_MARKER = 'zb-email-kit-v1';
const LOGO_URL =
  'https://restu.129.146.96.133.sslip.io/assets/brand/icons/zill_bill_app_icon_192x192.png';

const p = (text: string) =>
  `<p style="margin:0 0 14px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:23px;color:#23272e;">${text}</p>`;
const muted = (text: string) =>
  `<p style="margin:0 0 14px 0;font-family:Arial,Helvetica,sans-serif;font-size:13.5px;line-height:21px;color:#5b6470;">${text}</p>`;
const cta = (href: string, label: string) => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 6px 0;">
  <tr><td align="center" bgcolor="#C8F546" style="border-radius:8px;">
    <a href="${href}" target="_blank" style="display:inline-block;padding:13px 32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#101820;text-decoration:none;border-radius:8px;">${label}</a>
  </td></tr>
</table>
<p style="margin:8px 0 16px 0;font-family:Arial,Helvetica,sans-serif;font-size:12.5px;line-height:19px;color:#5b6470;">Button not working? Copy and paste this link into your browser:<br/><a href="${href}" target="_blank" style="color:#0f766e;text-decoration:underline;word-break:break-all;">${href}</a></p>`;
const codebox = (code: string) => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 18px 0;">
  <tr><td align="center" bgcolor="#F7F8F3" style="border:1px dashed #94a3b8;border-radius:10px;padding:18px 34px;font-family:'Courier New',Courier,monospace;font-size:32px;font-weight:bold;letter-spacing:10px;color:#101820;">${code}</td></tr>
</table>`;
const detailRows = (rows: Array<[string, string]>) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 18px 0;border:1px solid #e3e7ec;border-radius:10px;">
${rows
  .map(
    ([k, v], i) => `  <tr>
    <td style="padding:11px 16px;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#64748B;${i ? 'border-top:1px solid #eef1f4;' : ''}">${k}</td>
    <td align="right" style="padding:11px 16px;font-family:Arial,Helvetica,sans-serif;font-size:13.5px;font-weight:bold;color:#101820;${i ? 'border-top:1px solid #eef1f4;' : ''}">${v}</td>
  </tr>`
  )
  .join('\n')}
</table>`;
const featureList = (items: string[]) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px 0;">${items
    .map(
      (item) =>
        `<tr><td style="padding:4px 10px 4px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#65a30d;font-weight:bold;">&#10003;</td><td style="padding:4px 0;font-family:Arial,Helvetica,sans-serif;font-size:14.5px;line-height:21px;color:#23272e;">${item}</td></tr>`
    )
    .join('')}</table>`;

function layout(eyebrow: string, heading: string, body: string): string {
  return `<!-- ${ZB_EMAIL_KIT_MARKER} -->
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en" dir="ltr">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${heading}</title>
</head>
<body style="margin:0;padding:0;background-color:#e9edf1;-webkit-text-size-adjust:100%;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#e9edf1;">
<tr><td align="center" style="padding:24px 10px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
  <tr>
    <td style="background-color:#101820;border-radius:12px 12px 0 0;padding:26px 36px 22px 36px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="padding-right:12px;"><img src="${LOGO_URL}" width="42" height="42" alt="Zill Bill" style="display:block;border:0;outline:none;border-radius:10px;" /></td>
        <td style="font-family:Arial,Helvetica,sans-serif;font-size:26px;font-weight:bold;color:#ffffff;letter-spacing:0.2px;">Zill Bill</td>
      </tr></table>
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:11px;letter-spacing:2px;color:#C8F546;padding-top:12px;">EVERY ORDER. ONE SYSTEM.</div>
    </td>
  </tr>
  <tr>
    <td style="background-color:#ffffff;padding:32px 36px 6px 36px;">
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:bold;letter-spacing:2px;color:#65a30d;padding-bottom:10px;">${eyebrow}</div>
      <h1 style="margin:0 0 18px 0;font-family:Arial,Helvetica,sans-serif;font-size:23px;line-height:29px;font-weight:bold;color:#101820;">${heading}</h1>
      ${body}
    </td>
  </tr>
  <tr>
    <td style="background-color:#ffffff;padding:10px 36px 30px 36px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td style="border-top:1px solid #e3e7ec;padding-top:16px;font-family:Arial,Helvetica,sans-serif;font-size:12.5px;line-height:19px;color:#5b6470;">
          <strong style="color:#23272e;">Stay safe:</strong> Zill Bill will never ask for your password, PIN or one-time code by email, phone or WhatsApp. Always check the sender before you click.
        </td></tr>
      </table>
    </td>
  </tr>
  <tr>
    <td style="background-color:#101820;border-radius:0 0 12px 12px;padding:28px 36px 30px 36px;">
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:11px;font-weight:bold;letter-spacing:2px;color:#C8F546;padding-bottom:12px;">FOLLOW ZILL BILL &amp; REKTRS</div>
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:12.5px;line-height:20px;color:#d8d2c2;">
        <a href="https://www.linkedin.com/company/rektrs/" target="_blank" style="color:#d8d2c2;text-decoration:none;">LinkedIn</a> &nbsp;&middot;&nbsp;
        <a href="https://www.youtube.com/@rektrs" target="_blank" style="color:#d8d2c2;text-decoration:none;">YouTube</a> &nbsp;&middot;&nbsp;
        <a href="https://www.instagram.com/rektrs" target="_blank" style="color:#d8d2c2;text-decoration:none;">Instagram</a> &nbsp;&middot;&nbsp;
        <a href="https://www.facebook.com/Rektrs" target="_blank" style="color:#d8d2c2;text-decoration:none;">Facebook</a> &nbsp;&middot;&nbsp;
        <a href="https://www.tiktok.com/@rektrs" target="_blank" style="color:#d8d2c2;text-decoration:none;">TikTok</a>
      </div>
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#ffffff;padding-top:20px;font-weight:bold;">Zill Bill is part of Rektrs (Private) Limited &middot; Head office: Bahawalpur, Punjab, Pakistan</div>
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:12.5px;line-height:20px;color:#b9c2cc;padding-top:6px;">
        Need help? Visit <a href="https://zillbill.com" target="_blank" style="color:#ffffff;text-decoration:underline;">zillbill.com</a> or write to <a href="mailto:support@zillbill.com" style="color:#ffffff;text-decoration:underline;">support@zillbill.com</a>.
      </div>
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:17px;color:#8a94a3;padding-top:20px;">You received this email because your restaurant uses Zill Bill, the restaurant operating system by Rektrs. Transactional emails about your account, billing and security are always sent; marketing emails can be turned off in your dashboard settings.</div>
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:17px;color:#8a94a3;padding-top:12px;">This email and any attachments are confidential and intended only for the named recipient. If you received it in error, please notify the sender and delete it. Prices, plans and features mentioned are subject to change; your dashboard always shows the current terms.</div>
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:17px;color:#6d7885;padding-top:16px;">&copy; Rektrs (Private) Limited. All rights reserved. Zill Bill &mdash; Every Order. One System.</div>
    </td>
  </tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

type Seed = Omit<HtmlEmailTemplate, 'updatedAt'>;

const SEEDS: Seed[] = [
  {
    id: 'tpl-welcome', key: 'welcome_tenant', category: 'ONBOARDING',
    name: 'Welcome & Tenant Provisioned',
    subject: 'Welcome to Zill Bill — {{restaurant_name}} is live!',
    variables: ['restaurant_name', 'owner_name', 'tenant_url', 'plan_name'],
    htmlBody: layout('WELCOME TO ZILL BILL', 'Your restaurant is live, {{owner_name}}',
      p('Hello {{owner_name}},') +
      p('Your Zill Bill workspace for <strong>{{restaurant_name}}</strong> on the <strong>{{plan_name}}</strong> plan is ready. Your POS till, kitchen display, waiter app and owner dashboard are all in one system now.') +
      featureList(['Open your till and take your first order in minutes', 'Add your menu, tables and staff PINs from the dashboard', 'Every sale, expense and stock movement stays in one ledger']) +
      cta('{{tenant_url}}', 'Open Your POS & Dashboard') +
      muted('Need a hand getting started? Reply to this email and the Zill Bill team at Rektrs will help you set up.')),
  },
  {
    id: 'tpl-verify-email', key: 'verify_email', category: 'SECURITY',
    name: 'Verify Your Email Address',
    subject: 'Verify your Zill Bill email address',
    variables: ['owner_name', 'verify_url', 'expires_minutes'],
    htmlBody: layout('ACCOUNT SECURITY', 'Verify your email address',
      p('Hello {{owner_name}},') +
      p('Please confirm this email address for your Zill Bill account so billing, security alerts and reports reach the right inbox.') +
      cta('{{verify_url}}', 'Verify Email Address') +
      muted('This link expires in {{expires_minutes}} minutes. If you did not create a Zill Bill account, ignore this email.')),
  },
  {
    id: 'tpl-otp', key: 'password_reset_otp', category: 'SECURITY',
    name: 'Password Reset OTP',
    subject: 'Your Zill Bill security code: {{otp_code}}',
    variables: ['owner_name', 'otp_code', 'expires_minutes'],
    htmlBody: layout('ACCOUNT SECURITY', 'Password reset verification',
      p('Hello {{owner_name}},') +
      p('Use the one-time code below to reset your Zill Bill password:') +
      codebox('{{otp_code}}') +
      muted('This code expires in {{expires_minutes}} minutes and can be used once. If you did not request a password reset, ignore this email — your account stays unchanged.')),
  },
  {
    id: 'tpl-invoice', key: 'invoice_issued', category: 'BILLING',
    name: 'Monthly Invoice Issued',
    subject: 'Invoice {{invoice_number}} — {{restaurant_name}} (Rs {{amount_pkr}})',
    variables: ['restaurant_name', 'owner_name', 'invoice_number', 'amount_pkr', 'due_date', 'plan_name', 'billing_url'],
    htmlBody: layout('BILLING', 'Your Zill Bill invoice is ready',
      p('Hello {{owner_name}},') +
      p('Your monthly Zill Bill invoice for <strong>{{restaurant_name}}</strong> has been issued.') +
      detailRows([['Invoice number', '{{invoice_number}}'], ['Plan', '{{plan_name}}'], ['Amount due', 'Rs {{amount_pkr}}'], ['Due date', '{{due_date}}']]) +
      cta('{{billing_url}}', 'View & Pay Invoice') +
      muted('Pay by bank transfer, Raast or card from your dashboard. Uploading your transfer slip there verifies payment instantly.')),
  },
  {
    id: 'tpl-payment-received', key: 'payment_received', category: 'BILLING',
    name: 'Payment Received — Thank You',
    subject: 'Payment received — Rs {{amount_pkr}} for {{restaurant_name}}',
    variables: ['restaurant_name', 'owner_name', 'invoice_number', 'amount_pkr', 'paid_date', 'next_due_date', 'billing_url'],
    htmlBody: layout('BILLING', 'Payment received. Thank you!',
      p('Hello {{owner_name}},') +
      p('We have received your Zill Bill payment for <strong>{{restaurant_name}}</strong>. Your subscription stays active with nothing further to do.') +
      detailRows([['Invoice number', '{{invoice_number}}'], ['Amount paid', 'Rs {{amount_pkr}}'], ['Paid on', '{{paid_date}}'], ['Next due date', '{{next_due_date}}']]) +
      cta('{{billing_url}}', 'Download Receipt')),
  },
  {
    id: 'tpl-payment-overdue', key: 'payment_overdue_reminder', category: 'BILLING',
    name: 'Payment Overdue Reminder',
    subject: 'Reminder: invoice {{invoice_number}} is due — {{restaurant_name}}',
    variables: ['restaurant_name', 'owner_name', 'invoice_number', 'amount_pkr', 'due_date', 'billing_url'],
    htmlBody: layout('BILLING REMINDER', 'Your invoice is waiting',
      p('Hello {{owner_name}},') +
      p('Invoice <strong>{{invoice_number}}</strong> for <strong>{{restaurant_name}}</strong> of <strong>Rs {{amount_pkr}}</strong> was due on <strong>{{due_date}}</strong>. Paying now keeps your POS, KDS and reports running without interruption.') +
      cta('{{billing_url}}', 'Pay Now') +
      muted('Already paid? Upload your transfer slip in the dashboard or reply to this email and we will reconcile it right away.')),
  },
  {
    id: 'tpl-trial-ending', key: 'trial_ending', category: 'ONBOARDING',
    name: 'Trial Ending Soon',
    subject: 'Your Zill Bill trial ends on {{trial_end_date}}',
    variables: ['restaurant_name', 'owner_name', 'trial_end_date', 'plan_name', 'amount_pkr', 'billing_url'],
    htmlBody: layout('YOUR TRIAL', 'Your trial ends soon, {{owner_name}}',
      p('Hello {{owner_name}},') +
      p('The free trial for <strong>{{restaurant_name}}</strong> ends on <strong>{{trial_end_date}}</strong>. Choose the <strong>{{plan_name}}</strong> plan at Rs {{amount_pkr}} per month to keep every order, report and staff record exactly where it is — nothing is lost when you upgrade.') +
      cta('{{billing_url}}', 'Choose My Plan') +
      muted('Questions about plans? Reply to this email and we will help you pick the right fit for your branches.')),
  },
  {
    id: 'tpl-subscription-renewed', key: 'subscription_renewed', category: 'BILLING',
    name: 'Subscription Renewed',
    subject: 'Zill Bill renewed — {{restaurant_name}} is covered until {{renewed_until}}',
    variables: ['restaurant_name', 'owner_name', 'plan_name', 'amount_pkr', 'renewed_until', 'billing_url'],
    htmlBody: layout('BILLING', 'Subscription renewed',
      p('Hello {{owner_name}},') +
      p('Your <strong>{{plan_name}}</strong> subscription for <strong>{{restaurant_name}}</strong> has renewed successfully.') +
      detailRows([['Plan', '{{plan_name}}'], ['Amount', 'Rs {{amount_pkr}}'], ['Covered until', '{{renewed_until}}']]) +
      cta('{{billing_url}}', 'View Billing')),
  },
  {
    id: 'tpl-price-change', key: 'price_change_notice', category: 'PRICING',
    name: 'Subscription Price Change Notification',
    subject: 'Important plan pricing update — {{plan_name}}',
    variables: ['restaurant_name', 'owner_name', 'plan_name', 'old_price_pkr', 'new_price_pkr', 'effective_date', 'billing_url'],
    htmlBody: layout('PRICING UPDATE', 'Plan pricing update notice',
      p('Hello {{owner_name}},') +
      p('We are updating the <strong>{{plan_name}}</strong> monthly subscription for <strong>{{restaurant_name}}</strong>.') +
      detailRows([['Current price', 'Rs {{old_price_pkr}} / month'], ['New price', 'Rs {{new_price_pkr}} / month'], ['Effective from', '{{effective_date}}']]) +
      p('This keeps new modules — warehouse, tax engine, rider dispatch and corporate billing — included in your plan at no extra add-on cost.') +
      cta('{{billing_url}}', 'Review My Plan')),
  },
  {
    id: 'tpl-plan-upgraded', key: 'plan_upgraded', category: 'PRICING',
    name: 'Plan Upgraded',
    subject: 'You are on {{plan_name}} now — {{restaurant_name}}',
    variables: ['restaurant_name', 'owner_name', 'plan_name', 'amount_pkr', 'tenant_url'],
    htmlBody: layout('PLAN UPGRADE', 'Welcome to {{plan_name}}',
      p('Hello {{owner_name}},') +
      p('<strong>{{restaurant_name}}</strong> is now on the <strong>{{plan_name}}</strong> plan at Rs {{amount_pkr}} per month. Your new modules are already switched on in your dashboard.') +
      cta('{{tenant_url}}', 'Explore My Dashboard')),
  },
  {
    id: 'tpl-demo-booked', key: 'demo_booked', category: 'ONBOARDING',
    name: 'Demo Booked Confirmation',
    subject: 'Your Zill Bill demo is booked — {{demo_date}}',
    variables: ['owner_name', 'restaurant_name', 'demo_date', 'demo_time', 'demo_link'],
    htmlBody: layout('YOUR DEMO', 'See you at your demo, {{owner_name}}',
      p('Hello {{owner_name}},') +
      p('Your personal Zill Bill demo for <strong>{{restaurant_name}}</strong> is booked. We will walk through the till, kitchen display, inventory and owner reports with your own menu in mind.') +
      detailRows([['Date', '{{demo_date}}'], ['Time', '{{demo_time}}']]) +
      cta('{{demo_link}}', 'Join Demo') +
      muted('Need a different time? Reply to this email and we will reschedule.')),
  },
  {
    id: 'tpl-maintenance', key: 'maintenance_notice', category: 'SECURITY',
    name: 'Scheduled Maintenance Notice',
    subject: 'Scheduled maintenance — {{maintenance_date}}',
    variables: ['owner_name', 'restaurant_name', 'maintenance_date', 'maintenance_window'],
    htmlBody: layout('SYSTEM NOTICE', 'Scheduled maintenance',
      p('Hello {{owner_name}},') +
      p('Zill Bill service for <strong>{{restaurant_name}}</strong> will undergo scheduled maintenance on <strong>{{maintenance_date}}</strong> during <strong>{{maintenance_window}}</strong>. Your till keeps working offline and syncs automatically when service returns — no orders are lost.') +
      muted('We schedule maintenance outside peak service hours wherever possible. Thank you for your patience.')),
  },
  {
    id: 'tpl-mkt-feature-update', key: 'marketing_feature_update', category: 'MARKETING',
    name: 'Marketing — New Feature Announcement',
    subject: 'New in Zill Bill: {{feature_name}} is live',
    variables: ['owner_name', 'feature_name', 'feature_summary', 'tenant_url'],
    htmlBody: layout('NEW IN ZILL BILL', '{{feature_name}} is live',
      p('Hello {{owner_name}},') +
      p('{{feature_summary}}') +
      featureList(['Built for Pakistani restaurants — FBR/PRA-ready billing', 'Works on your existing till, tablet and phones', 'Included in your current plan, nothing extra to install']) +
      cta('{{tenant_url}}', 'Try It in My Dashboard') +
      muted('Zill Bill is part of Rektrs (Private) Limited. You can turn marketing emails off in dashboard settings.')),
  },
  {
    id: 'tpl-mkt-monthly-digest', key: 'marketing_monthly_digest', category: 'MARKETING',
    name: 'Marketing — Monthly Owner Digest',
    subject: '{{restaurant_name}} this month: Rs {{sales_pkr}} in sales',
    variables: ['owner_name', 'restaurant_name', 'month_name', 'sales_pkr', 'orders_count', 'top_dish', 'tenant_url'],
    htmlBody: layout('OWNER DIGEST', '{{restaurant_name}} in {{month_name}}',
      p('Hello {{owner_name}}, here is your month at a glance:') +
      detailRows([['Total sales', 'Rs {{sales_pkr}}'], ['Orders served', '{{orders_count}}'], ['Top dish', '{{top_dish}}']]) +
      p('Open your owner dashboard for profit, wastage, staff performance and the full picture — every number below the surface, in one place.') +
      cta('{{tenant_url}}', 'Open Owner Dashboard')),
  },
  {
    id: 'tpl-mkt-winback', key: 'marketing_winback_offer', category: 'MARKETING',
    name: 'Marketing — Winback Offer',
    subject: 'We miss {{restaurant_name}} — come back to Zill Bill',
    variables: ['owner_name', 'restaurant_name', 'offer_text', 'offer_url'],
    htmlBody: layout('SPECIAL OFFER', 'Come back to one system, {{owner_name}}',
      p('Hello {{owner_name}},') +
      p('Running <strong>{{restaurant_name}}</strong> on spreadsheets and separate apps again? Zill Bill brings your till, kitchen, inventory, staff and accounts back into one system.') +
      p('<strong>{{offer_text}}</strong>') +
      cta('{{offer_url}}', 'Claim My Offer') +
      muted('Your old menu and records can be restored on reactivation. Reply to this email and the Rektrs team will set it up with you.')),
  },
  {
    id: 'tpl-mkt-referral', key: 'marketing_referral', category: 'MARKETING',
    name: 'Marketing — Refer a Restaurant',
    subject: 'Refer a restaurant, both of you save',
    variables: ['owner_name', 'referral_url', 'reward_text'],
    htmlBody: layout('REFERRAL', 'Good systems are worth sharing',
      p('Hello {{owner_name}},') +
      p('Know another restaurant owner juggling a till, a register and three WhatsApp groups? Invite them to Zill Bill.') +
      p('<strong>{{reward_text}}</strong>') +
      cta('{{referral_url}}', 'Get My Referral Link')),
  },
];

export function buildZillBillEmailTemplates(now: string): HtmlEmailTemplate[] {
  return SEEDS.map((seed) => ({ ...seed, updatedAt: now }));
}

/**
 * Merge the Zill Bill kit into stored super-admin state: add missing
 * templates and upgrade old seed designs (anything without the kit marker)
 * while keeping templates the super admin created or already redesigned.
 * Returns true when state changed and should be persisted.
 */
export function ensureZillBillEmailTemplates(state: {
  emailTemplates: HtmlEmailTemplate[];
}): boolean {
  const now = new Date().toISOString();
  let changed = false;
  for (const seed of buildZillBillEmailTemplates(now)) {
    const existing = state.emailTemplates.find((t) => t.key === seed.key);
    if (!existing) {
      state.emailTemplates.push(seed);
      changed = true;
    } else if (!existing.htmlBody.includes(ZB_EMAIL_KIT_MARKER)) {
      Object.assign(existing, seed, { id: existing.id });
      changed = true;
    }
  }
  return changed;
}
