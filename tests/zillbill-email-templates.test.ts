import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ZB_EMAIL_KIT_MARKER,
  buildZillBillEmailTemplates,
  ensureZillBillEmailTemplates,
} from '../server/services/zillbill-email-templates.ts';
import { buildDefaultSuperAdminState, renderHtmlTemplate } from '../server/services/super-admin-suite.ts';

test('kit ships required + marketing templates with Zill Bill branding and Rektrs parent line', () => {
  const templates = buildZillBillEmailTemplates(new Date().toISOString());
  assert.ok(templates.length >= 14, `expected >=14 templates, got ${templates.length}`);
  const keys = new Set(templates.map((t) => t.key));
  for (const key of ['welcome_tenant', 'verify_email', 'password_reset_otp', 'invoice_issued',
    'payment_received', 'payment_overdue_reminder', 'trial_ending', 'price_change_notice',
    'marketing_feature_update', 'marketing_monthly_digest', 'marketing_winback_offer']) {
    assert.ok(keys.has(key), `missing ${key}`);
  }
  assert.ok(templates.filter((t) => t.category === 'MARKETING').length >= 4);
  for (const t of templates) {
    assert.ok(t.htmlBody.includes(ZB_EMAIL_KIT_MARKER), t.key);
    assert.ok(t.htmlBody.includes('Zill Bill'), t.key);
    assert.ok(t.htmlBody.includes('part of Rektrs (Private) Limited'), t.key);
    assert.ok(t.htmlBody.includes('zill_bill_app_icon'), `${t.key} logo`);
    assert.ok(t.htmlBody.includes('Every Order. One System.'), t.key);
    assert.ok(!/operqon/i.test(t.htmlBody + t.subject + t.name), `${t.key} must not carry Operqon branding`);
    for (const v of t.variables) assert.ok(t.htmlBody.includes(`{{${v}}}`) || t.subject.includes(`{{${v}}}`), `${t.key} variable ${v}`);
  }
});

test('default super-admin state seeds the kit and renders variables', () => {
  const state = buildDefaultSuperAdminState();
  assert.ok(state.emailTemplates.length >= 14);
  const welcome = state.emailTemplates.find((t) => t.key === 'welcome_tenant')!;
  const rendered = renderHtmlTemplate(welcome.htmlBody, {
    owner_name: 'Bilal', restaurant_name: 'Karachi Spice', plan_name: 'Growth', tenant_url: 'https://x.zillbill.com',
  });
  assert.ok(rendered.includes('Karachi Spice') && !rendered.includes('{{restaurant_name}}'));
});

test('ensure merge upgrades old seeds, adds missing, keeps custom templates', () => {
  const state = {
    emailTemplates: [
      { id: 'tpl-welcome', key: 'welcome_tenant', name: 'Old', subject: 'Old', category: 'ONBOARDING' as const, htmlBody: '<div>old design</div>', variables: [], updatedAt: 'x' },
      { id: 'tpl-custom', key: 'my_custom', name: 'Mine', subject: 'Hi', category: 'MARKETING' as const, htmlBody: '<div>custom</div>', variables: [], updatedAt: 'x' },
    ],
  };
  assert.equal(ensureZillBillEmailTemplates(state), true);
  const welcome = state.emailTemplates.find((t) => t.key === 'welcome_tenant')!;
  assert.ok(welcome.htmlBody.includes(ZB_EMAIL_KIT_MARKER));
  assert.ok(state.emailTemplates.some((t) => t.key === 'my_custom' && t.htmlBody === '<div>custom</div>'));
  assert.ok(state.emailTemplates.length >= 15);
  assert.equal(ensureZillBillEmailTemplates(state), false, 'second merge is a no-op');
});
