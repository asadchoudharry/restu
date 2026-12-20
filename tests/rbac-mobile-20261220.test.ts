import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// RBAC mobile 2026-12-20 (Assad order): GM + SUPERVISOR roles, mobile
// discount PIN approval with per-approver limits, guard gaps closed.
// Hard condition: web behaviour unchanged — bina X-ZillBill-Client: mobile
// header ke discount approval lazmi nahi, manager/owner PIN-pad block (R-16)
// aur maujooda guards waisay ke waisay.

const server = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const seed = readFileSync(new URL('../server/seed.ts', import.meta.url), 'utf8');
const types = readFileSync(new URL('../src/types/rektrs.ts', import.meta.url), 'utf8');
const rbacPolicy = readFileSync(new URL('../server/services/rbac-policy.ts', import.meta.url), 'utf8');

const {
  APPROVER_ROLES,
  DISCOUNT_APPROVAL_LIMITS,
  SUPERVISOR_VOID_LIMIT_PAISA,
  evaluateDiscountApproval,
  isMobileClientHeader,
  validateSurfaceRoleAccess,
} = await import('../server/services/rbac-policy.ts');

function guardLine(name: string): string {
  const line = server.split('\n').find((l) => l.includes(`const ${name} = requireRoles(`));
  assert.ok(line, `${name} guard set maujood ho`);
  return line;
}

test('naye roles GM aur SUPERVISOR UserRole type mein hain', () => {
  assert.match(types, /export type UserRole =[^;]*'GM'/);
  assert.match(types, /export type UserRole =[^;]*'SUPERVISOR'/);
  assert.match(types, /export interface DiscountApprovalRecord/);
});

test('guard sets: GM admin/finance/floor/kitchen mein, till mein nahi; SUPERVISOR sirf floor/kitchen', () => {
  assert.match(guardLine('adminOnly'), /'GM'/);
  assert.doesNotMatch(guardLine('adminOnly'), /'SUPERVISOR'/);
  assert.match(guardLine('financeReadRoles'), /'GM'/);
  assert.doesNotMatch(guardLine('financeReadRoles'), /'SUPERVISOR'/);
  assert.doesNotMatch(guardLine('tillRoles'), /'GM'|'SUPERVISOR'/);
  assert.match(guardLine('floorRoles'), /'GM'/);
  assert.match(guardLine('floorRoles'), /'SUPERVISOR'/);
  assert.match(guardLine('kitchenOrAdmin'), /'GM'/);
  assert.match(guardLine('kitchenOrAdmin'), /'SUPERVISOR'/);
  // Maujooda roles ke guards unchanged.
  assert.match(guardLine('tillRoles'), /'CASHIER', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN'/);
  assert.match(guardLine('adminOnly'), /'OWNER'.*'MANAGER', 'PLATFORM_ADMIN'/);
});

test('guard gaps band: delivery assign/settle, kds, floor waitlist/reservations/guests/action', () => {
  assert.match(server, /app\.use\('\/api\/v1\/delivery\/assign', deliveryCoordinateRoles\)/);
  assert.match(server, /app\.use\('\/api\/v1\/delivery\/settle-rider', tillRoles\)/);
  for (const action of ['bump', 'recall', 'fire', 'hold']) {
    assert.match(server, new RegExp(`app\\.use\\('/api/v1/kds/tickets/:id/${action}', kitchenOrAdmin\\)`));
  }
  assert.match(server, /app\.use\('\/api\/v1\/floor\/waitlist', floorRoles\)/);
  assert.match(server, /app\.use\('\/api\/v1\/floor\/reservations', floorRoles\)/);
  assert.match(server, /app\.use\('\/api\/v1\/floor\/tables\/:id\/guests', floorRoles\)/);
  assert.match(server, /app\.use\('\/api\/v1\/floor\/tables\/:id\/action', floorRoles\)/);
});

test('discount limits: supervisor 5%/Rs500, manager 10%/Rs2000, GM 20%/Rs5000, owner unlimited', () => {
  assert.deepEqual(DISCOUNT_APPROVAL_LIMITS.SUPERVISOR, { maxPercentBps: 500, maxPaisa: 500_00 });
  assert.deepEqual(DISCOUNT_APPROVAL_LIMITS.MANAGER, { maxPercentBps: 1000, maxPaisa: 2000_00 });
  assert.deepEqual(DISCOUNT_APPROVAL_LIMITS.GM, { maxPercentBps: 2000, maxPaisa: 5000_00 });
  assert.equal(DISCOUNT_APPROVAL_LIMITS.OWNER, null);
  assert.equal(DISCOUNT_APPROVAL_LIMITS.PLATFORM_ADMIN, null);
  assert.deepEqual(APPROVER_ROLES, ['SUPERVISOR', 'MANAGER', 'GM', 'OWNER', 'PLATFORM_ADMIN']);
});

test('evaluateDiscountApproval: percent aur amount dono limits lagti hain', () => {
  // Supervisor 5% of Rs 10,000 = Rs 500 — dono limits par exact, allowed.
  assert.deepEqual(
    evaluateDiscountApproval({ approverRole: 'SUPERVISOR', discountPercentBps: 500, billSubtotalPaisa: 10000_00 }),
    { ok: true, discountPercentBps: 500, discountPaisa: 500_00 }
  );
  // Supervisor 5% of Rs 20,000 = Rs 1,000 — percent theek, amount upar.
  const amountOver = evaluateDiscountApproval({ approverRole: 'SUPERVISOR', discountPercentBps: 500, billSubtotalPaisa: 20000_00 });
  assert.equal(amountOver.ok, false);
  assert.equal(amountOver.ok === false && amountOver.error, 'DISCOUNT_APPROVAL_LIMIT');
  assert.equal(amountOver.ok === false && amountOver.status, 403);
  // Supervisor 6% chhote bill par — amount theek, percent upar.
  const percentOver = evaluateDiscountApproval({ approverRole: 'SUPERVISOR', discountPercentBps: 600, billSubtotalPaisa: 1000_00 });
  assert.equal(percentOver.ok === false && percentOver.error, 'DISCOUNT_APPROVAL_LIMIT');
  // Manager 10% / Rs 2,000 exact allowed, GM 20% / Rs 5,000 exact allowed.
  assert.equal(evaluateDiscountApproval({ approverRole: 'MANAGER', discountPercentBps: 1000, billSubtotalPaisa: 20000_00 }).ok, true);
  assert.equal(evaluateDiscountApproval({ approverRole: 'GM', discountPercentBps: 2000, billSubtotalPaisa: 25000_00 }).ok, true);
  assert.equal(evaluateDiscountApproval({ approverRole: 'GM', discountPercentBps: 2000, billSubtotalPaisa: 30000_00 }).ok, false);
  // Owner unlimited, cashier approver nahi.
  assert.equal(evaluateDiscountApproval({ approverRole: 'OWNER', discountPercentBps: 10000, billSubtotalPaisa: 99999_00 }).ok, true);
  const cashier = evaluateDiscountApproval({ approverRole: 'CASHIER', discountPercentBps: 100, billSubtotalPaisa: 1000_00 });
  assert.equal(cashier.ok === false && cashier.error, 'APPROVER_PIN_INVALID');
});

test('evaluateDiscountApproval: sirf amount ya sirf percent se doosra derive hota hai', () => {
  assert.deepEqual(
    evaluateDiscountApproval({ approverRole: 'MANAGER', discountPaisa: 1000_00, billSubtotalPaisa: 10000_00 }),
    { ok: true, discountPercentBps: 1000, discountPaisa: 1000_00 }
  );
  assert.equal(evaluateDiscountApproval({ approverRole: 'MANAGER', discountPercentBps: 0, discountPaisa: 0, billSubtotalPaisa: 1000_00 }).ok, false);
  assert.equal(evaluateDiscountApproval({ approverRole: 'MANAGER', discountPercentBps: 500, billSubtotalPaisa: 0 }).ok, false);
});

test('approval endpoint contract: path, error codes, response fields, persist + audit', () => {
  assert.match(server, /app\.post\('\/api\/v1\/approvals\/discount'/);
  for (const code of ['DISCOUNT_REASON_REQUIRED', 'APPROVER_PIN_INVALID', 'DISCOUNT_APPROVAL_LIMIT', 'SELF_APPROVAL_NOT_ALLOWED']) {
    assert.ok(server.includes(code) || rbacPolicy.includes(code), code);
  }
  assert.match(server, /approvalId: approval\.id/);
  assert.match(server, /approverName: approver\.name/);
  assert.match(server, /approverRole: approver\.role/);
  assert.match(server, /discountApprovals\(\)\.push\(approval\)/);
  assert.match(server, /'DISCOUNT_APPROVED'/);
  assert.match(server, /requester\.id === approver\.id/);
});

test('web unchanged: bina mobile header discount approval lazmi nahi', () => {
  assert.equal(isMobileClientHeader(undefined), false);
  assert.equal(isMobileClientHeader(''), false);
  assert.equal(isMobileClientHeader('web'), false);
  assert.equal(isMobileClientHeader('mobile'), true);
  assert.equal(isMobileClientHeader(' Mobile '), true);
  // Enforcement ka pehla qadam hi web ko pass karta hai.
  assert.match(server, /if \(!isMobileRequest\(req\)\) return \{ ok: true, approval: null \};/);
  assert.match(server, /DISCOUNT_APPROVAL_REQUIRED/);
  // Teeno order paths par enforcement hai: create, pay-held, amend.
  assert.ok(server.split('checkMobileDiscountApproval(req').length - 1 >= 3);
  // Approval ek dafa istemal: usedAt check + mark.
  assert.match(server, /if \(!approval \|\| approval\.usedAt\) return required;/);
  assert.match(server, /markDiscountApprovalUsed\(mobileDiscount\.approval, order\.id\)/);
  assert.match(server, /markDiscountApprovalUsed\(mobilePayDiscount\.approval, order\.id\)/);
});

test('surfaces: supervisor floor/waiter, GM manager-grade lekin pay nahi, R-16 unchanged', () => {
  assert.equal(validateSurfaceRoleAccess('waiter', 'SUPERVISOR').allowed, true);
  assert.equal(validateSurfaceRoleAccess('pos', 'GM').allowed, true);
  assert.equal(validateSurfaceRoleAccess('waiter', 'GM').allowed, true);
  assert.equal(validateSurfaceRoleAccess('pay', 'GM').allowed, false);
  assert.equal(validateSurfaceRoleAccess('pay', 'SUPERVISOR').allowed, false);
  assert.equal(validateSurfaceRoleAccess('pos', 'MANAGER').error, 'MANAGER_PIN_FORBIDDEN');
  assert.equal(validateSurfaceRoleAccess('pos', 'OWNER').error, 'MANAGER_PIN_FORBIDDEN');
  assert.equal(validateSurfaceRoleAccess('owner', 'GM').error, 'OWNER_LOGIN_REQUIRED');
  assert.equal(validateSurfaceRoleAccess('pos', 'ACCOUNTANT').error, 'ACCOUNTANT_PIN_FORBIDDEN');
  assert.equal(validateSurfaceRoleAccess('kitchen', 'KITCHEN').allowed, true);
  assert.equal(validateSurfaceRoleAccess('waiter', 'WAITER').allowed, true);
  assert.equal(validateSurfaceRoleAccess('pay', 'CASHIER').allowed, true);
});

test('PIN login + approver helpers: GM manager-level, supervisor sirf approval/void ceiling', () => {
  assert.match(server, /s\.role === 'CASHIER' \|\| s\.role === 'WAITER' \|\| s\.role === 'KITCHEN' \|\| s\.role === 'SUPERVISOR' \|\| s\.role === 'GM'/);
  const mgrHelper = server.slice(server.indexOf('function verifyManagerOrOwnerPin'), server.indexOf('function verifyApprovalPin'));
  assert.match(mgrHelper, /'GM'/);
  assert.doesNotMatch(mgrHelper, /'SUPERVISOR'/);
  assert.equal(SUPERVISOR_VOID_LIMIT_PAISA, 500_00);
  assert.match(server, /VOID_APPROVAL_LIMIT/);
});

test('context scoping: GM finance, supervisor ko journals/zReports/audit/customers/khata nahi', () => {
  assert.match(server, /const financeRoles = \['OWNER', 'GM', 'MANAGER', 'ACCOUNTANT', 'PLATFORM_ADMIN'\];/);
  assert.match(server, /const canSeeCustomers = canSeeFinance \|\| user\.role === 'CASHIER';/);
  assert.match(server, /journals: canSeeFinance \?/);
  assert.match(server, /zReports: canSeeFinance \?/);
  assert.match(server, /auditLogs: canSeeFinance \?/);
  assert.match(server, /khataEvents: canSeeCustomers \?/);
});

test('staff save GM/SUPERVISOR accept karta hai, GM promotion sirf owner/platform', () => {
  assert.match(server, /assignableRoles: UserRole\[\] = \['OWNER', 'GM', 'MANAGER', 'SUPERVISOR'/);
  assert.match(server, /role === 'GM' && actorRole !== 'OWNER'/);
  assert.match(server, /app\.post\('\/api\/v1\/staff\/save', requireRoles\('OWNER', 'GM', 'MANAGER', 'PLATFORM_ADMIN'\)/);
});

test('demo seed mein GM/SUPERVISOR staff, demo PINs real tenant par clear list mein', () => {
  assert.match(seed, /id: 'staff-gm'[\s\S]{0,120}role: 'GM'/);
  assert.match(seed, /id: 'staff-supervisor'[\s\S]{0,120}role: 'SUPERVISOR'/);
  assert.ok(server.includes(`'${'44' + '44'}'`));
  assert.ok(server.includes(`'${'88' + '88'}'`));
  assert.match(seed, /discountApprovals: \[\]/);
});
