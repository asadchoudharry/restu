import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildTenantDigest, localAnswerFromDigest, sanitizeForAi, searchTenantRecords } from '../server/services/ai-ask-all.ts';

function db() {
  return {
    branchName: 'Main Branch', currency: 'PKR',
    orders: [{ id: 'o1', orderNumber: 1027, status: 'PAID', totalPaisa: 183480, discountPaisa: 0, tableName: 'LWN-06', createdAt: new Date().toISOString(), tenders: [{ method: 'CASH' }], items: [{ itemId: 'm1', name: 'Malai Boti', qty: 2, unitPricePaisa: 60000 }] }],
    catalog: [{ id: 'm1', name: 'Malai Boti', category: 'BBQ', pricePaisa: 60000, recipe: [] }],
    ingredients: [{ id: 'i1', name: 'Chicken Boneless', stockQty: -1.26, unit: 'kg', reorderLevel: 5, avgCostPaisa: 105500 }],
    staff: [{ id: 's1', name: 'Ahsan Siddique', role: 'OWNER', pin: '9999' }],
    customers: [{ id: 'c1', name: 'Test Customer', phone: '03001234567' }],
    tables: [], journals: [], zReports: [], corporates: [], giftCards: [], riders: [],
    reservations: [], waitlist: [], feedbacks: [], aggregators: [], stockLogs: [],
    enterprise: { suppliers: [{ id: 'v1', name: 'Madina Variety Store', payablePaisa: 18491000 }] },
  } as any;
}

test('random question searches the whole database, including nested enterprise', () => {
  const hits = searchTenantRecords(db(), 'Madina Variety Store ko kitna dena hai?');
  assert.ok(hits.some((h) => h.collection === 'enterprise.suppliers'));
  const chicken = searchTenantRecords(db(), 'Chicken Boneless stock kitna hai?');
  assert.ok(chicken.some((h) => h.collection === 'ingredients'));
});

test('digest covers all domains and strips secrets', () => {
  const { json } = buildTenantDigest(db(), 'sales kitni hain?');
  assert.ok(!json.includes('9999'), 'staff PIN must never be in the digest');
  assert.ok(!json.includes('03001234567'), 'customer phone must be masked');
  for (const key of ['sales', 'menu', 'inventory', 'people', 'floor', 'accounting', 'enterprise', 'matchedRecords']) {
    assert.ok(json.includes(`"${key}"`), `digest missing ${key}`);
  }
});

test('sanitize strips secret keys at any depth', () => {
  const out: any = sanitizeForAi({ a: { apiKey: 'x', pinCode: '1', name: 'ok' } });
  assert.equal(out.a.name, 'ok');
  assert.equal(out.a.apiKey, undefined);
});

test('local fallback answers with real matched records, not a generic summary', () => {
  const res = localAnswerFromDigest(db(), 'Chicken Boneless stock');
  assert.equal(res.source, 'LOCAL_SEARCH');
  assert.ok(res.answer.includes('Chicken Boneless'));
});

test('ask route uses Gemini over the whole-database digest with local fallback', () => {
  const route = readFileSync(new URL('../server/routes/ai-bi.ts', import.meta.url), 'utf8');
  assert.ok(route.includes('buildTenantDigest'));
  assert.ok(route.includes('askGeminiAboutTenant'));
  assert.ok(route.includes('localAnswerFromDigest'));
  assert.ok(!route.includes('answerBiQuestion'));
});
