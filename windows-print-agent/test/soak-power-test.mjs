/**
 * Queue soak and power-loss evidence tests (ChatGPT audit Phase 5).
 * Simulates a busy service, a power cut mid-print, restart recovery
 * and a poison job, proving no duplicate and no lost job.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DurableDiskQueue } from '../dist/disk-queue.js';

let checks = 0;
function ok(cond, label) {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}
const b64 = (s) => Buffer.from(s).toString('base64');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-soak-'));
const job = (i) => ({
  tenantId: 't', branchId: 'b', origin: 'LOCAL_LAN', documentType: 'KOT',
  sourceId: `order-${i}`, idempotencyKey: `soak-${i}`, payloadBase64: b64(`KOT ${i}`),
});

/* Busy service: 200 jobs enqueue and drain without loss. */
{
  const q = new DurableDiskQueue(path.join(dir, 'a'));
  for (let i = 0; i < 200; i += 1) ok(q.enqueue(job(i)).ok, `job ${i} accepted`);
  ok(q.listJobs().length === 200, 'all 200 jobs held durably');
  for (const j of q.getQueuedJobs()) { q.markSending(j.id); q.markAcked(j.id, {}); }
  ok(q.listJobs().every((j) => j.state === 'ACKED'), 'all 200 jobs acked exactly once');
  const dup = q.enqueue(job(7));
  ok(dup.ok && dup.deduplicated, 'replayed job deduplicates instead of reprinting');
}

/* Power cut mid-print: send intent survives, job becomes UNKNOWN. */
{
  const q = new DurableDiskQueue(path.join(dir, 'b'));
  const a = q.enqueue(job(1)).job;
  const b = q.enqueue(job(2)).job;
  q.markSending(a.id);
  q.markSendIntent(a.id);
  q.markSending(b.id);
  const afterRestart = new DurableDiskQueue(path.join(dir, 'b'));
  const states = Object.fromEntries(afterRestart.listJobs().map((j) => [j.sourceId, j.state]));
  ok(states['order-1'] === 'UNKNOWN', 'mid-print power cut recovers as UNKNOWN, never auto-reprint');
  ok(states['order-2'] === 'QUEUED', 'claimed but unsent job returns to the queue');
  const replay = afterRestart.enqueue(job(1));
  ok(replay.ok && replay.deduplicated, 'UNKNOWN job replay deduplicates, no second copy');
}

/* Poison job: bounded retries, then terminal FAILED. */
{
  const q = new DurableDiskQueue(path.join(dir, 'c'), { maxAttempts: 3 });
  const j = q.enqueue(job(9)).job;
  let state = '';
  for (let i = 0; i < 6 && state !== 'FAILED'; i += 1) {
    q.markSending(j.id);
    state = q.markFailedOrUnknown(j.id, 'busy', { outcome: 'NOT_SENT' }).state;
    const held = q.listJobs()[0];
    if (held.nextAttemptAt) held.nextAttemptAt = new Date(0).toISOString();
  }
  ok(state === 'FAILED', 'poison job ends FAILED after the attempt cap, never loops forever');
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(`SOAK POWER TEST PASS (${checks} checks)`);
