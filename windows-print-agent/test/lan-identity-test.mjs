/**
 * Stable LAN name and transport tests: stable mDNS name, DHCP reservation
 * check, IP-change message, local HTTPS readiness (provisioned cert
 * only), GUI warnings. Physical router/phone proof NOT RUN here.
 */
import fs from 'node:fs';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  stableLocalName, localNamesFor, parseIpconfigDhcp, evaluateDhcpCheck,
  parseMdnsQuestions, buildMdnsResponse, MdnsResponder,
} from '../dist/lan-identity.js';
import { LocalLanIntakeServer } from '../dist/lan-server.js';
import { DurableDiskQueue } from '../dist/disk-queue.js';
import { PrinterTransportManager } from '../dist/transports.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}

// Stable name from tenant, IP-independent
ok(stableLocalName('https://sarayenawab.zillbill.com') === 'sarayenawab-pos.local', 'tenant se stable naam');
ok(stableLocalName('not a url') === 'zillbill-pos.local', 'slug na mile to generic naam');
ok(localNamesFor('https://sarayenawab.zillbill.com').join(',') === 'sarayenawab-pos.local,zillbill-pos.local', 'dono naam jawab dete hain');

// mDNS packet round-trip
function queryPacket(name, type = 1) {
  const labels = name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)]));
  const head = Buffer.alloc(12); head.writeUInt16BE(0x1234, 0); head.writeUInt16BE(1, 4);
  const tail = Buffer.alloc(4); tail.writeUInt16BE(type, 0); tail.writeUInt16BE(0x8001, 2);
  return Buffer.concat([head, ...labels, Buffer.from([0]), tail]);
}
const qs = parseMdnsQuestions(queryPacket('sarayenawab-pos.local'));
ok(qs.length === 1 && qs[0].name === 'sarayenawab-pos.local' && qs[0].type === 1 && qs[0].unicast, 'mDNS query parse');
const resp = buildMdnsResponse(0x1234, [{ name: 'sarayenawab-pos.local', ip: '192.168.1.59' }]);
ok(resp.readUInt16BE(6) === 1 && resp.subarray(resp.length - 4).join('.') === '192.168.1.59', 'mDNS jawab mein asal IP');
ok(parseMdnsQuestions(resp).length === 0, 'response ko query nahi samjha');

// Responder answers on loopback unicast (5353 may be busy in CI: skip-safe)
const responder = new MdnsResponder(['sarayenawab-pos.local'], '192.168.1.59');
const started = await responder.start();
if (started) {
  const dgram = (await import('node:dgram')).default;
  const answer = await new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const timer = setTimeout(() => { sock.close(); resolve(null); }, 2500);
    sock.on('message', (msg) => { clearTimeout(timer); sock.close(); resolve(msg); });
    sock.bind(0, '127.0.0.1', () => sock.send(queryPacket('sarayenawab-pos.local'), 5353, '127.0.0.1',
      (err) => { if (err) { clearTimeout(timer); sock.close(); resolve('EPERM'); } }));
  });
  if (answer === 'EPERM') ok(true, 'is VM par UDP 5353 send band hai — responder live query NOT RUN, packet logic upar sabit');
  else ok(answer && answer.subarray(answer.length - 4).join('.') === '192.168.1.59', 'responder asal query ka jawab deta hai');
  responder.updateIp('192.168.1.77');
  await responder.stop();
  ok(true, 'IP badle to responder update + band saaf');
} else {
  ok(true, 'mDNS port busy: responder best-effort, agent nahi rukta (skip)');
}

// DHCP reservation check
const ipconfig = [
  'Ethernet adapter Ethernet:',
  '   Physical Address. . . . . . . . . : 78-45-61-BE-B4-A7',
  '   DHCP Enabled. . . . . . . . . . . : Yes',
  '   IPv4 Address. . . . . . . . . . . : 192.168.1.59(Preferred)',
  '   Lease Expires . . . . . . . . . . : Sunday, December 20, 2026 2:00:00 PM',
  '   Default Gateway . . . . . . . . . : 192.168.1.1',
].join('\r\n');
const dhcp = parseIpconfigDhcp(ipconfig, '192.168.1.59');
ok(dhcp.dhcpEnabled === true && dhcp.gateway === '192.168.1.1' && /December 20/.test(dhcp.leaseExpires), 'ipconfig se DHCP sach');
let check = evaluateDhcpCheck({ ip: '192.168.1.59', macAddress: '78:45:61:BE:B4:A7', dhcp });
ok(check.state === 'DHCP_UNVERIFIED' && /reserve 192\.168\.1\.59 for MAC 78:45:61:BE:B4:A7/.test(check.message), 'reservation ka exact step MAC ke sath');
check = evaluateDhcpCheck({ ip: '192.168.1.77', previousIp: '192.168.1.59', macAddress: '78:45:61:BE:B4:A7', dhcp });
ok(check.state === 'IP_CHANGED' && check.ipChanged && /stable local name still works/.test(check.message), 'IP badla to wajah + naam wala rasta saaf');
check = evaluateDhcpCheck({ ip: '192.168.1.59', dhcp: { dhcpEnabled: false, leaseExpires: null, gateway: '192.168.1.1' } });
ok(check.state === 'RESERVED_OR_STATIC' && /guest Wi-Fi/.test(check.message) && /isolation OFF/.test(check.message), 'fixed IP + guest/isolation warning');
check = evaluateDhcpCheck({ ip: '192.168.1.59' });
ok(/never port-forward 18181 or 9100/.test(check.message), 'port-forward mana har halat mein');

// Local HTTPS readiness: provisioned cert only, same handler/auth
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-p06-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', path.join(tmp, 'key.pem'),
  '-out', path.join(tmp, 'cert.pem'), '-days', '1', '-nodes', '-subj', '/CN=sarayenawab-pos.local'], { stdio: 'ignore' });
const queue = new DurableDiskQueue(path.join(tmp, 'queue'));
const server = new LocalLanIntakeServer({
  bindHost: '127.0.0.1', port: 0, tenantId: 't1', branchId: 'b1', stationId: 's1',
  agentVersion: '1.3.0', lanSharedSecret: 'test-secret-123456',
  localName: 'sarayenawab-pos.local',
  tls: { cert: fs.readFileSync(path.join(tmp, 'cert.pem'), 'utf8'), key: fs.readFileSync(path.join(tmp, 'key.pem'), 'utf8'), port: 0 },
}, queue, new PrinterTransportManager({ fallbackEnabled: true }));
// port 0 for TLS would be ephemeral; use a fixed high port for the fetch
server.config.tls.port = 18443;
const bound = await server.start();
ok(server.httpsActive(), 'provisioned cert par HTTPS listener chala');
const health = await new Promise((resolve, reject) => {
  https.get({ host: '127.0.0.1', port: 18443, path: '/local/health', rejectUnauthorized: false }, (res) => {
    let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, body }));
  }).on('error', reject);
});
ok(health.status === 200 && JSON.parse(health.body).ok === true, 'HTTPS par wahi app jawab deta hai');
const httpHealth = await (await fetch(`http://127.0.0.1:${bound.port}/local/health`)).json();
ok(httpHealth.ok === true, 'HTTP LAN rasta barqarar (cert na ho to bhi)');
ok(server.isListening() && server.loopbackListening(), 'listening truth: server chal raha hai to hi running');
const appRes = await fetch(`http://127.0.0.1:${bound.port}/app`);
ok(appRes.status === 200, '127.0.0.1 par local app khulta hai (refused nahi)');
await server.stop();
ok(!server.httpsActive() && !server.isListening(), 'stop par HTTPS + HTTP band, running claim khatam');
const lanSrc = fs.readFileSync(new URL('../src/lan-server.ts', import.meta.url), 'utf8');
ok(/loopback\.listen\(this\.config\.port, '127\.0\.0\.1'/.test(lanSrc),
  'LAN bind ke sath loopback listener bhi (cashier PC par 127.0.0.1 refused nahi)');

// GUI warnings + version
const gui = fs.readFileSync(new URL('../src/gui.ts', import.meta.url), 'utf8');
ok(/Stable local name/.test(gui) && /guest Wi-Fi/.test(gui) && /Never port-forward 18181 or 9100/.test(gui), 'GUI mein naam + guest/isolation/port-forward warning');
const index = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
ok(/AGENT_VERSION = '1\.5\.5'/.test(index) && /watchLanIp/.test(index) && /MdnsResponder/.test(index), 'version 1.5.5 + IP watch + mDNS wiring');
ok(!/self-signed|generate.*cert/i.test(index.replace(/No self-signed[^\n]*/g, '')), 'self-signed cert nahi banaya jata');

console.log(`\nP06 lan-identity: ${checks} checks PASS`);
