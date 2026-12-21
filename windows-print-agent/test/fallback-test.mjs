/**
 * Printer Fallback v1.2.1 tests: test transport driver, real routing,
 * queue and cloud-drain code from dist/.
 *
 *   npm run build && npm run test:fallback
 *
 * Proves (requirement dated 2026-12-18):
 * - owner slot first; Bill falls back to Bluetooth, KOT falls back to USB
 * - fallback OFF: job waits, nothing prints on another printer
 * - NOT_SENT write failure (nothing printed) -> fallback prints once
 * - UNKNOWN/partial write -> NO full reprint on another printer
 * - kitchen-named KOT prefers its kitchen slot, then other kitchen, then Bill
 * - same device on two slots is not its own fallback
 * - disk queue records printed printer + FALLBACK; NOT_SENT requeues,
 *   UNKNOWN stays UNKNOWN
 * - cloud drain end-to-end: fallback ACK + log, UNKNOWN not resent
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrinterTransportManager, PrintWriteError } from '../dist/transports.js';
import { isPrivateIpv4Address, validateAgentPrinterBinding, describePrinter, duplicateDeviceWarnings } from '../dist/routing-policy.js';
import { DurableDiskQueue } from '../dist/disk-queue.js';
import { CloudRelayAndQueueWorker } from '../dist/cloud-poller.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) {
    console.error(`FAIL ${checks}: ${label} ${extra}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  console.log(`ok ${checks} - ${label}`);
}

const BILL_USB = {
  stableHardwareId: 'slot-bill', displayName: 'Bill Printer', transport: 'COM',
  purpose: 'BILL_DOCUMENT', slot: 'BILL', enabled: true, comPort: 'COM3',
};
const KOT1_BT = {
  stableHardwareId: 'slot-kot1', displayName: 'Kitchen 1 KOT Printer', transport: 'BLUETOOTH',
  purpose: 'KOT_KITCHEN_1', slot: 'KOT1', enabled: true, bluetoothName: 'JP80M_A6CF',
  comPort: 'COM5', kitchenName: 'Kitchen 1',
};
const KOT2_BT = {
  stableHardwareId: 'slot-kot2', displayName: 'Kitchen 2 KOT Printer', transport: 'BLUETOOTH',
  purpose: 'KOT_KITCHEN_2', slot: 'KOT2', enabled: true, bluetoothName: 'JP80M_K2',
  comPort: 'COM6', kitchenName: 'Kitchen 2',
};

/** Test driver: connected set and per-slot write behaviour; records
 *  deliveries. */
function fakeDriver({ connected = [], writeBehaviour = {} } = {}) {
  const delivered = []; // {slot, bytes}
  const attempts = [];
  return {
    delivered,
    attempts,
    async probe(printer) {
      return connected.includes(printer.slot)
        ? { connected: true }
        : { connected: false, reason: `PORT_UNAVAILABLE:${printer.comPort}` };
    },
    async write(printer, payload) {
      attempts.push(printer.slot);
      const behaviour = writeBehaviour[printer.slot] || 'ok';
      if (behaviour === 'not-sent') {
        const err = new Error(`ENOENT: no such device ${printer.comPort}`);
        err.code = 'ENOENT';
        throw err;
      }
      if (behaviour === 'unknown') {
        delivered.push({ slot: printer.slot, bytes: payload.length, partial: true });
        throw new PrintWriteError('COM_WRITE_FAILED', 'COM_WRITE_FAILED: partial', 'UNKNOWN');
      }
      delivered.push({ slot: printer.slot, bytes: payload.length });
    },
  };
}

async function manager(driver, { fallbackEnabled = true, printers = [BILL_USB, KOT1_BT, KOT2_BT] } = {}) {
  const m = new PrinterTransportManager({ driver, fallbackEnabled });
  for (const p of printers) {
    const reg = m.registerPrinter({ ...p });
    if (!reg.ok) throw new Error(`register ${p.slot}: ${reg.message}`);
  }
  await m.probeAll();
  return m;
}

const payload = Buffer.from('TEST PAYLOAD\n');

/* 1. Owner slot connected -> prints there, no fallback, other untouched */
{
  const driver = fakeDriver({ connected: ['BILL', 'KOT1'] });
  const m = await manager(driver);
  const r = await m.printWithFallback('BILL', payload);
  ok(r.slot === 'BILL' && r.fallbackUsed === false && driver.delivered.length === 1
    && driver.delivered[0].slot === 'BILL', 'Bill owner slot (USB) connected: wahi print, fallback nahi');
  const r2 = await m.printWithFallback('KOT', payload, { kitchenName: 'Kitchen 1' });
  ok(r2.slot === 'KOT1' && r2.fallbackUsed === false, 'KOT owner slot (Bluetooth) connected: wahi print');
}

/* 2. Bill USB off -> Bill prints on Bluetooth KOT printer (FALLBACK) */
{
  const driver = fakeDriver({ connected: ['KOT1'] });
  const m = await manager(driver);
  const r = await m.printWithFallback('BILL', payload);
  ok(r.slot === 'KOT1' && r.fallbackUsed === true && r.preferredSlot === 'BILL'
    && r.printerLabel.includes('Bluetooth') && driver.delivered.length === 1,
    'Bill USB band: Bill Bluetooth printer par FALLBACK print', JSON.stringify(r));
  ok(r.unavailable.some((u) => u.slot === 'BILL'), 'fallback wajah record: Bill slot unavailable');
}

/* 3. KOT Bluetooth off -> KOT prints on USB Bill printer (FALLBACK) */
{
  const driver = fakeDriver({ connected: ['BILL'] });
  const m = await manager(driver);
  const r = await m.printWithFallback('KOT', payload, { kitchenName: 'Kitchen 1' });
  ok(r.slot === 'BILL' && r.fallbackUsed === true && r.preferredSlot === 'KOT1'
    && r.printerLabel.includes('USB'), 'KOT Bluetooth band: KOT USB printer par FALLBACK print');
}

/* 4. Kitchen 2 KOT: KOT2 first, then KOT1, then Bill */
{
  const driver = fakeDriver({ connected: ['BILL', 'KOT1'] });
  const m = await manager(driver);
  const route = m.resolvePrintRoute('KOT', undefined, 'Kitchen 2');
  ok(route.preferredSlot === 'KOT2' && route.candidates.map((c) => c.slot).join(',') === 'KOT1,BILL',
    'Kitchen 2 band: fallback tartib KOT1 phir Bill', JSON.stringify(route.candidates.map((c) => c.slot)));
  const r = await m.printWithFallback('KOT', payload, { kitchenName: 'Kitchen 2' });
  ok(r.slot === 'KOT1' && r.fallbackUsed === true, 'Kitchen 2 KOT, Kitchen 1 printer par fallback');
}

/* 5. Fallback OFF: owner slot down -> nothing prints elsewhere */
{
  const driver = fakeDriver({ connected: ['KOT1'] });
  const m = await manager(driver, { fallbackEnabled: false });
  let err = null;
  try { await m.printWithFallback('BILL', payload); } catch (e) { err = e; }
  ok(err instanceof PrintWriteError && err.outcome === 'NOT_SENT' && driver.delivered.length === 0
    && driver.attempts.length === 0, 'Fallback OFF: Bill band to KOT printer par print NAHI, job queue mein');
  ok(m.findConnectedAuthorizedPrinter('BILL') === null, 'Fallback OFF: findConnectedAuthorizedPrinter null');
}

/* 6. Owner slot looks connected but write cannot open (NOT_SENT) -> fallback once */
{
  const driver = fakeDriver({ connected: ['BILL', 'KOT1'], writeBehaviour: { BILL: 'not-sent' } });
  const m = await manager(driver);
  const r = await m.printWithFallback('BILL', payload);
  ok(r.slot === 'KOT1' && r.fallbackUsed === true && driver.delivered.length === 1
    && r.attempts.length === 2 && r.attempts[0].outcome === 'NOT_SENT'
    && r.attempts[1].outcome === 'PRINTED',
    'Bill port khula nahi (NOT_SENT): fallback par ek hi full print, duplicate nahi');
}

/* 7. Partial/UNKNOWN write -> NO full reprint on another printer */
{
  const driver = fakeDriver({ connected: ['BILL', 'KOT1'], writeBehaviour: { BILL: 'unknown' } });
  const m = await manager(driver);
  let err = null;
  try { await m.printWithFallback('BILL', payload); } catch (e) { err = e; }
  ok(err instanceof PrintWriteError && err.outcome === 'UNKNOWN'
    && driver.attempts.join(',') === 'BILL' && driver.delivered.length === 1,
    'Aadha print/UNKNOWN: doosre printer par dobara poora NAHI bheja (duplicate rok)');
}

/* 8. Every printer NOT_SENT -> error NOT_SENT, nothing delivered, safe retry */
{
  const driver = fakeDriver({
    connected: ['BILL', 'KOT1'],
    writeBehaviour: { BILL: 'not-sent', KOT1: 'not-sent' },
  });
  const m = await manager(driver);
  let err = null;
  try { await m.printWithFallback('BILL', payload); } catch (e) { err = e; }
  ok(err?.outcome === 'NOT_SENT' && driver.delivered.length === 0 && err.attempts.length === 2,
    'Sab NOT_SENT: kuch print nahi, job dobara try ke liye mehfooz');
}

/* 9. Same physical device on Bill+KOT1 slots is not its own fallback */
{
  const sameDeviceKot = { ...KOT1_BT, transport: 'COM', bluetoothName: '', comPort: 'COM3' };
  const driver = fakeDriver({ connected: ['BILL', 'KOT1'] });
  const m = await manager(driver, { printers: [BILL_USB, sameDeviceKot] });
  const route = m.resolvePrintRoute('BILL');
  ok(route.candidates.length === 1 && route.candidates[0].slot === 'BILL',
    'Ek hi device do slots par: fallback candidate duplicate nahi banta');
}

/* 10. Slot turned OFF by owner -> fallback still applies; test-print style preferred slot */
{
  const driver = fakeDriver({ connected: ['KOT1'] });
  const m = await manager(driver, {
    printers: [{ ...BILL_USB, enabled: false }, KOT1_BT],
  });
  const r = await m.printWithFallback('DOCUMENT', payload, { preferredSlot: 'BILL' });
  ok(r.slot === 'KOT1' && r.fallbackUsed === true, 'Bill slot OFF: test print/document fallback par gaya');
}

/* 11. Disk queue outcome recording */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-fallback-queue-'));
  const q = new DurableDiskQueue(dir);
  const enq = q.enqueue({
    tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'KOT',
    sourceId: 'order-1', payloadBase64: payload.toString('base64'),
  });
  q.markSending(enq.job.id);
  q.markSendIntent(enq.job.id);
  q.markAcked(enq.job.id, {
    preferredSlot: 'KOT1', printedSlot: 'BILL',
    printedPrinter: 'Bill Printer (USB COM3)', fallbackUsed: true,
    printAttempts: [{ slot: 'BILL', printerLabel: 'Bill Printer (USB COM3)', isFallback: true, outcome: 'PRINTED', at: new Date().toISOString() }],
  });
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'print-queue-state.json'), 'utf8')).jobs[0];
  ok(saved.state === 'ACKED' && saved.printedSlot === 'BILL' && saved.fallbackUsed === true
    && saved.preferredSlot === 'KOT1', 'Job record disk par: printed printer + FALLBACK save');

  const enq2 = q.enqueue({
    tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL',
    sourceId: 'order-2', payloadBase64: payload.toString('base64'),
  });
  q.markSending(enq2.job.id);
  q.markSendIntent(enq2.job.id);
  const requeued = q.markFailedOrUnknown(enq2.job.id, 'no printer', { outcome: 'NOT_SENT', retryBackoffMs: 0 });
  ok(requeued.state === 'QUEUED' && !requeued.sendIntentAt && q.getQueuedJobs().some((j) => j.id === enq2.job.id),
    'NOT_SENT job wapas QUEUED (send intent saaf, restart par UNKNOWN nahi)');
  q.markSending(enq2.job.id);
  q.markSendIntent(enq2.job.id);
  const unknown = q.markFailedOrUnknown(enq2.job.id, 'partial', { outcome: 'UNKNOWN' });
  ok(unknown.state === 'UNKNOWN' && !q.getQueuedJobs().some((j) => j.id === enq2.job.id),
    'UNKNOWN job dobara queue mein nahi aata (auto-reprint band)');
}

/* 12. Cloud drain end-to-end: Edge/cloud KOT falls back to USB, ACK + log */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-fallback-drain-'));
  const q = new DurableDiskQueue(dir);
  const driver = fakeDriver({ connected: ['BILL'] }); // KOT Bluetooth unavailable; USB available
  const m = await manager(driver);
  const logs = [];
  const cloudCalls = [];
  const worker = new CloudRelayAndQueueWorker(
    {
      cloudBaseUrl: 'http://cloud.test', tenantId: 't', branchId: 'b', stationId: 's',
      agentToken: 'x', agentVersion: '1.2.1', log: (msg) => logs.push(msg),
      fetchImpl: async (url, opts) => {
        cloudCalls.push({ url: String(url), body: JSON.parse(opts.body || '{}') });
        return { ok: true, status: 200, json: async () => ({}) };
      },
    },
    q, m
  );
  const enq = q.enqueue({
    cloudJobId: 'cj-1', cloudLeaseToken: 'lease-1', tenantId: 't', branchId: 'b',
    origin: 'CLOUD', documentType: 'KOT', sourceId: 'order-9', kitchenName: 'Kitchen 1',
    payloadBase64: payload.toString('base64'),
  });
  const drained = await worker.drainDiskQueue();
  const job = q.listJobs().find((j) => j.id === enq.job.id);
  ok(drained.printed === 1 && job.state === 'ACKED' && job.printedSlot === 'BILL'
    && job.fallbackUsed === true && job.preferredSlot === 'KOT1',
    'Cloud KOT job USB par FALLBACK print + job record', JSON.stringify(job));
  ok(logs.some((l) => l.includes('FALLBACK') && l.includes('Bill Printer')),
    'Log mein saaf FALLBACK + printer naam', logs.join(' | '));
  const ack = cloudCalls.find((c) => c.url.endsWith('/ack'));
  ok(!!ack && ack.body.fallbackUsed === true && ack.body.printedSlot === 'BILL',
    'Cloud ACK mein fallbackUsed + printedSlot gaya');
}

/* 13. Cloud drain UNKNOWN: no fallback reprint, job UNKNOWN, cloud fail uncertain */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-fallback-unknown-'));
  const q = new DurableDiskQueue(dir);
  const driver = fakeDriver({ connected: ['BILL', 'KOT1'], writeBehaviour: { KOT1: 'unknown' } });
  const m = await manager(driver);
  const logs = [];
  const cloudCalls = [];
  const worker = new CloudRelayAndQueueWorker(
    {
      cloudBaseUrl: 'http://cloud.test', tenantId: 't', branchId: 'b', stationId: 's',
      agentToken: 'x', agentVersion: '1.2.1', log: (msg) => logs.push(msg),
      fetchImpl: async (url, opts) => {
        cloudCalls.push({ url: String(url), body: JSON.parse(opts.body || '{}') });
        return { ok: true, status: 200, json: async () => ({}) };
      },
    },
    q, m
  );
  const enq = q.enqueue({
    cloudJobId: 'cj-2', cloudLeaseToken: 'lease-2', tenantId: 't', branchId: 'b',
    origin: 'LOCAL_LAN', documentType: 'KOT', sourceId: 'edge-order-1', kitchenName: 'Kitchen 1',
    payloadBase64: payload.toString('base64'),
  });
  const drained = await worker.drainDiskQueue();
  const job = q.listJobs().find((j) => j.id === enq.job.id);
  ok(drained.printed === 0 && job.state === 'UNKNOWN' && driver.attempts.join(',') === 'KOT1',
    'Edge/LAN KOT aadha print: USB par dobara NAHI, job UNKNOWN');
  ok(logs.some((l) => l.includes('UNKNOWN') && l.includes('NOT resent')),
    'Log mein UNKNOWN + dobara nahi bheja saaf likha');
}

/* 14. Fallback printer stale-disconnected at resolve, revealed by re-probe after NOT_SENT */
{
  let kotConnected = false;
  const delivered = [];
  const driver = {
    delivered,
    async probe(printer) {
      const on = printer.slot === 'BILL' || (printer.slot === 'KOT1' && kotConnected);
      return on ? { connected: true } : { connected: false, reason: 'PORT_UNAVAILABLE' };
    },
    async write(printer, payload) {
      if (printer.slot === 'BILL') {
        kotConnected = true; // Bluetooth printer is available again
        const err = new Error('ENOENT: COM3 gone'); err.code = 'ENOENT'; throw err;
      }
      delivered.push(printer.slot);
    },
  };
  const m = await manager(driver);
  const r = await m.printWithFallback('BILL', payload);
  ok(r.slot === 'KOT1' && r.fallbackUsed === true && delivered.join(',') === 'KOT1',
    'Fallback printer pehle stale-off tha, re-probe ke baad wahi print hua');
}

/* 15. KOT kitchen name matches no slot: it prints, marked FALLBACK. */
{
  const driver = fakeDriver({ connected: ['KOT1'] });
  const m = await manager(driver);
  const r = await m.printWithFallback('KOT', payload, { kitchenName: 'Tandoor' });
  ok(r.slot === 'KOT1' && r.fallbackUsed === true,
    'Kitchen name unmatched KOT: print hua, FALLBACK saaf mark (normal route ka jhoota dawa nahi)');
  const offDriver = fakeDriver({ connected: ['KOT1'] });
  const mOff = await manager(offDriver, { fallbackEnabled: false });
  let err = null;
  try { await mOff.printWithFallback('KOT', payload, { kitchenName: 'Tandoor' }); } catch (e) { err = e; }
  ok(err?.outcome === 'NOT_SENT' && offDriver.delivered.length === 0,
    'Fallback OFF + kitchen unmatched: KOT queue mein, galat kitchen mein print nahi');
}


/* 16. v1.4.3 regression: with Fallback OFF the reason is recorded,
   and the LAN private-IP guard rejects hex and leading-zero forms. */
{
  const driver = fakeDriver({ connected: ['KOT1'] });
  const m = await manager(driver, { fallbackEnabled: false });
  const route = m.resolvePrintRoute('BILL');
  ok(route.unavailable.some((u) => u.slot === 'KOT1' && u.reason === 'FALLBACK_OFF'),
    'Fallback OFF: candidate khamoshi se gayab nahi, wajah record');
  ok(isPrivateIpv4Address('192.168.1.60') && isPrivateIpv4Address('10.0.0.5')
    && !isPrivateIpv4Address('8.8.8.8') && !isPrivateIpv4Address('0xC0.168.1.1')
    && !isPrivateIpv4Address('192.168.001.1') && !isPrivateIpv4Address('192.168.1.999'),
    'LAN 9100 sirf asal private decimal IP par');
}


/* 17. Disk queue claim/lease/receipt state machine (Phase 1-2 lane A):
   only the claim holder records intent/receipt/failure, terminal
   receipts never flip back, UNKNOWN needs operator confirmation. */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-queue-claim-'));
  const q = new DurableDiskQueue(dir);
  const enq = q.enqueue({
    tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL',
    sourceId: 'claim-1', payloadBase64: payload.toString('base64'),
  });
  ok(q.markAcked(enq.job.id, {}) === null && q.listJobs()[0].state === 'QUEUED',
    'QUEUED job seedha ACKED nahi ho sakta (jhooti receipt nahi)');
  ok(q.markFailedOrUnknown(enq.job.id, 'x', { outcome: 'NOT_SENT' }) === null,
    'QUEUED job bina claim fail/requeue nahi hota');
  const claim = q.markSending(enq.job.id);
  ok(!!claim.claimToken && Date.parse(claim.leaseExpiresAt) > Date.now(),
    'markSending claim token + lease deta hai');
  ok(q.markSending(enq.job.id) === null, 'doosra drain wahi job claim nahi kar sakta');
  ok(q.markSendIntent(enq.job.id, 'wrong-token') === null
    && q.markAcked(enq.job.id, { claimToken: 'wrong-token' }) === null,
    'ghalat claim token wala stale worker intent/receipt nahi likh sakta');
  q.markSendIntent(enq.job.id, claim.claimToken);
  const acked = q.markAcked(enq.job.id, {
    claimToken: claim.claimToken, printedSlot: 'BILL',
    printedPrinter: 'Bill Printer (Bluetooth JP80M MAC AABBCCDDEE01 COM5)',
    printedDeviceKey: 'BT:AABBCCDDEE01', printedBluetoothAddress: 'AABBCCDDEE01',
  });
  ok(acked.state === 'ACKED' && acked.printedDeviceKey === 'BT:AABBCCDDEE01' && !acked.claimToken,
    'receipt MAC identity ke sath record, claim saaf');
  ok(q.markFailedOrUnknown(enq.job.id, 'late', { outcome: 'NOT_SENT' }) === null
    && q.listJobs()[0].state === 'ACKED',
    'ACKED receipt late failure se wapas QUEUED nahi hota (duplicate print rok)');
  ok(q.markAcked(enq.job.id, {}).state === 'ACKED', 'ACKED dobara ack idempotent');

  const enq2 = q.enqueue({
    tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'KOT',
    sourceId: 'claim-2', payloadBase64: payload.toString('base64'),
  });
  const claim2 = q.markSending(enq2.job.id);
  q.markSendIntent(enq2.job.id, claim2.claimToken);
  q.markFailedOrUnknown(enq2.job.id, 'partial', { outcome: 'UNKNOWN', claimToken: claim2.claimToken });
  ok(q.markAcked(enq2.job.id, {}) === null && q.listJobs().find((j) => j.id === enq2.job.id).state === 'UNKNOWN',
    'UNKNOWN bina operator confirmation ACKED nahi hota');
  ok(q.markAcked(enq2.job.id, { operatorConfirmed: true }).state === 'ACKED',
    'operator paper confirm kare to UNKNOWN receipt ban sakta hai');
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 18. Lease expiry recovery + poison-job cap + intake validation. */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-queue-lease-'));
  const q = new DurableDiskQueue(dir, { maxAttempts: 3, maxPayloadBytes: 64 });
  const a = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'lease-a', payloadBase64: payload.toString('base64') });
  q.markSending(a.job.id);
  q.listJobs().find((j) => j.id === a.job.id).leaseExpiresAt = new Date(Date.now() - 1000).toISOString();
  ok(q.getQueuedJobs().some((j) => j.id === a.job.id),
    'lease expire + send intent nahi: job wapas QUEUED (restart ka intezar nahi)');
  const claimA = q.markSending(a.job.id);
  q.markSendIntent(a.job.id, claimA.claimToken);
  q.listJobs().find((j) => j.id === a.job.id).leaseExpiresAt = new Date(Date.now() - 1000).toISOString();
  ok(q.recoverExpiredLeases() === 1
    && q.listJobs().find((j) => j.id === a.job.id).state === 'UNKNOWN'
    && !q.getQueuedJobs().some((j) => j.id === a.job.id),
    'lease expire + send intent tha: UNKNOWN, auto-reprint nahi');

  const poison = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'poison', payloadBase64: payload.toString('base64') });
  let last = null;
  for (let i = 0; i < 3; i++) {
    const c = q.markSending(poison.job.id, { force: true });
    last = q.markFailedOrUnknown(poison.job.id, 'port busy', { outcome: 'NOT_SENT', retryBackoffMs: 0, claimToken: c.claimToken });
  }
  ok(last.state === 'FAILED' && /MAX_ATTEMPTS/.test(last.lastError)
    && !q.getQueuedJobs().some((j) => j.id === poison.job.id),
    'poison job attempt cap par terminal FAILED, hamesha retry nahi');

  ok(q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'bad1', payloadBase64: '' }).error === 'INVALID_PAYLOAD',
    'khali payload intake par reject');
  ok(q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'bad2', payloadBase64: '!!!not-base64!!!' }).error === 'INVALID_PAYLOAD',
    'ghalat base64 intake par reject');
  ok(q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'bad3', payloadBase64: Buffer.alloc(100).toString('base64') }).error === 'PAYLOAD_TOO_LARGE',
    'bara payload intake par reject (queue cap poison nahi)');
  ok(q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'NOPE', sourceId: 'bad4', payloadBase64: payload.toString('base64') }).error === 'INVALID_JOB',
    'unknown document type intake par reject');
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 19. Retention: tombstone dedupe after prune, maxJobs bound,
   backup-snapshot recovery, malformed record drop. */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-queue-retention-'));
  const q = new DurableDiskQueue(dir, { maxJobs: 2 });
  const a = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'ret-a', idempotencyKey: 'ret-a', payloadBase64: payload.toString('base64') });
  const b = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'ret-b', payloadBase64: payload.toString('base64') });
  ok(q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'ret-c', payloadBase64: payload.toString('base64') }).error === 'QUEUE_FULL',
    'queue full of live jobs: intake saaf QUEUE_FULL, unbounded growth nahi');
  const claimA = q.markSending(a.job.id);
  q.markAcked(a.job.id, { claimToken: claimA.claimToken, printedSlot: 'BILL', printedDeviceKey: 'BT:AABBCCDDEE01' });
  const c = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'ret-c', payloadBase64: payload.toString('base64') });
  ok(c.ok && q.listJobs().length === 2 && q.listTombstones().length === 1,
    'maxJobs par purana ACKED tombstone chhor kar prune hota hai');
  const again = q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'ret-a', idempotencyKey: 'ret-a', payloadBase64: payload.toString('base64') });
  ok(again.ok && again.deduplicated && again.job.state === 'ACKED' && q.listJobs().length === 2,
    'prune ke baad bhi wahi job dobara print nahi hota (tombstone dedupe)');
  ok(q.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'ret-a', idempotencyKey: 'ret-a', payloadBase64: Buffer.from('OTHER').toString('base64') }).error === 'IDEMPOTENCY_PAYLOAD_MISMATCH',
    'tombstone par alag payload bhi saaf mismatch error');
  ok(b.ok, 'retention test setup job b queued raha');
  fs.rmSync(dir, { recursive: true, force: true });

  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-queue-backup-'));
  const q2 = new DurableDiskQueue(dir2);
  q2.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'bak-a', payloadBase64: payload.toString('base64') });
  q2.enqueue({ tenantId: 't', branchId: 'b', origin: 'CLOUD', documentType: 'BILL', sourceId: 'bak-b', payloadBase64: payload.toString('base64') });
  fs.writeFileSync(path.join(dir2, 'print-queue-state.json'), '{corrupt-main');
  const recovered = new DurableDiskQueue(dir2);
  ok(recovered.recovery.source === 'backup'
    && recovered.listJobs().map((j) => j.sourceId).join(',') === 'bak-a'
    && fs.readdirSync(dir2).some((f) => f.includes('corrupt-')),
    'main corrupt: .bak snapshot se recovery, khali queue se dedupe nahi khoya');
  fs.rmSync(dir2, { recursive: true, force: true });

  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-queue-malformed-'));
  fs.writeFileSync(path.join(dir3, 'print-queue-state.json'), JSON.stringify({
    version: 1, savedAt: new Date().toISOString(),
    jobs: [
      { id: 'lj-good', idempotencyKey: 'k-good', payloadBase64: payload.toString('base64'), payloadHash: 'x', state: 'QUEUED' },
      { id: '', state: 'QUEUED' },
      { id: 'lj-bad', idempotencyKey: 'k-bad', payloadBase64: payload.toString('base64'), payloadHash: 'y', state: 'WEDGED' },
    ],
  }));
  const q3 = new DurableDiskQueue(dir3);
  ok(q3.listJobs().length === 1 && q3.recovery.droppedMalformedJobs === 2,
    'malformed job records drop + count, queue wedge nahi hoti');
  fs.rmSync(dir3, { recursive: true, force: true });
}

/* 20. Routing identity/endpoint validation + audit identity. */
{
  const badMac = { ...KOT1_BT, bluetoothAddress: 'ZZZ-not-a-mac' };
  ok(validateAgentPrinterBinding(badMac).error === 'BLUETOOTH_ADDRESS_INVALID',
    'ghalat Bluetooth MAC chup chaap ignore nahi, saaf error (COM identity par girna band)');
  ok(!validateAgentPrinterBinding({ ...BILL_USB, comPort: 'COM0' }).ok
    && !validateAgentPrinterBinding({ ...BILL_USB, comPort: 'COM999' }).ok
    && validateAgentPrinterBinding({ ...BILL_USB, comPort: 'COM256' }).ok,
    'COM port range validate (COM0/COM999 reject)');
  ok(!validateAgentPrinterBinding({ ...BILL_USB, transport: 'SERIAL' }).ok
    && !validateAgentPrinterBinding({ ...BILL_USB, stableHardwareId: '' }).ok,
    'unknown transport / khali identity reject');
  const billMac = { ...BILL_USB, transport: 'BLUETOOTH', bluetoothName: 'JP80M', bluetoothAddress: 'AABBCCDDEE01', comPort: 'COM5' };
  const kotMacSamePort = { ...KOT1_BT, bluetoothName: 'JP80M', bluetoothAddress: 'AABBCCDDEE02', comPort: 'COM5' };
  ok(duplicateDeviceWarnings([billMac, kotMacSamePort]).some((w) => /same connection/.test(w)),
    'alag MAC lekin ek hi COM endpoint: save par warning');
  ok(describePrinter(billMac).includes('MAC AABBCCDDEE01'),
    'audit label mein Bluetooth MAC identity shamil');

  const driver = fakeDriver({ connected: ['BILL', 'KOT1'] });
  const m = await manager(driver, { printers: [billMac, kotMacSamePort] });
  const route = m.resolvePrintRoute('BILL');
  ok(route.candidates.length === 1
    && route.unavailable.some((u) => u.slot === 'KOT1' && u.reason === 'SAME_ENDPOINT_AS_EARLIER_SLOT'),
    'ek endpoint doosra slot fallback nahi banta (record jhoota printer nahi dikhata)');
  const r = await m.printWithFallback('BILL', payload);
  ok(r.printedDeviceKey === 'BT:AABBCCDDEE01'
    && r.attempts[0].deviceKey === 'BT:AABBCCDDEE01'
    && r.attempts[0].endpointKey === 'COM:COM5'
    && r.printerLabel.includes('MAC AABBCCDDEE01'),
    'print result + attempt record MAC identity ke sath');
}

/* 21. Stale assignment, raw-error sanitization, empty payload. */
{
  const driver = fakeDriver({ connected: ['BILL'] });
  const m = await manager(driver, { printers: [BILL_USB] });
  m.registerPrinter({ ...BILL_USB, comPort: 'COM9' });
  let err = null;
  try { await m.writeRaw('BILL', { ...BILL_USB }, payload); } catch (e) { err = e; }
  ok(err?.code === 'STALE_ASSIGNMENT' && err.outcome === 'NOT_SENT' && driver.attempts.length === 0,
    'assignment badal gaya: purana descriptor print nahi karta');

  const rawDriver = {
    async probe() { return { connected: true }; },
    async write() {
      const e = new Error('EACCES: permission denied, open C:\\\\Users\\\\owner\\\\secret\\\\COM3');
      e.code = 'EACCES';
      throw e;
    },
  };
  const m2 = await manager(rawDriver, { printers: [BILL_USB] });
  err = null;
  try { await m2.printWithFallback('BILL', payload); } catch (e) { err = e; }
  ok(err?.outcome === 'NOT_SENT' && !/secret|Users/.test(err.message)
    && !/secret|Users/.test(m2.getStatuses()[0].disconnectReason || '')
    && err.attempts.every((a) => !/secret|Users/.test(a.error || '')),
    'raw OS error/path log, status aur attempt record mein nahi jata');
  ok(err.code === 'EACCES' && err.attempts[0].error.startsWith('EACCES:'),
    'error mein sirf stable code + saaf wajah rehti hai');

  const driver3 = fakeDriver({ connected: ['BILL'] });
  const m3 = await manager(driver3, { printers: [BILL_USB] });
  err = null;
  try { await m3.printWithFallback('BILL', Buffer.alloc(0)); } catch (e) { err = e; }
  ok(err?.code === 'EMPTY_PAYLOAD' && driver3.attempts.length === 0,
    'khali payload printer tak nahi jata, PRINTED ka jhoota dawa nahi');
}

console.log(`\nFALLBACK TEST PASS: ${checks} checks.`);
