import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AUTHORIZED_KOT_BLUETOOTH_NAME,
  createAgentEnrollmentCode,
  enrollAgentStation,
  enqueueDurablePrintJob,
  getTenantPrinterCoreState,
  processAgentHeartbeat,
  resetTenantPrinterCoreState,
} from '../server/services/printer-core-engine.ts';
import { DurableDiskQueue, computeIdempotencyKey, sha256Hex } from '../windows-print-agent/src/disk-queue.ts';
import { LocalLanIntakeServer, signLocalLanRequest } from '../windows-print-agent/src/lan-server.ts';
import { validateAgentPrinterBinding, validateAgentRouteForJob } from '../windows-print-agent/src/routing-policy.ts';
import { PrinterTransportManager, type LowLevelTransportDriver } from '../windows-print-agent/src/transports.ts';
import { CloudRelayAndQueueWorker } from '../windows-print-agent/src/cloud-poller.ts';

const TENANT = 'saray-e-nawab-p03-test';
const BRANCH = 'branch-main';

function mkTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 03: Agent enrollment & heartbeat mirrors JP80M_A6CF Connected / Not connected to web app', () => {
  resetTenantPrinterCoreState(TENANT);
  const state = getTenantPrinterCoreState(TENANT);

  const codeRes = createAgentEnrollmentCode(state, {
    tenantId: TENANT,
    branchId: BRANCH,
    stationName: 'Cashier Counter PC',
    createdBy: 'Owner Tariq',
  });
  const enrolled = enrollAgentStation(state, {
    enrollmentCode: codeRes.code,
    agentVersion: '1.0.0',
    osPlatform: 'win32',
    lanEndpointUrl: 'http://192.168.1.25:18181',
  });
  assert.equal(enrolled.ok, true);
  if (!enrolled.ok) return;

  // Code cannot be reused
  const reuse = enrollAgentStation(state, { enrollmentCode: codeRes.code });
  assert.equal(reuse.ok, false);

  // Connect Bluetooth JP80M_A6CF in agent -> mirrored as CONNECTED in web app
  const hbConnected = processAgentHeartbeat(state, {
    station: enrolled.station,
    devices: [
      {
        stableHardwareId: 'bt-jp80m-a6cf',
        displayName: 'Kitchen Bluetooth JP80M_A6CF',
        transport: 'BLUETOOTH',
        purpose: 'KOT_KITCHEN',
        bluetoothName: AUTHORIZED_KOT_BLUETOOTH_NAME,
        comPort: 'COM6',
        connected: true,
      },
    ],
  });
  assert.equal(hbConnected.mirroredDevices.length, 1);
  assert.equal(hbConnected.mirroredDevices[0].status, 'CONNECTED');
  assert.ok(hbConnected.mirroredDevices[0].lastConnectedAt);

  // Disconnect Bluetooth -> mirrored as NOT_CONNECTED with lastConnectedAt preserved
  const hbDisconnected = processAgentHeartbeat(state, {
    station: enrolled.station,
    devices: [
      {
        stableHardwareId: 'bt-jp80m-a6cf',
        displayName: 'Kitchen Bluetooth JP80M_A6CF',
        transport: 'BLUETOOTH',
        purpose: 'KOT_KITCHEN',
        bluetoothName: AUTHORIZED_KOT_BLUETOOTH_NAME,
        comPort: 'COM6',
        connected: false,
        disconnectReason: 'BLUETOOTH_SLEEP_DROP',
      },
    ],
  });
  assert.equal(hbDisconnected.mirroredDevices[0].status, 'NOT_CONNECTED');
  assert.equal(hbDisconnected.mirroredDevices[0].reason, 'BLUETOOTH_SLEEP_DROP');
  assert.ok(hbDisconnected.mirroredDevices[0].lastConnectedAt);
});

test('Phase 03: Windows agent fallback default ON, OFF par sakht rule, WAN 9100 hamesha band', () => {
  // Admin-saved naam authoritative hai: JP80M_02DC bhi chal sakta hai
  // agar owner ne wahi set kiya (koi cemented/forbidden naam nahi).
  const adminKot = validateAgentPrinterBinding({
    stableHardwareId: 'bt-02dc',
    displayName: 'POS BT',
    transport: 'BLUETOOTH',
    purpose: 'KOT_KITCHEN',
    bluetoothName: 'JP80M_02DC',
  });
  assert.equal(adminKot.ok, true);

  const badWan = validateAgentPrinterBinding({
    stableHardwareId: 'wan-9100',
    displayName: 'Public IP Printer',
    transport: 'LAN_9100',
    purpose: 'AUXILIARY',
    lanHost: '203.0.113.45',
    lanPort: 9100,
  });
  assert.equal(badWan.ok, false);
  if (!badWan.ok) assert.equal(badWan.error, 'WAN_9100_FORBIDDEN');

  const usbBill = {
    stableHardwareId: 'usb-1',
    displayName: 'Cashier USB',
    transport: 'USB' as const,
    purpose: 'BILL_DOCUMENT' as const,
    comPort: 'COM3',
  };
  const btKot = {
    stableHardwareId: 'bt-a6cf',
    displayName: 'Kitchen JP80M_A6CF',
    transport: 'BLUETOOTH' as const,
    purpose: 'KOT_KITCHEN' as const,
    bluetoothName: 'JP80M_A6CF',
    comPort: 'COM6',
  };

  assert.equal(validateAgentRouteForJob('BILL', usbBill).ok, true);
  assert.equal(validateAgentRouteForJob('KOT', btKot).ok, true);
  // Default ON: bill Bluetooth par, KOT USB par — fallback chal sakta hai.
  assert.equal(validateAgentRouteForJob('BILL', btKot).ok, true);
  assert.equal(validateAgentRouteForJob('KOT', usbBill).ok, true);
  // OFF: purana sakht rule.
  assert.equal(validateAgentRouteForJob('BILL', btKot, { fallbackEnabled: false }).ok, false);
  assert.equal(validateAgentRouteForJob('KOT', usbBill, { fallbackEnabled: false }).ok, false);
});

test('Phase 03: Offline LAN intake server prints waiter mobile KOTs with auth + shared cloud reconnect dedupe', async () => {
  const dir = mkTempDir('zb-p03-lan-');
  const queue = new DurableDiskQueue(dir);
  let btOnline = true;
  const physicalWrites: Array<{ hwId: string; text: string }> = [];

  const mockDriver: LowLevelTransportDriver = {
    async probe(printer) {
      if (printer.bluetoothName === 'JP80M_A6CF') {
        return btOnline ? { connected: true } : { connected: false, reason: 'BT_SLEEP' };
      }
      return { connected: false, reason: 'USB_OFFLINE' };
    },
    async write(printer, payload) {
      physicalWrites.push({ hwId: printer.stableHardwareId, text: payload.toString('utf8') });
    },
  };

  const transports = new PrinterTransportManager({ driver: mockDriver });
  assert.equal(
    transports.registerPrinter({
      stableHardwareId: 'bt-jp80m-a6cf',
      displayName: 'Kitchen JP80M_A6CF',
      transport: 'BLUETOOTH',
      purpose: 'KOT_KITCHEN',
      bluetoothName: 'JP80M_A6CF',
      comPort: 'COM6',
    }).ok,
    true
  );
  await transports.probeAll();

  const lanSecret = 'super-secret-lan-key-for-branch-main';

  // Must refuse non-private WAN/wildcard bind host
  assert.throws(
    () =>
      new LocalLanIntakeServer(
        {
          bindHost: '0.0.0.0',
          port: 0,
          tenantId: TENANT,
          branchId: BRANCH,
          stationId: 'stn-1',
          agentVersion: '1.0.0',
          lanSharedSecret: lanSecret,
        },
        queue,
        transports
      ),
    /LAN_BIND_FORBIDDEN/
  );

  const server = new LocalLanIntakeServer(
    {
      bindHost: '127.0.0.1',
      port: 0,
      tenantId: TENANT,
      branchId: BRANCH,
      stationId: 'stn-1',
      agentVersion: '1.0.0',
      lanSharedSecret: lanSecret,
    },
    queue,
    transports
  );
  const bound = await server.start();
  const baseUrl = `http://${bound.host}:${bound.port}`;

  try {
    // 1. Health endpoint
    const healthRes = await fetch(`${baseUrl}/local/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; devices: Array<{ connected: boolean }> };
    assert.equal(health.ok, true);
    assert.equal(health.devices[0].connected, true);

    const kotBytes = Buffer.from('KOT TABLE 5 - 2x چکن بریانی');
    const kotBase64 = kotBytes.toString('base64');
    const idemKey = computeIdempotencyKey({
      tenantId: TENANT,
      branchId: BRANCH,
      documentType: 'KOT',
      sourceId: 'ORD-OFFLINE-WIFI-77',
      sourceRevision: 1,
      kitchenId: 'main-kitchen',
      copyNumber: 1,
    });
    const payloadObj = {
      tenantId: TENANT,
      branchId: BRANCH,
      documentType: 'KOT',
      sourceId: 'ORD-OFFLINE-WIFI-77',
      sourceRevision: 1,
      kitchenId: 'main-kitchen',
      kitchenName: 'Main Kitchen',
      idempotencyKey: idemKey,
      payloadBase64: kotBase64,
      payloadHash: sha256Hex(kotBytes),
    };
    const rawBody = JSON.stringify(payloadObj);

    // 2. Unauthorized request rejected
    const unauth = await fetch(`${baseUrl}/local/print/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: rawBody,
    });
    assert.equal(unauth.status, 401);

    // 3. Valid signed waiter mobile KOT accepted while internet is OFF
    const ts = String(Date.now());
    const nonce = 'nonce-kot-77-a';
    const sig = signLocalLanRequest({ lanSharedSecret: lanSecret, timestamp: ts, nonce, rawBody });
    const accepted = await fetch(`${baseUrl}/local/print/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZillBill-Timestamp': ts,
        'X-ZillBill-Nonce': nonce,
        'X-ZillBill-Signature': sig,
      },
      body: rawBody,
    });
    assert.equal(accepted.status, 202);

    // 4. Replay of exact same nonce rejected (409)
    const replay = await fetch(`${baseUrl}/local/print/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZillBill-Timestamp': ts,
        'X-ZillBill-Nonce': nonce,
        'X-ZillBill-Signature': sig,
      },
      body: rawBody,
    });
    assert.equal(replay.status, 409);

    // 5. Wrong branchId rejected (403)
    const wrongBranchBody = JSON.stringify({ ...payloadObj, branchId: 'branch-other' });
    const wbNonce = 'nonce-wb-1';
    const wbSig = signLocalLanRequest({ lanSharedSecret: lanSecret, timestamp: ts, nonce: wbNonce, rawBody: wrongBranchBody });
    const wbRes = await fetch(`${baseUrl}/local/print/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZillBill-Timestamp': ts,
        'X-ZillBill-Nonce': wbNonce,
        'X-ZillBill-Signature': wbSig,
      },
      body: wrongBranchBody,
    });
    assert.equal(wbRes.status, 403);

    // 6. Drain local disk queue while internet is OFF -> prints ONCE to JP80M_A6CF
    let cloudAckCalls = 0;
    const worker = new CloudRelayAndQueueWorker(
      {
        cloudBaseUrl: 'https://cloud.invalid',
        tenantId: TENANT,
        branchId: BRANCH,
        stationId: 'stn-1',
        agentToken: 'tok-1',
        agentVersion: '1.0.0',
        fetchImpl: (async (url: string | URL | Request) => {
          const u = String(url);
          if (u.endsWith('/jobs/claim')) {
            // Simulate cloud reconnecting and delivering the SAME KOT with the SAME idempotencyKey
            return new Response(
              JSON.stringify({
                job: {
                  id: 'cloud-job-77',
                  tenantId: TENANT,
                  branchId: BRANCH,
                  documentType: 'KOT',
                  sourceId: 'ORD-OFFLINE-WIFI-77',
                  sourceRevision: 1,
                  kitchenId: 'main-kitchen',
                  idempotencyKey: idemKey,
                  payloadBase64: kotBase64,
                  copyNumber: 1,
                  leaseToken: 'lease-cloud-77',
                },
              }),
              { status: 200 }
            );
          }
          if (u.endsWith('/ack')) {
            cloudAckCalls += 1;
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as typeof fetch,
      },
      queue,
      transports
    );

    const drained = await worker.drainDiskQueue();
    assert.equal(drained.printed, 1);
    assert.equal(physicalWrites.length, 1);

    // 7. Internet reconnects and cloud tries to send the SAME KOT -> deduped & acked WITHOUT printing a 2nd time!
    const polled = await worker.pollCloudOnce();
    assert.equal(polled.claimed, true);
    assert.equal(polled.deduplicated, true);
    assert.equal(cloudAckCalls, 1);
    const drainedAgain = await worker.drainDiskQueue();
    assert.equal(drainedAgain.printed, 0);
    assert.equal(physicalWrites.length, 1);

    // 8. Simulate Windows sleep/Bluetooth drop & auto-reconnect via notifySystemResume
    btOnline = false;
    await transports.probeAll();
    assert.equal(transports.getStatuses()[0].connected, false);
    btOnline = true;
    await transports.notifySystemResume();
    assert.equal(transports.getStatuses()[0].connected, true);
  } finally {
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 03: Disk queue crash recovery (pre-send -> QUEUED, post-send -> UNKNOWN) & ENOSPC protection', () => {
  const dir = mkTempDir('zb-p03-disk-');
  try {
    const q1 = new DurableDiskQueue(dir);
    const jA = q1.enqueue({
      tenantId: TENANT,
      branchId: BRANCH,
      origin: 'CLOUD',
      documentType: 'KOT',
      sourceId: 'ORD-CRASH-PRE',
      payloadBase64: Buffer.from('KOT-PRE').toString('base64'),
    });
    const jB = q1.enqueue({
      tenantId: TENANT,
      branchId: BRANCH,
      origin: 'CLOUD',
      documentType: 'KOT',
      sourceId: 'ORD-CRASH-POST',
      payloadBase64: Buffer.from('KOT-POST').toString('base64'),
    });
    assert.equal(jA.ok && jB.ok, true);
    if (!jA.ok || !jB.ok) return;

    // jA crashed BEFORE sendIntent; jB crashed AFTER sendIntent
    q1.markSending(jA.job.id);
    q1.markSending(jB.job.id);
    q1.markSendIntent(jB.job.id);

    // Simulate process restart by instantiating fresh DurableDiskQueue from same dir
    const q2 = new DurableDiskQueue(dir);
    const afterA = q2.listJobs().find((j) => j.id === jA.job.id);
    const afterB = q2.listJobs().find((j) => j.id === jB.job.id);
    assert.equal(afterA?.state, 'QUEUED');
    assert.equal(afterB?.state, 'UNKNOWN');

    // Simulate disk-full cap
    const qSmall = new DurableDiskQueue(dir, { maxDiskBytes: 100 });
    const fullRes = qSmall.enqueue({
      tenantId: TENANT,
      branchId: BRANCH,
      origin: 'LOCAL_LAN',
      documentType: 'KOT',
      sourceId: 'ORD-DISK-FULL',
      payloadBase64: Buffer.from('X'.repeat(500)).toString('base64'),
    });
    assert.equal(fullRes.ok, false);
    if (!fullRes.ok) assert.equal(fullRes.error, 'DISK_FULL');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 03: Publisher metadata (Rektrs (Private) Limited) and honest Smart App Control docs verified', () => {
  const root = path.resolve(process.cwd(), 'windows-print-agent');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, string>;
  const iss = fs.readFileSync(path.join(root, 'installer/zillbill-print-agent.iss'), 'utf8');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

  assert.equal(pkg.publisher, 'Rektrs (Private) Limited');
  assert.equal(pkg.companyName, 'Rektrs (Private) Limited');
  assert.match(iss, /Rektrs \(Private\) Limited/);
  assert.match(iss, /profile=private/i);
  assert.match(iss, /CurrentVersion\\Run/);
  assert.match(readme, /Rektrs \(Private\) Limited/);
  assert.match(readme, /Smart App Control/i);
  assert.match(readme, /unsigned.*will be blocked/i);
});
