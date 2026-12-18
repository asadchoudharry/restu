import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  AUTHORIZED_KOT_BLUETOOTH_NAME,
  ackDurablePrintJob,
  claimNextPrintJob,
  enqueueDurablePrintJob,
  evaluateDeviceLiveStatus,
  failDurablePrintJob,
  getTenantPrinterCoreState,
  recordPrintSendIntent,
  registerPrintDevice,
  resetTenantPrinterCoreState,
  resolveUnknownPrintJob,
  splitKotItemsByStation,
} from '../server/services/printer-core-engine.ts';

const TENANT = 'saray-e-nawab-p02-test';
const BRANCH = 'branch-main';

function freshState() {
  resetTenantPrinterCoreState(TENANT);
  return getTenantPrinterCoreState(TENANT);
}

function makeUsbBillDevice(state: ReturnType<typeof freshState>, suffix = '1', connected = true) {
  const nowIso = new Date().toISOString();
  const res = registerPrintDevice(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    stableHardwareId: `usb-vid0483-pid5743-${suffix}`,
    displayName: `POS USB Thermal ${suffix}`,
    transport: 'USB',
    purpose: 'BILL_DOCUMENT',
    usbVid: '0483',
    usbPid: '5743',
    comPort: `COM${Number(suffix) + 2}`,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    res.device.transportConnected = connected;
    res.device.lastHeartbeatAt = nowIso;
    res.device.lastConnectedAt = connected ? nowIso : null;
    return res.device;
  }
  throw new Error('unreachable');
}

function makeBtKotDevice(state: ReturnType<typeof freshState>, connected = true, btName = AUTHORIZED_KOT_BLUETOOTH_NAME, suffix = '1') {
  const nowIso = new Date().toISOString();
  const res = registerPrintDevice(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    stableHardwareId: `bt-${btName}-${suffix}`,
    displayName: `Kitchen Bluetooth ${btName} #${suffix}`,
    transport: 'BLUETOOTH',
    purpose: 'KOT_KITCHEN',
    bluetoothName: btName,
    bluetoothAddress: `00:11:22:33:44:5${suffix}`,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    res.device.transportConnected = connected;
    res.device.lastHeartbeatAt = nowIso;
    res.device.lastConnectedAt = connected ? nowIso : null;
    return res.device;
  }
  throw new Error('unreachable');
}

test('Phase 02: exact bill money fixtures (990 zero-tax & 1089 taxed) pass; missing amount blocks print', () => {
  const state = freshState();
  makeUsbBillDevice(state, '1', true);

  // Fixture 1: subtotal 1000 - discount 100 + service 90 + tax 0 = 990 (99000 paisa)
  const billZeroTax = enqueueDurablePrintJob(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    documentType: 'BILL',
    sourceId: 'ORD-990',
    payloadBase64: Buffer.from('BILL ORD-990 TOTAL 990').toString('base64'),
    financialCheck: { totalPaisa: 99000 },
  });
  assert.equal(billZeroTax.ok, true);

  // Fixture 2: positive tax 99 => 1089 (108900 paisa)
  const billTaxed = enqueueDurablePrintJob(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    documentType: 'BILL',
    sourceId: 'ORD-1089',
    payloadBase64: Buffer.from('BILL ORD-1089 TOTAL 1089').toString('base64'),
    financialCheck: { totalPaisa: 108900 },
  });
  assert.equal(billTaxed.ok, true);

  // Missing amount MUST block instead of substituting zero
  const missingTotal = enqueueDurablePrintJob(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    documentType: 'BILL',
    sourceId: 'ORD-MISSING',
    payloadBase64: Buffer.from('BILL ORD-MISSING').toString('base64'),
    financialCheck: { totalPaisa: undefined },
  });
  assert.equal(missingTotal.ok, false);
  if (!missingTotal.ok) {
    assert.equal(missingTotal.error, 'MISSING_REQUIRED_FINANCIAL_FIELD');
  }
});

test('Phase 02: repeated enqueue 20x produces exactly 1 durable job (single-print idempotency)', () => {
  const state = freshState();
  makeUsbBillDevice(state, '1', true);

  let firstId = '';
  for (let i = 0; i < 20; i++) {
    const res = enqueueDurablePrintJob(state, {
      tenantId: TENANT,
      branchId: BRANCH,
      documentType: 'BILL',
      sourceId: 'ORD-IDEM-20',
      sourceRevision: 1,
      payloadBase64: Buffer.from('ESC/POS RECEIPT').toString('base64'),
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      if (i === 0) {
        firstId = res.job.id;
        assert.equal(res.deduplicated, false);
      } else {
        assert.equal(res.job.id, firstId);
        assert.equal(res.deduplicated, true);
      }
    }
  }
  assert.equal(state.jobs.length, 1);
});

test('Phase 02: concurrent Cashier Print Stations — only 1 claims the job; stale lease rejected', () => {
  const state = freshState();
  const usb = makeUsbBillDevice(state, '1', true);

  enqueueDurablePrintJob(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    documentType: 'BILL',
    sourceId: 'ORD-CONC-1',
    payloadBase64: Buffer.from('RECEIPT').toString('base64'),
  });

  const c1 = claimNextPrintJob(state, { branchId: BRANCH, stationId: 'cashier-pc-1', connectedDeviceIds: [usb.id] });
  const c2 = claimNextPrintJob(state, { branchId: BRANCH, stationId: 'cashier-pc-2', connectedDeviceIds: [usb.id] });

  assert.ok(c1.job);
  assert.equal(c2.job, null);
  assert.equal(c1.job!.claimedBy, 'cashier-pc-1');

  // Stale/wrong lease token MUST be rejected
  const badAck = ackDurablePrintJob(state, { jobId: c1.job!.id, leaseToken: 'wrong-lease', stationId: 'cashier-pc-1' });
  assert.equal(badAck.ok, false);
  if (!badAck.ok) assert.equal(badAck.error, 'STALE_LEASE_TOKEN');

  // Valid send-intent + ack succeeds
  const si = recordPrintSendIntent(state, { jobId: c1.job!.id, leaseToken: c1.job!.leaseToken!, stationId: 'cashier-pc-1' });
  assert.equal(si.ok, true);
  const okAck = ackDurablePrintJob(state, { jobId: c1.job!.id, leaseToken: c1.job!.leaseToken!, stationId: 'cashier-pc-1' });
  assert.equal(okAck.ok, true);
  if (okAck.ok) assert.equal(okAck.job.state, 'ACKED');
});

test('Phase 02: offline printer 100 polls burn 0 attempts; reconnect prints automatically', () => {
  const state = freshState();
  const bt = makeBtKotDevice(state, false);

  const enq = enqueueDurablePrintJob(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    documentType: 'KOT',
    sourceId: 'ORD-OFFLINE-1',
    kitchenId: 'bbq',
    payloadBase64: Buffer.from('KOT BBQ').toString('base64'),
  });
  assert.equal(enq.ok, true);
  assert.equal(evaluateDeviceLiveStatus(bt).status, 'NOT_CONNECTED');

  for (let i = 0; i < 100; i++) {
    const claim = claimNextPrintJob(state, { branchId: BRANCH, stationId: 'agent-1', connectedDeviceIds: [] });
    assert.equal(claim.job, null);
    assert.ok(claim.waitingReason);
  }
  assert.equal(state.jobs[0].attempts, 0);
  assert.equal(state.jobs[0].state, 'QUEUED');

  // Reconnect JP80M_A6CF -> immediately claimed on next poll
  bt.transportConnected = true;
  bt.lastHeartbeatAt = new Date().toISOString();
  bt.lastConnectedAt = bt.lastHeartbeatAt;

  const claimAfterReconnect = claimNextPrintJob(state, { branchId: BRANCH, stationId: 'agent-1', connectedDeviceIds: [bt.id] });
  assert.ok(claimAfterReconnect.job);
  assert.equal(claimAfterReconnect.job!.attempts, 1);
  assert.equal(claimAfterReconnect.job!.targetDeviceId, bt.id);
});

test('Phase 02: crash before send retries safely; crash after send becomes UNKNOWN (never auto-reprint)', () => {
  const state = freshState();
  const usb = makeUsbBillDevice(state, '1', true);

  enqueueDurablePrintJob(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    documentType: 'BILL',
    sourceId: 'ORD-CRASH-1',
    payloadBase64: Buffer.from('RECEIPT CRASH').toString('base64'),
  });

  // 1. Crash BEFORE send-intent -> returns to QUEUED
  const c1 = claimNextPrintJob(state, { branchId: BRANCH, stationId: 'stn-1', connectedDeviceIds: [usb.id] });
  assert.ok(c1.job);
  const f1 = failDurablePrintJob(state, {
    jobId: c1.job!.id,
    leaseToken: c1.job!.leaseToken!,
    stationId: 'stn-1',
    error: 'Process crashed before write',
  });
  assert.equal(f1.ok, true);
  if (f1.ok) assert.equal(f1.job.state, 'QUEUED');

  // 2. Claim again, record send-intent, then fail -> UNKNOWN
  const c2 = claimNextPrintJob(state, { branchId: BRANCH, stationId: 'stn-1', connectedDeviceIds: [usb.id] });
  assert.ok(c2.job);
  assert.equal(recordPrintSendIntent(state, { jobId: c2.job!.id, leaseToken: c2.job!.leaseToken!, stationId: 'stn-1' }).ok, true);
  const f2 = failDurablePrintJob(state, {
    jobId: c2.job!.id,
    leaseToken: c2.job!.leaseToken!,
    stationId: 'stn-1',
    error: 'USB cable unplugged mid-write',
  });
  assert.equal(f2.ok, true);
  if (f2.ok) assert.equal(f2.job.state, 'UNKNOWN');

  // UNKNOWN job MUST NOT be auto-claimed
  const c3 = claimNextPrintJob(state, { branchId: BRANCH, stationId: 'stn-1', connectedDeviceIds: [usb.id] });
  assert.equal(c3.job, null);

  // Operator resolves UNKNOWN -> CREATE_REPRINT spawns copyNumber=2
  const resolved = resolveUnknownPrintJob(state, {
    jobId: c2.job!.id,
    resolution: 'CREATE_REPRINT',
    operatorName: 'Manager Ali',
    note: 'Paper jammed halfway',
  });
  assert.equal(resolved.ok, true);
  if (resolved.ok) {
    assert.ok(resolved.reprintJob);
    assert.equal(resolved.reprintJob!.copyNumber, 2);
    assert.equal(resolved.reprintJob!.isReprint, true);
    assert.equal(resolved.reprintJob!.state, 'QUEUED');
  }
});

test('Phase 02: printer fallback default ON, OFF par sakht rule, admin-saved KOT name, WAN 9100 blocked', () => {
  const state = freshState();

  // Admin-saved KOT name is authoritative (owner 2026-12-18): any
  // Bluetooth printer the admin saves for a kitchen may be its KOT printer.
  const badKot = registerPrintDevice(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    stableHardwareId: 'bt-jp80m-02dc',
    displayName: 'Wrong KOT Printer',
    transport: 'BLUETOOTH',
    purpose: 'KOT_KITCHEN',
    bluetoothName: 'JP80M_02DC',
  });
  assert.equal(badKot.ok, true);

  // WAN inbound port-forwarding 9100 must NEVER be allowed
  const badWan = registerPrintDevice(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    stableHardwareId: 'wan-pf-9100',
    displayName: 'Port Forwarded 9100',
    transport: 'WAN_RELAY',
    purpose: 'AUXILIARY',
    wanInboundPortForward: true,
  });
  assert.equal(badWan.ok, false);
  if (!badWan.ok) assert.equal(badWan.error, 'WAN_INBOUND_PORT_FORWARD_FORBIDDEN');

  // USB absent + Bluetooth connected: fallback OFF ho to BILL queued
  // rehta hai (sakht rule); default ON ho to Bluetooth par print hota hai.
  const bt = makeBtKotDevice(state, true, AUTHORIZED_KOT_BLUETOOTH_NAME, '1');
  const lan = registerPrintDevice(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    stableHardwareId: 'lan-192-168-1-50',
    displayName: 'Bar LAN 9100',
    transport: 'LAN_9100',
    purpose: 'AUXILIARY',
    lanHost: '192.168.1.50',
    lanPort: 9100,
  });
  assert.equal(lan.ok, true);
  if (lan.ok) {
    lan.device.transportConnected = true;
    lan.device.lastHeartbeatAt = new Date().toISOString();
  }

  enqueueDurablePrintJob(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    documentType: 'BILL',
    sourceId: 'ORD-NO-USB',
    payloadBase64: Buffer.from('BILL').toString('base64'),
  });
  const billClaimFallbackOff = claimNextPrintJob(state, {
    branchId: BRANCH,
    stationId: 'stn-1',
    connectedDeviceIds: [bt.id, ...(lan.ok ? [lan.device.id] : [])],
    fallbackEnabled: false,
  });
  assert.equal(billClaimFallbackOff.job, null);
  assert.match(billClaimFallbackOff.waitingReason || '', /fallback is OFF/);

  const billClaimFallbackOn = claimNextPrintJob(state, {
    branchId: BRANCH,
    stationId: 'stn-1',
    connectedDeviceIds: [bt.id, ...(lan.ok ? [lan.device.id] : [])],
  });
  assert.ok(billClaimFallbackOn.job);
  assert.equal(billClaimFallbackOn.job!.usedFallback, true);
  assert.ok(billClaimFallbackOn.job!.printedOnPrinterName);

  // Primary USB connected ho to BILL hamesha primary par, fallback par nahi.
  const usb1 = makeUsbBillDevice(state, '1', true);
  const usb2 = makeUsbBillDevice(state, '2', true);
  enqueueDurablePrintJob(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    documentType: 'BILL',
    sourceId: 'ORD-WITH-USB',
    payloadBase64: Buffer.from('BILL').toString('base64'),
  });
  const billClaimWithUsb = claimNextPrintJob(state, {
    branchId: BRANCH,
    stationId: 'stn-1',
    connectedDeviceIds: [bt.id, usb1.id, usb2.id],
  });
  assert.ok(billClaimWithUsb.job);
  assert.equal(billClaimWithUsb.job!.targetDeviceId, usb1.id);
  assert.equal(billClaimWithUsb.job!.usedFallback, false);

  // Stale heartbeat -> NOT_CONNECTED with lastConnectedAt preserved
  const stale = evaluateDeviceLiveStatus(usb1, Date.now() + 120_000);
  assert.equal(stale.status, 'NOT_CONNECTED');
  assert.ok(stale.lastConnectedAt);
  assert.ok(stale.reason && stale.reason.length > 0);
});

test('Phase 02: KOT station split preserves quantities and Urdu labels without inventing totals', () => {
  const splits = splitKotItemsByStation([
    { itemId: 'm1', name: 'Chicken Biryani', urduName: 'چکن بریانی', qty: 2, station: 'Karahi', modifiers: [] },
    { itemId: 'm2', name: 'Mutton Karahi', urduName: 'مٹن کڑاہی', qty: 1, station: 'Karahi', modifiers: [] },
    { itemId: 'm3', name: 'Chicken Tikka', urduName: 'چکن تکہ', qty: 3, station: 'BBQ', modifiers: [] },
  ]);

  assert.equal(splits.length, 2);
  const handi = splits.find((s) => s.kitchenName === 'Karahi');
  const bbq = splits.find((s) => s.kitchenName === 'BBQ');
  assert.ok(handi && bbq);
  assert.equal(handi.items.length, 2);
  assert.equal(handi.items[0].urduName, 'چکن بریانی');
  assert.equal(handi.items[0].qty, 2);
  assert.equal(bbq.items.length, 1);
  assert.equal(bbq.items[0].urduName, 'چکن تکہ');
  assert.equal(bbq.items[0].qty, 3);
  assert.equal('total' in handi, false);
});

test('Phase 02 UI hard-lock: PrintAgentStatusPanel has zero printer-routing dropdowns', () => {
  const uiPath = path.resolve(process.cwd(), 'src/components/PrintAgentStatusPanel.tsx');
  const src = fs.readFileSync(uiPath, 'utf8');
  assert.equal(/<select\b/i.test(src), false, 'PrintAgentStatusPanel must never render a printer-routing <select> dropdown');
});
