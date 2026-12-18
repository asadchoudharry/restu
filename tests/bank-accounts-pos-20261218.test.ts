import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PAKISTAN_BANK_CATALOG,
  PAKISTAN_BANK_NAMES,
  accountsForTenderMethod,
  pakistanAccountKind,
} from '../src/lib/pakistan-banks.ts';
import { isDigitalTender } from '../src/utils/money.ts';

test('catalog has cash, wallets and Pakistan banks', () => {
  for (const name of [
    'Cash in Hand', 'JazzCash', 'Easypaisa', 'Raast', 'SadaPay', 'NayaPay',
    'HBL (Habib Bank)', 'UBL (United Bank)', 'MCB Bank', 'Meezan Bank',
    'Allied Bank', 'Bank Alfalah', 'Faysal Bank', 'Askari Bank',
    'Bank Al Habib', 'National Bank of Pakistan (NBP)', 'Bank of Punjab (BOP)',
    'Soneri Bank', 'Habib Metropolitan Bank', 'JS Bank', 'Summit Bank',
    'Silk Bank', 'Standard Chartered Bank', 'Dubai Islamic Bank',
    'BankIslami Pakistan', 'Al Baraka Bank', 'MCB Islamic Bank', 'UBL Omni',
  ]) assert.ok(PAKISTAN_BANK_NAMES.includes(name), name);
  assert.ok(PAKISTAN_BANK_CATALOG.length >= 50);
  assert.equal(new Set(PAKISTAN_BANK_NAMES).size, PAKISTAN_BANK_NAMES.length);
});

test('account kind + tender filtering', () => {
  assert.equal(pakistanAccountKind('Cash in Hand'), 'CASH');
  assert.equal(pakistanAccountKind('JazzCash'), 'WALLET');
  assert.equal(pakistanAccountKind('Meezan Bank'), 'BANK');
  const accounts = [
    { id: '1', bankName: 'Cash in Hand' },
    { id: '2', bankName: 'JazzCash' },
    { id: '3', bankName: 'Easypaisa' },
    { id: '4', bankName: 'Meezan Bank' },
    { id: '5', bankName: 'HBL (Habib Bank)' },
  ];
  assert.deepEqual(accountsForTenderMethod(accounts, 'JAZZCASH').map((a) => a.id), ['2']);
  assert.deepEqual(accountsForTenderMethod(accounts, 'EASYPAISA').map((a) => a.id), ['3']);
  assert.deepEqual(accountsForTenderMethod(accounts, 'BANK_TRANSFER').map((a) => a.id), ['4', '5']);
  assert.deepEqual(accountsForTenderMethod(accounts, 'CARD').map((a) => a.id), ['4', '5']);
  assert.ok(isDigitalTender('BANK_TRANSFER'));
});

test('POS + server wiring present', () => {
  const till = fs.readFileSync('src/components/TillWorkspace.tsx', 'utf8');
  assert.match(till, /Bank Transfer/);
  assert.match(till, /Receiving Account/);
  assert.match(till, /auto-selected/);
  assert.match(till, /PAKISTAN_BANK_CATALOG/);
  const server = fs.readFileSync('server.ts', 'utf8');
  assert.match(server, /stampTenderBankAccounts/);
  assert.match(server, /tenderJournalLine/);
  const hub = fs.readFileSync('src/components/ProductionReadinessHub.tsx', 'utf8');
  assert.match(hub, /PAKISTAN_BANK_CATALOG/);
});
