import express, { type Request, type Response } from 'express';
import type { RektrsDatabase } from '../seed.ts';
import type { CorporateAccount, CorporateInvoiceRecord, JournalEntry } from '../../src/types/rektrs.ts';
import { computeCorporateInvoiceBreakdown } from '../services/corporate-b2b.ts';

export interface CorporateB2BRouterDeps {
  getDb: () => RektrsDatabase;
  getCurrentUser: () => { name: string; role: string } | null | undefined;
  saveDb: () => void;
  getPublicContext: () => unknown;
  addAudit: (actor: string, role: string, action: string, details: string) => void;
  addBalancedJournal: (
    refNo: string,
    sourceModule: string,
    narration: string,
    lines: JournalEntry['lines']
  ) => JournalEntry;
  queueSendqon: (payload: {
    recipientPhone: string;
    recipientName: string;
    messageBody: string;
  }) => void;
}

export function createCorporateB2BRouter(deps: CorporateB2BRouterDeps) {
  const router = express.Router();

  // List all Corporate B2B accounts with portfolio summary
  router.get('/', (_req: Request, res: Response) => {
    const db = deps.getDb();
    const corporates = Array.isArray(db.corporates) ? db.corporates : [];
    const totalUnbilledPaisa = corporates.reduce((s, c) => s + (c.unbilledBalancePaisa || 0), 0);
    const totalCreditLimitPaisa = corporates.reduce((s, c) => s + (c.creditLimitPaisa || 0), 0);
    res.json({
      totalClients: corporates.length,
      activeClients: corporates.filter((c) => (c.status || 'ACTIVE') === 'ACTIVE').length,
      totalUnbilledPaisa,
      totalCreditLimitPaisa,
      corporates,
    });
  });

  // Create a new Corporate B2B Client with full agreement & perks
  router.post('/', (req: Request, res: Response) => {
    const db = deps.getDb();
    const body = req.body as {
      companyName?: string;
      ntn?: string;
      strn?: string;
      agreementType?: CorporateAccount['agreementType'];
      paymentTermsDays?: number;
      creditLimitPkr?: number;
      whtPercent?: number;
      specialDiscountPct?: number;
      freeDelivery?: boolean;
      waiveServiceCharge?: boolean;
      focalPersonName?: string;
      focalPersonPhone?: string;
      focalPersonEmail?: string;
      billingAddress?: string;
      contractStartDate?: string;
      contractEndDate?: string;
    };

    const companyName = body.companyName?.trim();
    const ntn = body.ntn?.trim();
    if (!companyName || !ntn) {
      res.status(400).json({ error: 'INVALID_CORPORATE', message: 'Company name and NTN are required.' });
      return;
    }

    if (!Array.isArray(db.corporates)) db.corporates = [];
    const corp: CorporateAccount = {
      id: `corp-${Date.now().toString(36)}-${Math.floor(Math.random() * 900 + 100)}`,
      companyName,
      ntn,
      strn: body.strn?.trim() || undefined,
      agreementType: body.agreementType || 'POSTPAID_MONTHLY',
      paymentTermsDays: Math.max(0, Math.min(120, Math.round(Number(body.paymentTermsDays ?? 30)))),
      creditLimitPaisa: Math.max(0, Math.round((Number(body.creditLimitPkr) || 100000) * 100)),
      unbilledBalancePaisa: 0,
      prepaidWalletPaisa: 0,
      whtPercent: Math.max(0, Math.min(25, Number(body.whtPercent ?? 4.5))),
      specialDiscountPct: Math.max(0, Math.min(50, Number(body.specialDiscountPct ?? 0))),
      freeDelivery: Boolean(body.freeDelivery),
      waiveServiceCharge: Boolean(body.waiveServiceCharge),
      focalPersonName: body.focalPersonName?.trim() || undefined,
      focalPersonPhone: body.focalPersonPhone?.trim() || undefined,
      focalPersonEmail: body.focalPersonEmail?.trim() || undefined,
      billingAddress: body.billingAddress?.trim() || undefined,
      contractStartDate: body.contractStartDate?.trim() || new Date().toISOString().slice(0, 10),
      contractEndDate: body.contractEndDate?.trim() || undefined,
      status: 'ACTIVE',
      employees: [],
      invoices: [],
    };

    db.corporates.unshift(corp);
    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'CORPORATE_CLIENT_CREATED',
      `Created Corporate B2B client ${corp.companyName} (${corp.agreementType}, Credit Limit Rs ${Math.round(corp.creditLimitPaisa / 100)}, Discount ${corp.specialDiscountPct || 0}%, Free Delivery: ${corp.freeDelivery ? 'YES' : 'NO'}).`
    );
    deps.saveDb();
    res.status(201).json({ corporate: corp, context: deps.getPublicContext() });
  });

  // Update Corporate B2B client agreement, perks, credit limit, or status
  router.patch('/:id', (req: Request, res: Response) => {
    const db = deps.getDb();
    const corp = db.corporates.find((c) => c.id === req.params.id);
    if (!corp) {
      res.status(404).json({ error: 'CORPORATE_NOT_FOUND', message: 'Corporate client not found.' });
      return;
    }

    const body = req.body as Partial<{
      companyName: string;
      ntn: string;
      strn: string;
      agreementType: CorporateAccount['agreementType'];
      paymentTermsDays: number;
      creditLimitPkr: number;
      whtPercent: number;
      specialDiscountPct: number;
      freeDelivery: boolean;
      waiveServiceCharge: boolean;
      focalPersonName: string;
      focalPersonPhone: string;
      focalPersonEmail: string;
      billingAddress: string;
      contractStartDate: string;
      contractEndDate: string;
      status: CorporateAccount['status'];
    }>;

    if (body.companyName?.trim()) corp.companyName = body.companyName.trim();
    if (body.ntn?.trim()) corp.ntn = body.ntn.trim();
    if (body.strn !== undefined) corp.strn = body.strn.trim() || undefined;
    if (body.agreementType) corp.agreementType = body.agreementType;
    if (typeof body.paymentTermsDays === 'number') {
      corp.paymentTermsDays = Math.max(0, Math.min(120, Math.round(body.paymentTermsDays)));
    }
    if (typeof body.creditLimitPkr === 'number' && Number.isFinite(body.creditLimitPkr)) {
      corp.creditLimitPaisa = Math.max(0, Math.round(body.creditLimitPkr * 100));
    }
    if (typeof body.whtPercent === 'number') {
      corp.whtPercent = Math.max(0, Math.min(25, body.whtPercent));
    }
    if (typeof body.specialDiscountPct === 'number') {
      corp.specialDiscountPct = Math.max(0, Math.min(50, body.specialDiscountPct));
    }
    if (typeof body.freeDelivery === 'boolean') corp.freeDelivery = body.freeDelivery;
    if (typeof body.waiveServiceCharge === 'boolean') corp.waiveServiceCharge = body.waiveServiceCharge;
    if (body.focalPersonName !== undefined) corp.focalPersonName = body.focalPersonName.trim() || undefined;
    if (body.focalPersonPhone !== undefined) corp.focalPersonPhone = body.focalPersonPhone.trim() || undefined;
    if (body.focalPersonEmail !== undefined) corp.focalPersonEmail = body.focalPersonEmail.trim() || undefined;
    if (body.billingAddress !== undefined) corp.billingAddress = body.billingAddress.trim() || undefined;
    if (body.contractStartDate !== undefined) corp.contractStartDate = body.contractStartDate.trim() || undefined;
    if (body.contractEndDate !== undefined) corp.contractEndDate = body.contractEndDate.trim() || undefined;
    if (body.status && ['ACTIVE', 'ON_HOLD', 'EXPIRED'].includes(body.status)) {
      corp.status = body.status;
    }

    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'CORPORATE_CLIENT_UPDATED',
      `Updated Corporate B2B client ${corp.companyName} (Status: ${corp.status || 'ACTIVE'}, Discount: ${corp.specialDiscountPct || 0}%, Free Delivery: ${corp.freeDelivery ? 'YES' : 'NO'}).`
    );
    deps.saveDb();
    res.json({ corporate: corp, context: deps.getPublicContext() });
  });

  // Delete a Corporate B2B client (blocked if unbilled balance > 0)
  router.delete('/:id', (req: Request, res: Response) => {
    const db = deps.getDb();
    const idx = db.corporates.findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'CORPORATE_NOT_FOUND', message: 'Corporate client not found.' });
      return;
    }
    const corp = db.corporates[idx];
    if (corp.unbilledBalancePaisa > 0) {
      res.status(409).json({
        error: 'UNBILLED_BALANCE_EXISTS',
        message: 'Settle all unbilled corporate receivables before deleting this account.',
      });
      return;
    }
    db.corporates.splice(idx, 1);
    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'CORPORATE_CLIENT_DELETED',
      `Removed Corporate B2B account ${corp.companyName}.`
    );
    deps.saveDb();
    res.json({ deletedId: corp.id, context: deps.getPublicContext() });
  });

  // Prepaid Corporate Wallet Top-Up (posts balanced GL: Dr 1020 Bank / Cr 2310 Corporate Prepaid Liability)
  router.post('/:id/topup', (req: Request, res: Response) => {
    const db = deps.getDb();
    const corp = db.corporates.find((c) => c.id === req.params.id);
    if (!corp) {
      res.status(404).json({ error: 'CORPORATE_NOT_FOUND', message: 'Corporate client not found.' });
      return;
    }
    const { amountPkr, bankRef } = req.body as { amountPkr?: number; bankRef?: string };
    const amountPaisa = Math.round((Number(amountPkr) || 0) * 100);
    if (amountPaisa <= 0) {
      res.status(400).json({ error: 'INVALID_AMOUNT', message: 'Positive top-up amount in PKR is required.' });
      return;
    }

    corp.prepaidWalletPaisa = (corp.prepaidWalletPaisa || 0) + amountPaisa;
    const refNo = `CTOP-${Date.now().toString().slice(-5)}`;
    const journal = deps.addBalancedJournal(
      refNo,
      'M-07 Corporate Prepaid',
      `Corporate Prepaid Top-Up for ${corp.companyName}${bankRef ? ` (Ref: ${bankRef})` : ''}`,
      [
        { accountCode: '1020', accountName: 'Bank / IBFT Clearing', debitPaisa: amountPaisa, creditPaisa: 0 },
        { accountCode: '2310', accountName: 'Corporate Prepaid Wallet Liability', debitPaisa: 0, creditPaisa: amountPaisa },
      ]
    );

    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'CORPORATE_WALLET_TOPUP',
      `Credited Rs ${(amountPaisa / 100).toFixed(2)} to ${corp.companyName} prepaid wallet.`
    );
    deps.saveDb();
    res.json({ corporate: corp, journal, context: deps.getPublicContext() });
  });

  // Generate Numbered Branded Corporate Tax Invoice + Optional WhatsApp Notification
  router.post('/:id/generate-invoice', (req: Request, res: Response) => {
    const db = deps.getDb();
    const corp = db.corporates.find((c) => c.id === req.params.id);
    if (!corp) {
      res.status(404).json({ error: 'CORPORATE_NOT_FOUND', message: 'Corporate client not found.' });
      return;
    }
    const { billingMonth, sendWhatsApp = false } = (req.body || {}) as {
      billingMonth?: string;
      sendWhatsApp?: boolean;
    };
    const monthLabel = billingMonth?.trim() || new Date().toISOString().slice(0, 7);
    const breakdown = computeCorporateInvoiceBreakdown(corp.unbilledBalancePaisa, corp.whtPercent);

    if (!Array.isArray(corp.invoices)) corp.invoices = [];
    const invoiceNumber = `CINV-${monthLabel.replace('-', '')}-${String(corp.invoices.length + 1).padStart(3, '0')}`;
    const dueDays = corp.paymentTermsDays ?? 30;
    const dueDate = new Date(Date.now() + dueDays * 86400_000).toISOString().slice(0, 10);

    const invoice: CorporateInvoiceRecord = {
      id: `cinv-${Date.now().toString(36)}`,
      invoiceNumber,
      billingMonth: monthLabel,
      grossPaisa: breakdown.grossPaisa,
      whtPercent: breakdown.whtPercent,
      whtPaisa: breakdown.whtPaisa,
      netReceivablePaisa: breakdown.netReceivablePaisa,
      dueDate,
      status: breakdown.grossPaisa > 0 ? 'UNPAID' : 'PAID',
      issuedAt: new Date().toISOString(),
    };

    corp.invoices.unshift(invoice);
    corp.lastInvoiceMonth = monthLabel;

    if (sendWhatsApp && corp.focalPersonPhone) {
      deps.queueSendqon({
        recipientPhone: corp.focalPersonPhone,
        recipientName: corp.focalPersonName || corp.companyName,
        messageBody: `📄 Corporate Tax Invoice ${invoice.invoiceNumber} (${monthLabel}) for ${corp.companyName}: Gross Rs ${(invoice.grossPaisa / 100).toLocaleString('en-PK')}, WHT (${invoice.whtPercent}%) Rs ${(invoice.whtPaisa / 100).toLocaleString('en-PK')}, Net Payable Rs ${(invoice.netReceivablePaisa / 100).toLocaleString('en-PK')}. Due Date: ${dueDate}.`,
      });
    }

    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'CORPORATE_INVOICE_GENERATED',
      `Generated Tax Invoice ${invoice.invoiceNumber} for ${corp.companyName} (Net Rs ${(invoice.netReceivablePaisa / 100).toFixed(2)}).`
    );
    deps.saveDb();
    res.status(201).json({ invoice, corporate: corp, context: deps.getPublicContext() });
  });

  // Settle Corporate Receivable with WHT Challan Reference & Balanced Double-Entry GL
  router.post('/:id/settle-wht', (req: Request, res: Response) => {
    const db = deps.getDb();
    const corp = db.corporates.find((c) => c.id === req.params.id);
    if (!corp) {
      res.status(404).json({ error: 'CORPORATE_NOT_FOUND', message: 'Corporate client not found.' });
      return;
    }
    if (corp.unbilledBalancePaisa <= 0) {
      res.status(400).json({ error: 'NO_UNBILLED_BALANCE', message: 'No unbilled corporate balance to settle.' });
      return;
    }

    const { whtChallanRef, bankTransferRef, invoiceId } = (req.body || {}) as {
      whtChallanRef?: string;
      bankTransferRef?: string;
      invoiceId?: string;
    };

    const breakdown = computeCorporateInvoiceBreakdown(corp.unbilledBalancePaisa, corp.whtPercent);
    const refNo = `CSET-${Date.now().toString().slice(-5)}`;
    const journalLines: JournalEntry['lines'] = [];

    if (breakdown.netReceivablePaisa > 0) {
      journalLines.push({
        accountCode: '1020',
        accountName: 'Bank / IBFT Clearing',
        debitPaisa: breakdown.netReceivablePaisa,
        creditPaisa: 0,
      });
    }
    if (breakdown.whtPaisa > 0) {
      journalLines.push({
        accountCode: '1160',
        accountName: `Advance Income Tax — WHT (${breakdown.whtPercent}%)`,
        debitPaisa: breakdown.whtPaisa,
        creditPaisa: 0,
      });
    }
    journalLines.push({
      accountCode: '1101',
      accountName: 'Accounts Receivable (Corporate Khata)',
      debitPaisa: 0,
      creditPaisa: breakdown.grossPaisa,
    });

    const journal = deps.addBalancedJournal(
      refNo,
      'M-07 Corporate WHT Settlement',
      `Settled ${corp.companyName} receivable Rs ${(breakdown.grossPaisa / 100).toFixed(2)} (Net IBFT Rs ${(breakdown.netReceivablePaisa / 100).toFixed(2)}, WHT Rs ${(breakdown.whtPaisa / 100).toFixed(2)}${whtChallanRef ? `, Challan: ${whtChallanRef}` : ''})`,
      journalLines
    );

    corp.unbilledBalancePaisa = 0;
    if (Array.isArray(corp.invoices)) {
      const targetInv = invoiceId
        ? corp.invoices.find((i) => i.id === invoiceId)
        : corp.invoices.find((i) => i.status === 'UNPAID');
      if (targetInv) {
        targetInv.status = 'PAID';
        targetInv.whtChallanRef = whtChallanRef?.trim() || undefined;
        targetInv.bankTransferRef = bankTransferRef?.trim() || undefined;
        targetInv.paidAt = new Date().toISOString();
      }
    }

    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'CORPORATE_WHT_SETTLED',
      `Settled ${corp.companyName} with WHT Challan ${whtChallanRef || 'N/A'} & Bank Ref ${bankTransferRef || 'N/A'}.`
    );
    deps.saveDb();
    res.json({ breakdown, journal, corporate: corp, context: deps.getPublicContext() });
  });

  return router;
}
