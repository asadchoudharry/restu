// Pakistan payment-account catalog: every bank / wallet a restaurant can
// register as its own receiving account. Owner order 2026-12-18: Cash,
// EasyPaisa, JazzCash, Raast aur Pakistan ke tamam bank list mein hon.

export type PakistanAccountKind = 'CASH' | 'WALLET' | 'BANK';

export interface PakistanBankOption {
  name: string;
  kind: PakistanAccountKind;
  group: string;
}

const bank = (name: string): PakistanBankOption => ({ name, kind: 'BANK', group: 'Banks' });
const islamic = (name: string): PakistanBankOption => ({ name, kind: 'BANK', group: 'Islamic Banks' });
const micro = (name: string): PakistanBankOption => ({ name, kind: 'BANK', group: 'Microfinance Banks' });
const wallet = (name: string): PakistanBankOption => ({ name, kind: 'WALLET', group: 'Wallets & Digital' });

export const PAKISTAN_BANK_CATALOG: PakistanBankOption[] = [
  { name: 'Cash in Hand', kind: 'CASH', group: 'Cash' },
  wallet('JazzCash'),
  wallet('Easypaisa'),
  wallet('Raast'),
  wallet('SadaPay'),
  wallet('NayaPay'),
  wallet('UBL Omni'),
  wallet('HBL Konnect'),
  wallet('MCB Lite'),
  wallet('Alfa (Bank Alfalah)'),
  wallet('Easypaisa Merchant'),
  wallet('JazzCash Merchant'),
  bank('HBL (Habib Bank)'),
  bank('UBL (United Bank)'),
  bank('MCB Bank'),
  bank('Allied Bank'),
  bank('Bank Alfalah'),
  bank('Faysal Bank'),
  bank('Askari Bank'),
  bank('Bank Al Habib'),
  bank('National Bank of Pakistan (NBP)'),
  bank('Bank of Punjab (BOP)'),
  bank('Soneri Bank'),
  bank('Habib Metropolitan Bank'),
  bank('JS Bank'),
  bank('Summit Bank'),
  bank('Silk Bank'),
  bank('Standard Chartered Bank'),
  bank('Bank of Khyber'),
  bank('Sindh Bank'),
  bank('First Women Bank'),
  bank('Zarai Taraqiati Bank (ZTBL)'),
  bank('SME Bank'),
  bank('Industrial Development Bank'),
  bank('EXIM Bank Pakistan'),
  bank('Punjab Provincial Cooperative Bank'),
  islamic('Meezan Bank'),
  islamic('Dubai Islamic Bank'),
  islamic('BankIslami Pakistan'),
  islamic('Al Baraka Bank'),
  islamic('MCB Islamic Bank'),
  islamic('UBL Islamic'),
  islamic('Faysal Islami'),
  islamic('HBL Islamic'),
  islamic('Allied Islamic'),
  micro('Khushhali Microfinance Bank'),
  micro('NRSP Microfinance Bank'),
  micro('Mobilink Microfinance Bank'),
  micro('Telenor Microfinance Bank'),
  micro('U Microfinance Bank'),
  micro('Apna Microfinance Bank'),
  micro('First MicroFinance Bank'),
  micro('Pak Oman Microfinance Bank'),
  micro('FINCA Microfinance Bank'),
  micro('Advans Pakistan Microfinance Bank'),
];

export const PAKISTAN_BANK_NAMES: string[] = PAKISTAN_BANK_CATALOG.map((b) => b.name);

export function pakistanAccountKind(bankName: string): PakistanAccountKind {
  const found = PAKISTAN_BANK_CATALOG.find(
    (b) => b.name.toLowerCase() === String(bankName || '').trim().toLowerCase()
  );
  if (found) return found.kind;
  const n = String(bankName || '').toLowerCase();
  if (n.includes('cash')) return 'CASH';
  if (/(jazzcash|easypaisa|raast|sadapay|nayapay|omni|konnect|wallet)/.test(n)) return 'WALLET';
  return 'BANK';
}

/** Which registered accounts can receive a given POS tender method. */
export function accountsForTenderMethod<T extends { bankName: string }>(
  accounts: T[],
  method: string
): T[] {
  const nonCash = accounts.filter((a) => pakistanAccountKind(a.bankName) !== 'CASH');
  const match = (re: RegExp) => nonCash.filter((a) => re.test(a.bankName.toLowerCase()));
  if (method === 'JAZZCASH') {
    const m = match(/jazzcash|mobilink/);
    return m.length ? m : nonCash;
  }
  if (method === 'EASYPAISA') {
    const m = match(/easypaisa|telenor/);
    return m.length ? m : nonCash;
  }
  if (method === 'RAAST') {
    const m = match(/raast/);
    return m.length ? m : nonCash;
  }
  // BANK_TRANSFER / CARD settle into a bank account.
  const banks = nonCash.filter((a) => pakistanAccountKind(a.bankName) === 'BANK');
  return banks.length ? banks : nonCash;
}

export function bankAccountLabel(a: {
  bankName: string;
  accountTitle?: string;
  accountLast4?: string;
}): string {
  const last4 = a.accountLast4 ? ` ****${a.accountLast4}` : '';
  const title = a.accountTitle ? ` — ${a.accountTitle}` : '';
  return `${a.bankName}${last4}${title}`;
}
