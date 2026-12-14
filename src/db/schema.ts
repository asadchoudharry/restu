import { relations, sql } from 'drizzle-orm';
import { bigint, boolean, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const tenants = pgTable('tenants', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  branchName: text('branch_name').notNull(),
  currency: text('currency').notNull().default('PKR'),
  packageTier: text('package_tier').notNull().default('SCALE'),
  status: text('status').notNull().default('ACTIVE'),
  isSandbox: boolean('is_sandbox').notNull().default(false),
  onboarded: boolean('onboarded').notNull().default(true),
  monthlyMrrPkr: integer('monthly_mrr_pkr').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const appUsers = pgTable('app_users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull().default('OWNER'),
  pinHash: text('pin_hash'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tenantSnapshots = pgTable('tenant_snapshots', {
  tenantId: text('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(1),
  stateJson: jsonb('state_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const ordersLedger = pgTable('orders_ledger', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  orderNumber: text('order_number').notNull(),
  channel: text('channel').notNull(),
  status: text('status').notNull(),
  subtotalPaisa: integer('subtotal_paisa').notNull().default(0),
  discountPaisa: integer('discount_paisa').notNull().default(0),
  taxPaisa: integer('tax_paisa').notNull().default(0),
  tipPaisa: integer('tip_paisa').notNull().default(0),
  totalPaisa: integer('total_paisa').notNull().default(0),
  taxRateLabel: text('tax_rate_label').notNull().default('16%'),
  fiscalInvoiceNo: text('fiscal_invoice_no'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const journalEntries = pgTable('journal_entries', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  reference: text('reference').notNull(),
  sourceModule: text('source_module').notNull(),
  description: text('description').notNull(),
  linesJson: jsonb('lines_json').notNull(),
  totalDebitPaisa: integer('total_debit_paisa').notNull().default(0),
  totalCreditPaisa: integer('total_credit_paisa').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const sendqonOutbox = pgTable('sendqon_outbox', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  recipientPhone: text('recipient_phone').notNull(),
  recipientName: text('recipient_name').notNull(),
  category: text('category').notNull(),
  messageBody: text('message_body').notNull(),
  status: text('status').notNull().default('QUEUED'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  action: text('action').notNull(),
  detail: text('detail').notNull(),
  severity: text('severity').notNull().default('INFO'),
  requestedBy: text('requested_by'),
  approvedBy: text('approved_by'),
  reasonCode: text('reason_code'),
  amountPaisa: bigint('amount_paisa', { mode: 'number' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tenantDeviceSessions = pgTable('tenant_device_sessions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  branchId: text('branch_id').notNull().default('main'),
  deviceId: text('device_id').notNull(),
  deviceLabel: text('device_label').notNull().default('POS Terminal'),
  surface: text('surface').notNull().default('pos'),
  staffId: text('staff_id').notNull().default(''),
  staffName: text('staff_name').notNull(),
  role: text('role').notNull(),
  ip: text('ip').notNull().default(''),
  geoCity: text('geo_city').notNull().default(''),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const pinLockoutCounters = pgTable('pin_lockout_counters', {
  scopeKey: text('scope_key').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const idempotencyKeys = pgTable('idempotency_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  endpoint: text('endpoint').notNull(),
  statusCode: integer('status_code').notNull().default(200),
  responseJson: jsonb('response_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const webhookEvents = pgTable('webhook_events', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  provider: text('provider').notNull(),
  externalEventId: text('external_event_id').notNull(),
  signatureVerified: boolean('signature_verified').notNull().default(false),
  payloadJson: jsonb('payload_json').notNull(),
  status: text('status').notNull().default('PROCESSED'),
  errorMessage: text('error_message'),
  receivedAt: timestamp('received_at').defaultNow().notNull(),
});

export const branchIntegrations = pgTable('branch_integrations', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  providerId: text('provider_id').notNull(),
  category: text('category').notNull(),
  endpointUrl: text('endpoint_url').notNull().default(''),
  merchantId: text('merchant_id').notNull().default(''),
  encryptedSecretJson: jsonb('encrypted_secret_json'),
  enabled: boolean('enabled').notNull().default(false),
  status: text('status').notNull().default('UNCONFIGURED'),
  lastHttpStatus: integer('last_http_status'),
  lastError: text('last_error'),
  lastTestedAt: timestamp('last_tested_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aggregatorConnections = pgTable('aggregator_connections', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  platform: text('platform').notNull(), // FOODPANDA | YANGO_FOOD | KRAVE_MART
  vendorCode: text('vendor_code').notNull().default(''),
  encryptedApiKey: text('encrypted_api_key').notNull().default(''),
  encryptedWebhookSecret: text('encrypted_webhook_secret').notNull().default(''),
  commissionBps: integer('commission_bps').notNull().default(2200),
  whtBps: integer('wht_bps').notNull().default(200),
  autoAcceptOrders: boolean('auto_accept_orders').notNull().default(true),
  storePaused: boolean('store_paused').notNull().default(false),
  defaultPrepMinutes: integer('default_prep_minutes').notNull().default(20),
  packagingSkuId: text('packaging_sku_id'),
  lastWebhookAt: timestamp('last_webhook_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aggregatorItemMappings = pgTable('aggregator_item_mappings', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  platform: text('platform').notNull(),
  externalSku: text('external_sku').notNull(),
  externalName: text('external_name').notNull(),
  internalItemId: text('internal_item_id').notNull(),
  aggregatorGrossPricePaisa: integer('aggregator_gross_price_paisa').notNull().default(0),
  posBasePricePaisa: integer('pos_base_price_paisa').notNull().default(0),
  isAvailable: boolean('is_available').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aggregatorOrders = pgTable('aggregator_orders', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  platform: text('platform').notNull(),
  aggregatorOrderId: text('aggregator_order_id').notNull(),
  shortPickupCode: text('short_pickup_code').notNull(),
  posOrderId: text('pos_order_id'),
  expeditionType: text('expedition_type').notNull().default('delivery'),
  externalRiderOnly: boolean('external_rider_only').notNull().default(true),
  riderPickupTime: text('rider_pickup_time'),
  state: text('state').notNull().default('RECEIVED'),
  riderState: text('rider_state').notNull().default('WAITING_ASSIGNMENT'),
  settlementStatus: text('settlement_status').notNull().default('SETTLED_EXTERNAL'),
  ledgerAccountCode: text('ledger_account_code').notNull().default('1205'),
  aggregatorGrossPaisa: integer('aggregator_gross_paisa').notNull().default(0),
  posBaseGrossPaisa: integer('pos_base_gross_paisa').notNull().default(0),
  expectedCommissionPaisa: integer('expected_commission_paisa').notNull().default(0),
  compensationClaimPaisa: integer('compensation_claim_paisa').notNull().default(0),
  prepMinutes: integer('prep_minutes').notNull().default(20),
  cookingStartedAt: text('cooking_started_at'),
  preparedAt: text('prepared_at'),
  pickedUpAt: text('picked_up_at'),
  cancelledAt: text('cancelled_at'),
  cancelReason: text('cancel_reason'),
  callbackUrlsJson: jsonb('callback_urls_json').notNull(),
  callbackLogJson: jsonb('callback_log_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const aggregatorPayoutBatches = pgTable('aggregator_payout_batches', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  platform: text('platform').notNull(),
  statementReference: text('statement_reference').notNull(),
  periodStart: text('period_start'),
  periodEnd: text('period_end'),
  grossSalesPaisa: integer('gross_sales_paisa').notNull().default(0),
  commissionPaisa: integer('commission_paisa').notNull().default(0),
  promoDiscountPaisa: integer('promo_discount_paisa').notNull().default(0),
  whtPaisa: integer('wht_paisa').notNull().default(0),
  netBankPayoutPaisa: integer('net_bank_payout_paisa').notNull().default(0),
  discrepancyCount: integer('discrepancy_count').notNull().default(0),
  discrepancyTotalPaisa: integer('discrepancy_total_paisa').notNull().default(0),
  status: text('status').notNull().default('POSTED'),
  journalEntryId: text('journal_entry_id'),
  uploadedBy: text('uploaded_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const aggregatorPayoutLines = pgTable('aggregator_payout_lines', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id')
    .references(() => tenants.id, { onDelete: 'cascade' })
    .notNull(),
  batchId: text('batch_id')
    .references(() => aggregatorPayoutBatches.id, { onDelete: 'cascade' })
    .notNull(),
  aggregatorOrderId: text('aggregator_order_id').notNull(),
  posOrderId: text('pos_order_id'),
  csvGrossPaisa: integer('csv_gross_paisa').notNull().default(0),
  posGrossPaisa: integer('pos_gross_paisa').notNull().default(0),
  commissionPaisa: integer('commission_paisa').notNull().default(0),
  expectedCommissionPaisa: integer('expected_commission_paisa').notNull().default(0),
  promoDiscountPaisa: integer('promo_discount_paisa').notNull().default(0),
  whtPaisa: integer('wht_paisa').notNull().default(0),
  netPayoutPaisa: integer('net_payout_paisa').notNull().default(0),
  compensationClaimPaisa: integer('compensation_claim_paisa').notNull().default(0),
  discrepancyCode: text('discrepancy_code').notNull().default('MATCHED'),
  discrepancyPaisa: integer('discrepancy_paisa').notNull().default(0),
  discrepancyNote: text('discrepancy_note').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tenantsRelations = relations(tenants, ({ many, one }) => ({
  users: many(appUsers),
  snapshot: one(tenantSnapshots, {
    fields: [tenants.id],
    references: [tenantSnapshots.tenantId],
  }),
  orders: many(ordersLedger),
  journals: many(journalEntries),
  outbox: many(sendqonOutbox),
  audits: many(auditLogs),
  idempotency: many(idempotencyKeys),
  webhooks: many(webhookEvents),
  integrations: many(branchIntegrations),
  aggregatorConnections: many(aggregatorConnections),
  aggregatorItemMappings: many(aggregatorItemMappings),
  aggregatorOrders: many(aggregatorOrders),
  aggregatorPayoutBatches: many(aggregatorPayoutBatches),
}));

export const appUsersRelations = relations(appUsers, ({ one }) => ({
  tenant: one(tenants, {
    fields: [appUsers.tenantId],
    references: [tenants.id],
  }),
}));

/* ── Zill Bill SaaS Control-Plane Engine Tables (ported from zillbill-engine) ── */

export const zillbillControlState = pgTable('zillbill_control_state', {
  id: text('id').primaryKey(),
  stateJson: jsonb('state_json').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const zbAccounts = pgTable('zb_accounts', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  ownerName: text('owner_name').notNull().default(''),
  restaurantName: text('restaurant_name').notNull().default(''),
  slug: text('slug').unique(),
  authProvider: text('auth_provider').notNull().default('password'),
  passwordHash: text('password_hash').notNull().default(''),
  masterAdmin: boolean('master_admin').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const zbSubscriptions = pgTable('zb_subscriptions', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => zbAccounts.id, { onDelete: 'cascade' }),
  planId: text('plan_id').notNull().default('growth'),
  status: text('status').notNull().default('trial'),
  sendqonAddon: boolean('sendqon_addon').notNull().default(false),
  monthlyPaisa: bigint('monthly_paisa', { mode: 'number' }).notNull(),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }).notNull(),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const zbInvoices = pgTable(
  'zb_invoices',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => zbAccounts.id, { onDelete: 'cascade' }),
    amountPaisa: bigint('amount_paisa', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('unpaid'),
    kind: text('kind').notNull().default('initial'),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('zb_invoices_renewal_once_idx')
      .on(table.accountId, table.periodEnd)
      .where(sql`kind = 'renewal'`),
  ]
);

export const zbTenants = pgTable('zb_tenants', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => zbAccounts.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull().unique(),
  status: text('status').notNull().default('provisioned'),
  branchName: text('branch_name').notNull(),
  tablesCount: integer('tables_count').notNull().default(0),
  menuItems: jsonb('menu_items').notNull().default(sql`'[]'::jsonb`),
  staffPinHash: text('staff_pin_hash').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const zbDemoRequests = pgTable('zb_demo_requests', {
  id: text('id').primaryKey(),
  fullName: text('full_name').notNull(),
  businessEmail: text('business_email').notNull(),
  phone: text('phone').notNull(),
  restaurantName: text('restaurant_name').notNull(),
  businessType: text('business_type').notNull().default(''),
  locations: integer('locations').notNull().default(1),
  country: text('country').notNull().default(''),
  message: text('message').notNull().default(''),
  status: text('status').notNull().default('new'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const zbReminders = pgTable('zb_reminders', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => zbAccounts.id, { onDelete: 'cascade' }),
  invoiceId: text('invoice_id').notNull().default(''),
  kind: text('kind').notNull(),
  dedupeKey: text('dedupe_key').notNull().unique(),
  status: text('status').notNull().default('queued'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
