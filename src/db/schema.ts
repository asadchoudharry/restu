import { relations } from 'drizzle-orm';
import { integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const tenants = pgTable('tenants', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  branchName: text('branch_name').notNull(),
  currency: text('currency').notNull().default('PKR'),
  packageTier: text('package_tier').notNull().default('SCALE'),
  status: text('status').notNull().default('ACTIVE'),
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
  status: text('status').notNull().default('SENT'),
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
}));

export const appUsersRelations = relations(appUsers, ({ one }) => ({
  tenant: one(tenants, {
    fields: [appUsers.tenantId],
    references: [tenants.id],
  }),
}));
