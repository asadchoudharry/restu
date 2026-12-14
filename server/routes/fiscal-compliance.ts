import { Router, type Response } from 'express';
import { requireRoles, type AuthedRequest } from '../../src/middleware/auth.ts';
import { getRequestScope } from '../context.ts';
import type { BusinessBrandingProfile } from '../../src/types/rektrs.ts';
import {
  buildZatcaPhase1Qr,
  checkLocalImsHealth,
  decodeZatcaTlvQr,
  dispatchPakistanFiscalInvoice,
  generateZatcaPhase2KeypairAndCsr,
  getTenantFiscalConfig,
  isPakistanNonFiler,
  listZatcaPhase2Invoices,
  onboardZatcaPhase2Csid,
  PAKISTAN_AUTHORITY_DEFAULT_ENDPOINTS,
  signZatcaPhase2Invoice,
  submitZatcaPhase2ToFatoora,
  updateTenantFiscalConfig,
  ZATCA_FATOORA_ENDPOINTS,
  type FiscalComplianceRegime,
  type FiscalInvoiceItemInput,
  type ZatcaEnvironment,
} from '../services/fiscal-zatca-engine.ts';

export interface FiscalComplianceRouterDeps {
  getPublicContext: () => unknown;
}

export function createFiscalComplianceRouter(deps: FiscalComplianceRouterDeps): Router {
  const router = Router();
  const adminOnly = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN');
  const tillRoles = requireRoles('CASHIER', 'MANAGER', 'OWNER', 'PLATFORM_ADMIN');

  // GET /api/v1/fiscal-compliance/config
  router.get('/config', tillRoles, (_req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const cfg = getTenantFiscalConfig(scope.tenantId, scope.db.branchName || 'Zill Bill Restaurant');

    res.json({
      ok: true,
      config: {
        ...cfg,
        cloudBearerToken: undefined,
        cloudBearerTokenConfigured: Boolean(cfg.cloudBearerToken),
        zatcaPrivateKeyPem: undefined,
        zatcaPrivateKeyConfigured: Boolean(cfg.zatcaPrivateKeyPem),
        zatcaCsidSecret: undefined,
        zatcaCsidConfigured: Boolean(cfg.zatcaBinarySecurityToken && cfg.zatcaCsidSecret),
      },
      nonFilerMode: isPakistanNonFiler(cfg),
      defaultEndpoints: PAKISTAN_AUTHORITY_DEFAULT_ENDPOINTS,
      zatcaEndpoints: ZATCA_FATOORA_ENDPOINTS,
      zatcaPhase2Invoices: listZatcaPhase2Invoices(scope.tenantId).slice(0, 25),
    });
  });

  // POST /api/v1/fiscal-compliance/config — Updates regime + syncs Pakistan Non-Filer tax-free mode with POS BusinessProfile
  router.post('/config', adminOnly, (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const body = (req.body || {}) as Record<string, any>;
    const validRegimes: FiscalComplianceRegime[] = [
      'PAKISTAN_NON_FILER',
      'PRA',
      'FBR',
      'SRB',
      'KPRA',
      'BRA',
      'ZATCA_PHASE1',
      'ZATCA_PHASE2',
    ];
    const regime: FiscalComplianceRegime = validRegimes.includes(body.regime)
      ? body.regime
      : getTenantFiscalConfig(scope.tenantId).regime;

    const current = getTenantFiscalConfig(scope.tenantId, scope.db.branchName);
    const updated = updateTenantFiscalConfig(scope.tenantId, {
      regime,
      posId: body.posId !== undefined ? String(body.posId).trim() : current.posId,
      strn: regime === 'PAKISTAN_NON_FILER' ? '' : body.strn !== undefined ? String(body.strn).trim() : current.strn,
      ntn: regime === 'PAKISTAN_NON_FILER' ? '' : body.ntn !== undefined ? String(body.ntn).trim() : current.ntn,
      praRegistrationId:
        regime === 'PAKISTAN_NON_FILER'
          ? ''
          : body.praRegistrationId !== undefined
            ? String(body.praRegistrationId).trim()
            : current.praRegistrationId,
      defaultPctCode: body.defaultPctCode ? String(body.defaultPctCode).trim() : current.defaultPctCode,
      endpointMode: body.endpointMode === 'CLOUD' ? 'CLOUD' : 'LOCAL_IMS_8524',
      localImsUrl: body.localImsUrl ? String(body.localImsUrl).trim() : current.localImsUrl,
      cloudEndpointUrl: body.cloudEndpointUrl ? String(body.cloudEndpointUrl).trim() : current.cloudEndpointUrl,
      cloudBearerToken: body.cloudBearerToken?.trim() ? String(body.cloudBearerToken).trim() : current.cloudBearerToken,
      zatcaSellerName: body.zatcaSellerName ? String(body.zatcaSellerName).trim() : current.zatcaSellerName,
      zatcaVatNumber: body.zatcaVatNumber !== undefined ? String(body.zatcaVatNumber).trim() : current.zatcaVatNumber,
      zatcaCrn: body.zatcaCrn !== undefined ? String(body.zatcaCrn).trim() : current.zatcaCrn,
      zatcaCity: body.zatcaCity ? String(body.zatcaCity).trim() : current.zatcaCity,
      zatcaEnvironment: (['DEVELOPER_PORTAL', 'SIMULATION', 'PRODUCTION'] as ZatcaEnvironment[]).includes(
        body.zatcaEnvironment
      )
        ? body.zatcaEnvironment
        : current.zatcaEnvironment,
    });

    // Enforce Pakistan Non-Filer rule on BusinessProfile & EnterpriseSuite so POS & receipts immediately charge 0% tax and hide STRN/NTN/PRA ID
    const dbWithBp = scope.db as typeof scope.db & {
      businessProfile?: BusinessBrandingProfile;
      enterpriseSuite?: { businessProfile?: { taxMode?: string; ntn?: string; strn?: string; showTaxLineOnReceipt?: boolean } };
    };
    if (dbWithBp.businessProfile) {
      if (regime === 'PAKISTAN_NON_FILER') {
        dbWithBp.businessProfile.taxAuthority = 'NONE';
        dbWithBp.businessProfile.cashTaxBps = 0;
        dbWithBp.businessProfile.digitalTaxBps = 0;
        dbWithBp.businessProfile.ntn = '';
        dbWithBp.businessProfile.strn = '';
        dbWithBp.businessProfile.posRegistrationId = '';
      } else {
        dbWithBp.businessProfile.taxAuthority = regime;
        if (updated.ntn) dbWithBp.businessProfile.ntn = updated.ntn;
        if (updated.strn) dbWithBp.businessProfile.strn = updated.strn;
        if (updated.posId) dbWithBp.businessProfile.posRegistrationId = updated.posId;
      }
    }
    if (dbWithBp.enterpriseSuite?.businessProfile) {
      if (regime === 'PAKISTAN_NON_FILER') {
        dbWithBp.enterpriseSuite.businessProfile.taxMode = 'NONE';
        dbWithBp.enterpriseSuite.businessProfile.ntn = '';
        dbWithBp.enterpriseSuite.businessProfile.strn = '';
        dbWithBp.enterpriseSuite.businessProfile.showTaxLineOnReceipt = false;
      } else {
        dbWithBp.enterpriseSuite.businessProfile.taxMode = 'STANDARD_TAX';
        dbWithBp.enterpriseSuite.businessProfile.showTaxLineOnReceipt = true;
      }
    }

    scope.db.auditLogs.unshift({
      id: `aud-fisc-${Date.now()}`,
      timestamp: new Date().toISOString(),
      actor: scope.user?.name || 'Owner',
      role: scope.user?.role || 'OWNER',
      action: 'FISCAL_REGIME_UPDATED',
      detail:
        regime === 'PAKISTAN_NON_FILER'
          ? 'Switched to Pakistan Non-Filer Mode: 0% tax, STRN/NTN/PRA ID suppressed on POS & receipts.'
          : `Fiscal compliance regime set to ${regime} (${updated.endpointMode}).`,
      severity: 'INFO',
    });

    res.json({
      ok: true,
      nonFilerMode: isPakistanNonFiler(updated),
      config: {
        ...updated,
        cloudBearerToken: undefined,
        cloudBearerTokenConfigured: Boolean(updated.cloudBearerToken),
        zatcaPrivateKeyPem: undefined,
        zatcaPrivateKeyConfigured: Boolean(updated.zatcaPrivateKeyPem),
        zatcaCsidSecret: undefined,
        zatcaCsidConfigured: Boolean(updated.zatcaBinarySecurityToken && updated.zatcaCsidSecret),
      },
      context: deps.getPublicContext(),
    });
  });

  // POST /api/v1/fiscal-compliance/pakistan/health — Live Local IMS localhost:8524/api/IMSFiscal/Get check
  router.post('/pakistan/health', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const cfg = getTenantFiscalConfig(scope.tenantId);
    const baseUrl = String(req.body?.localImsUrl || cfg.localImsUrl || 'http://localhost:8524/api/IMSFiscal');
    const health = await checkLocalImsHealth(baseUrl);
    res.status(health.ok ? 200 : 502).json(health);
  });

  // POST /api/v1/fiscal-compliance/pakistan/dispatch — Real PRA/FBR/SRB/KPRA/BRA dispatch (or Non-Filer skip)
  router.post('/pakistan/dispatch', tillRoles, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const cfg = getTenantFiscalConfig(scope.tenantId);
    const body = (req.body || {}) as {
      orderNumber?: string;
      paymentMode?: 'CASH' | 'CARD' | 'MIXED';
      items?: FiscalInvoiceItemInput[];
      buyerName?: string;
      buyerPhone?: string;
      buyerNtn?: string;
    };
    const items: FiscalInvoiceItemInput[] =
      Array.isArray(body.items) && body.items.length > 0
        ? body.items
        : [{ code: 'ITEM-01', name: 'POS Sample Item', quantity: 1, unitPriceMinor: 100000, taxRatePct: 16 }];

    const result = await dispatchPakistanFiscalInvoice({
      cfg,
      orderNumber: body.orderNumber || `ORD-${Date.now().toString().slice(-6)}`,
      paymentMode: body.paymentMode || 'CASH',
      items,
      buyerName: body.buyerName,
      buyerPhone: body.buyerPhone,
      buyerNtn: body.buyerNtn,
    });

    res.json({ ok: !result.skipped ? Boolean(result.synced) : true, result });
  });

  // POST /api/v1/fiscal-compliance/zatca-phase1/qr — Strictly ZATCA Phase 1 (5-Tag TLV QR only)
  router.post('/zatca-phase1/qr', tillRoles, (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const cfg = getTenantFiscalConfig(scope.tenantId, scope.db.branchName);
    const body = (req.body || {}) as {
      sellerName?: string;
      vatNumber?: string;
      timestampIso?: string;
      totalWithVatSar?: string | number;
      vatTotalSar?: string | number;
    };
    const sellerName = String(body.sellerName || cfg.zatcaSellerName || scope.db.branchName || 'Restaurant').trim();
    const vatNumber = String(body.vatNumber || cfg.zatcaVatNumber || '300000000000003').trim();
    const totalWithVatSar = Number(body.totalWithVatSar ?? 115).toFixed(2);
    const vatTotalSar = Number(body.vatTotalSar ?? 15).toFixed(2);
    const timestampIso = body.timestampIso || new Date().toISOString().slice(0, 19) + 'Z';

    const generated = buildZatcaPhase1Qr({
      sellerName,
      vatNumber,
      timestampIso,
      totalWithVatSar,
      vatTotalSar,
    });
    res.json({
      ok: true,
      ...generated,
      decodedTags: decodeZatcaTlvQr(generated.qrBase64),
    });
  });

  // POST /api/v1/fiscal-compliance/zatca-phase2/generate-csr — ECDSA secp256k1 Keypair & CSR
  router.post('/zatca-phase2/generate-csr', adminOnly, (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const cfg = getTenantFiscalConfig(scope.tenantId, scope.db.branchName);
    const generated = generateZatcaPhase2KeypairAndCsr({
      tenantId: scope.tenantId,
      sellerName: String(req.body?.sellerName || cfg.zatcaSellerName || scope.db.branchName),
      vatNumber: String(req.body?.vatNumber || cfg.zatcaVatNumber || '300000000000003'),
      branchName: String(req.body?.branchName || scope.db.branchName || 'Main Branch'),
    });
    res.json({
      ok: true,
      publicKeyPem: generated.publicKeyPem,
      csrBase64: generated.csrBase64,
    });
  });

  // POST /api/v1/fiscal-compliance/zatca-phase2/onboard-csid — Fatoora OTP -> Compliance/Production CSID
  router.post('/zatca-phase2/onboard-csid', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const cfg = getTenantFiscalConfig(scope.tenantId);
    const otp = String(req.body?.otp || '').trim();
    const stage = req.body?.stage === 'PRODUCTION' ? 'PRODUCTION' : 'COMPLIANCE';
    if (stage === 'COMPLIANCE' && !otp) {
      res.status(400).json({ ok: false, error: 'OTP_REQUIRED', message: '6-digit Fatoora portal OTP is required.' });
      return;
    }
    const result = await onboardZatcaPhase2Csid({
      cfg,
      otp,
      stage,
      complianceRequestId: req.body?.complianceRequestId ? String(req.body.complianceRequestId) : undefined,
    });
    res.status(result.ok ? 200 : 502).json(result);
  });

  // POST /api/v1/fiscal-compliance/zatca-phase2/sign-and-submit — UBL 2.1 XML + ICV/PIH + ECDSA + 9-Tag TLV + Optional Fatoora Clearance/Reporting
  router.post('/zatca-phase2/sign-and-submit', tillRoles, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const body = (req.body || {}) as {
      invoiceNumber?: string;
      invoiceType?: 'SIMPLIFIED_B2C' | 'STANDARD_B2B';
      items?: FiscalInvoiceItemInput[];
      buyerName?: string;
      buyerVatNumber?: string;
      submitToFatoora?: boolean;
    };
    const items: FiscalInvoiceItemInput[] =
      Array.isArray(body.items) && body.items.length > 0
        ? body.items
        : [{ code: 'KSA-01', name: 'Grilled Chicken Mandi', quantity: 1, unitPriceMinor: 10000, taxRatePct: 15 }];

    const signed = signZatcaPhase2Invoice({
      tenantId: scope.tenantId,
      invoiceNumber: body.invoiceNumber || `INV-KSA-${Date.now().toString().slice(-6)}`,
      invoiceType: body.invoiceType === 'STANDARD_B2B' ? 'STANDARD_B2B' : 'SIMPLIFIED_B2C',
      items,
      buyerName: body.buyerName,
      buyerVatNumber: body.buyerVatNumber,
    });

    let submission = null;
    if (body.submitToFatoora) {
      const cfg = getTenantFiscalConfig(scope.tenantId);
      submission = await submitZatcaPhase2ToFatoora({ cfg, invoice: signed });
    }

    res.status(201).json({
      ok: true,
      invoice: signed,
      decodedTags: decodeZatcaTlvQr(signed.qrBase64),
      submission,
    });
  });

  return router;
}
