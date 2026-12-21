/**
 * Status reducer evidence tests (ChatGPT audit Phase 4).
 * Every combination of cloud, Edge Hub and printer states must
 * produce one truthful headline that names each fact separately.
 */
import {
  CloudStatusTracker, PrinterConnectionTracker,
  deriveEdgeLocalState, deriveSyncState, deriveStatusSummary,
} from '../dist/status-state.js';

let checks = 0;
function ok(cond, label) {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}

/* Cloud hysteresis: one slow beat never flashes offline. */
{
  const t = new CloudStatusTracker();
  ok(t.snapshot(0).state === 'CHECKING', 'startup reports Checking, never Offline');
  ok(t.note(true, 1000).state === 'CONNECTED', 'first success reports Connected');
  ok(t.note(false, 6000).state === 'CONNECTED', 'one failed beat inside grace stays Connected');
  ok(t.snapshot(25000).state === 'RECONNECTING', 'stale contact reports Reconnecting');
  ok(t.snapshot(40000).state === 'OFFLINE', 'sustained failure reports Offline');
  ok(t.note(true, 45000).state === 'CONNECTED', 'recovery reports Connected at once');
}

/* Printer hysteresis: grace only after a real connection. */
{
  const p = new PrinterConnectionTracker();
  ok(p.note({ enabled: false, connected: false, now: 0 }).state === 'OFF', 'disabled slot reports Off');
  ok(p.note({ enabled: true, connected: false, now: 0 }).state === 'NOT_CONNECTED',
    'never-connected printer reports Not Connected at once');
  ok(p.note({ enabled: true, connected: true, now: 1000 }).state === 'CONNECTED', 'probe success reports Connected');
  ok(p.note({ enabled: true, connected: false, now: 6000 }).state === 'RECONNECTING',
    'one failed probe inside grace reports Reconnecting');
  ok(p.note({ enabled: true, connected: false, now: 30000 }).state === 'NOT_CONNECTED',
    'sustained probe failure reports Not Connected');
}

/* Edge and sync are separate facts, never merged into cloud. */
{
  ok(deriveEdgeLocalState({ enrolled: false, available: true }) === 'NOT_SET_UP', 'unenrolled Edge Hub reports Not Set Up');
  ok(deriveEdgeLocalState({ enrolled: true, available: false }) === 'NOT_RUNNING', 'unavailable Edge Hub reports Not Running');
  ok(deriveSyncState({ edge: 'RUNNING', cloud: 'OFFLINE', pendingSync: 3 }) === 'WAITING_FOR_CLOUD',
    'pending orders with cloud offline wait, they are not lost');
  ok(deriveSyncState({ edge: 'RUNNING', cloud: 'CONNECTED', pendingSync: 0 }) === 'SYNCED', 'empty queue reports Synced');
}

/* Headline matrix: each fault names its own surface. */
{
  const base = { enrolled: true, running: true, pendingSync: 0 };
  const allOk = deriveStatusSummary({ ...base, cloud: 'CONNECTED', edge: 'RUNNING', printerStates: ['CONNECTED', 'CONNECTED', 'OFF'] });
  ok(allOk.title === 'Connected' && allOk.states.printers.enabled === 2, 'all surfaces healthy reports Connected, off slot excluded');
  const billDown = deriveStatusSummary({ ...base, cloud: 'CONNECTED', edge: 'RUNNING', printerStates: ['NOT_CONNECTED', 'CONNECTED', 'OFF'] });
  ok(billDown.title === 'Check printer' && billDown.detail.includes('Printers 1/2 connected'),
    'one printer down names printers, cloud stays connected in detail');
  const edgeDown = deriveStatusSummary({ ...base, cloud: 'CONNECTED', edge: 'NOT_RUNNING', printerStates: ['CONNECTED'] });
  ok(edgeDown.title === 'Edge Hub not running', 'Edge Hub down is never reported as a printer fault');
  const cloudDown = deriveStatusSummary({ ...base, cloud: 'OFFLINE', edge: 'RUNNING', pendingSync: 2, printerStates: ['CONNECTED'] });
  ok(cloudDown.title.includes('cloud offline') && cloudDown.detail.includes('waiting to sync'),
    'cloud offline keeps local running and names pending sync');
  const stopped = deriveStatusSummary({ ...base, running: false, cloud: 'CONNECTED', edge: 'RUNNING', printerStates: ['CONNECTED'] });
  ok(stopped.title === 'Agent stopped' && stopped.tone === 'bad', 'stopped agent outranks every other headline');
}
console.log(`STATUS REDUCER TEST PASS (${checks} checks)`);
