import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { EventBooking, FranchiseBranchConfig, GiftCard } from '../src/types/rektrs.ts';
import {
  buildDefaultBusinessProfile,
  computeFranchiseRoyaltyStatement,
  computeGiftCardLiabilityRegistry,
  createEventBookingRecord,
  reconcileOfflineLanBatch,
  renderReceiptTemplate,
  resolveOrderTaxByBusinessProfile,
} from '../server/services/enterprise-suite.ts';
import { speakAnnouncement } from '../src/utils/sound.ts';

test('Business Profile & Without-Tax Mode: strictly zeroes tax and suppresses NTN/STRN when taxMode=NONE', () => {
  const noTaxProfile = {
    ...buildDefaultBusinessProfile('Bahawalpur Model Town'),
    taxMode: 'NONE' as const,
    taxRegistered: false,
    taxAuthority: 'NONE' as const,
    showTaxBreakdown: false,
  };

  const taxCalc = resolveOrderTaxByBusinessProfile({
    profile: noTaxProfile,
    taxableSubtotalPaisa: 250_000,
    cashRatio: 1,
  });
  assert.equal(taxCalc.taxPaisa, 0);
  assert.equal(taxCalc.effectiveRatePct, 0);
  assert.equal(taxCalc.taxExemptReason, 'NON_TAX_REGISTERED_BUSINESS');

  const rendered = renderReceiptTemplate({
    profile: noTaxProfile,
    order: {
      orderNumber: 'ORD-501',
      channel: 'DINE_IN',
      tableName: 'T-04',
      createdAt: '2026-12-15T12:00:00.000Z',
      items: [{ lineId: 'l1', itemId: 'i1', name: 'Chicken Handi', qty: 1, unitPricePaisa: 250_000, discountPaisa: 0, station: 'Karahi', prepMinutes: 12, modifiers: [] }],
      subtotalPaisa: 250_000,
      discountPaisa: 0,
      taxPaisa: 0,
      totalPaisa: 250_000,
      reprintCount: 1,
    },
    waiterName: 'Hamza',
  });
  assert.equal(rendered.templateId, 'NO_TAX_CLEAN_80MM');
  assert.ok(rendered.plainText.includes('*** DUPLICATE COPY #1 ***'));
  assert.equal(rendered.plainText.includes('NTN:'), false, 'Without-Tax receipt must not print NTN');
  assert.equal(rendered.plainText.includes('STRN:'), false, 'Without-Tax receipt must not print STRN');

  // Verify 58mm & A4 templates render with distinct widths
  // Default profile is NONE/unregistered; a fiscal profile is explicit config.
  const fiscalProfile = {
    ...buildDefaultBusinessProfile('Lahore Flagship'),
    taxMode: 'GST_DUAL' as const,
    taxRegistered: true,
    taxAuthority: 'PRA' as const,
    ntnNumber: '1234567-8',
    strnNumber: '32-77-1234-567-89',
    showTaxBreakdown: true,
  };
  const r58 = renderReceiptTemplate({
    templateId: 'COMPACT_58MM',
    profile: fiscalProfile,
    order: {
      orderNumber: 'ORD-502',
      channel: 'TAKEAWAY',
      createdAt: '2026-12-15T12:00:00.000Z',
      items: [],
      subtotalPaisa: 100_000,
      discountPaisa: 0,
      taxPaisa: 16_000,
      totalPaisa: 116_000,
    },
  });
  assert.equal(r58.widthChars, 32);
  assert.ok(r58.plainText.includes('NTN:'));

  const rA4 = renderReceiptTemplate({
    templateId: 'A4_CATERING_INVOICE',
    profile: fiscalProfile,
    order: {
      orderNumber: 'EVT-1001',
      channel: 'DINE_IN',
      createdAt: '2026-12-15T12:00:00.000Z',
      items: [],
      subtotalPaisa: 5_000_000,
      discountPaisa: 0,
      taxPaisa: 800_000,
      totalPaisa: 5_800_000,
    },
  });
  assert.equal(rA4.widthChars, 72);
});

test('Franchise Royalty Statement: calculates exact royalty + marketing fund and balanced journal lines', () => {
  const branch: FranchiseBranchConfig = {
    id: 'br-1',
    branchCode: 'ISB-F7',
    branchName: 'Islamabad F-7 Franchise',
    city: 'Islamabad',
    isFranchise: true,
    franchiseeName: 'Capital Foods SMC',
    royaltyPct: 6,
    marketingFundPct: 2,
    taxMode: 'GST_DUAL',
    active: true,
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  const stmt = computeFranchiseRoyaltyStatement({
    branch,
    periodLabel: '2026-12',
    grossSalesPaisa: 10_000_000, // Rs 100,000
    discountsPaisa: 500_000,     // Rs 5,000 => Net Rs 95,000
  });
  assert.equal(stmt.netSalesPaisa, 9_500_000);
  assert.equal(stmt.royaltyPaisa, 570_000);       // 6%
  assert.equal(stmt.marketingFundPaisa, 190_000); // 2%
  assert.equal(stmt.totalPayablePaisa, 760_000);
  const dr = stmt.journalLines.reduce((s, l) => s + l.debitPaisa, 0);
  const cr = stmt.journalLines.reduce((s, l) => s + l.creditPaisa, 0);
  assert.equal(dr, 760_000);
  assert.equal(cr, 760_000);
});

test('Event & Banquet Management: enforces venue overlap protection and posts balanced advance deposit journal', () => {
  const existing: EventBooking[] = [];
  const first = createEventBookingRecord({
    existing,
    clientName: 'Usman Tariq',
    clientPhone: '0300-1112233',
    eventType: 'WEDDING',
    venueHall: 'Royal Marquee A',
    eventDate: '2026-12-25',
    startTime: '18:00',
    endTime: '22:00',
    guestCount: 200,
    pricePerHeadPaisa: 250_000, // Rs 2,500/head => Rs 500,000 total
    advancePaidPaisa: 15_000_000, // Rs 150,000 advance
  });
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.booking.totalPackagePaisa, 50_000_000);
    assert.equal(first.booking.balanceDuePaisa, 35_000_000);
    assert.equal(first.booking.status, 'CONFIRMED');
    assert.equal(first.advanceJournalLines.length, 2);
    existing.push(first.booking);
  }

  const clash = createEventBookingRecord({
    existing,
    clientName: 'Second Client',
    clientPhone: '0300-9998877',
    eventType: 'CORPORATE',
    venueHall: 'Royal Marquee A',
    eventDate: '2026-12-25',
    startTime: '20:00',
    endTime: '23:00',
    guestCount: 80,
    pricePerHeadPaisa: 200_000,
  });
  assert.equal(clash.ok, false);
  if (!clash.ok) {
    assert.equal(clash.status, 409);
    assert.equal(clash.error, 'EVENT_VENUE_OVERLAP');
  }
});

test('Branded Gift Card Liability Registry & Offline LAN Sync Deduplication', () => {
  const cards: GiftCard[] = [
    { code: 'REK-GC-1001', balancePaisa: 300_000, initialValuePaisa: 500_000, redeemedPaisa: 200_000, issuedTo: 'Ayesha', brandTheme: 'GOLD_VIP', status: 'ACTIVE' },
    { code: 'REK-GC-1002', balancePaisa: 100_000, initialValuePaisa: 100_000, redeemedPaisa: 0, issuedTo: 'Bilal', brandTheme: 'CORPORATE_BLACK', status: 'FROZEN' },
    { code: 'REK-GC-1003', balancePaisa: 0, initialValuePaisa: 200_000, redeemedPaisa: 200_000, issuedTo: 'Zain', status: 'REDEEMED' },
  ];
  const reg = computeGiftCardLiabilityRegistry(cards);
  assert.equal(reg.totalIssuedPaisa, 800_000);
  assert.equal(reg.totalRedeemedPaisa, 400_000);
  assert.equal(reg.outstandingLiabilityPaisa, 400_000);
  assert.equal(reg.activeCards, 1);
  assert.equal(reg.frozenCards, 1);

  const processed = new Set<string>(['lan-001']);
  const sync = reconcileOfflineLanBatch({
    processedKeys: processed,
    items: [
      { idempotencyKey: 'lan-001', entityType: 'ORDER', terminalId: 'POS-01', occurredAt: '2026-12-15T10:00:00Z', payload: {} },
      { idempotencyKey: 'lan-002', entityType: 'KDS_BUMP', terminalId: 'KDS-01', occurredAt: '2026-12-15T10:01:00Z', payload: {} },
      { idempotencyKey: '', entityType: 'ORDER', terminalId: 'POS-01', occurredAt: '2026-12-15T10:02:00Z', payload: {} },
    ],
  });
  assert.deepEqual(sync.accepted, ['lan-002']);
  assert.deepEqual(sync.duplicates, ['lan-001']);
  assert.equal(sync.rejected.length, 1);
});

test('Voice Announcements, Waiter Brand UI, Migration 012 RLS & Enterprise Suite Route Contracts', () => {
  // Headless Node safety check for Web Speech API helper
  assert.equal(speakAnnouncement('New order ORD-101'), false);

  const kdsSrc = fs.readFileSync(path.resolve('src/components/KdsWorkspace.tsx'), 'utf-8');
  assert.ok(kdsSrc.includes('speakAnnouncement('), 'KdsWorkspace must invoke voice announcement on new orders');
  assert.ok(kdsSrc.includes('rektrs_kds_voice_v1'));

  const waiterSrc = fs.readFileSync(path.resolve('src/components/WaiterHandheldWorkspace.tsx'), 'utf-8');
  assert.ok(waiterSrc.includes('playWaiterReadyAlert()'), 'WaiterHandheld must chime when kitchen bumps ready orders');
  assert.ok(waiterSrc.includes('speakAnnouncement('), 'WaiterHandheld must announce ready orders for relevant waiter');
  assert.ok(waiterSrc.includes('isRelevantToWaiter'), 'WaiterHandheld must filter ready alerts by assigned waiter');
  assert.ok(waiterSrc.includes('Zill Bill Waiter'));

  const mig012 = fs.readFileSync(path.resolve('migrations/012_enterprise_suite_franchise_events_branding.sql'), 'utf-8');
  assert.ok(mig012.includes('CREATE TABLE IF NOT EXISTS franchise_branches'));
  assert.ok(mig012.includes('CREATE TABLE IF NOT EXISTS event_bookings'));
  assert.ok(mig012.includes('CREATE TABLE IF NOT EXISTS business_profiles'));
  assert.ok(mig012.includes('CREATE TABLE IF NOT EXISTS offline_lan_sync_log'));
  assert.ok(mig012.includes('FORCE ROW LEVEL SECURITY'));

  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf-8');
  assert.ok(serverSrc.includes("app.get('/api/v1/gift-cards/registry'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/enterprise/franchise/royalty-statement'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/enterprise/events'"));
  assert.ok(serverSrc.includes("app.put('/api/v1/enterprise/business-profile'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/enterprise/receipt-preview'"));
  assert.ok(serverSrc.includes("app.post('/api/v1/sync/lan-batch'"));
});

test('Frontend EnterpriseSuiteHubView wires all Phase 5 & 6 tabs and mounts in App.tsx', () => {
  const hubSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/EnterpriseSuiteHubView.tsx'), 'utf-8');
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf-8');
  for (const endpoint of [
    '/api/v1/enterprise/branches',
    '/api/v1/enterprise/franchise/royalty-statement',
    '/api/v1/enterprise/events',
    '/api/v1/enterprise/business-profile',
    '/api/v1/enterprise/receipt-preview',
    '/api/v1/gift-cards/registry',
    '/api/v1/gift-cards/issue',
    '/api/v1/sync/lan-status',
    '/api/v1/sync/lan-batch',
    '/api/v1/warehouses',
    '/api/v1/warehouses/transfers',
    '/api/v1/warehouses/production',
    '/api/v1/warehouses/rtv',
    '/api/v1/analytics/fraud-radar',
  ]) {
    assert.ok(hubSrc.includes(endpoint), `EnterpriseSuiteHubView must wire ${endpoint}`);
  }
  assert.ok(appSrc.includes('EnterpriseSuiteHubView'), 'App.tsx must import and render EnterpriseSuiteHubView');
  assert.ok(appSrc.includes('ENTERPRISE_HUB'), 'App.tsx must expose ENTERPRISE_HUB navigation tab');
});
