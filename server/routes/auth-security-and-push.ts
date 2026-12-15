import { DurableTenantStore } from '../services/durable-module-store.ts';
import express, { type Request, type Response } from 'express';
import {
  buildTotpOtpAuthUri,
  emitPushNotification,
  generateRecoveryCodes,
  generateSixDigitOtp,
  generateTotpSecret,
  hashSecretCode,
  listNotificationsForAudience,
  markAllNotificationsRead,
  markNotificationRead,
  registerNotificationSseClient,
  verifyTotpCode,
  type NotificationAudience,
  type PasswordOtpRecord,
  type TwoFactorRecord,
} from '../services/auth-security-and-push.ts';
import { getSuperAdminSuiteState } from './super-admin-suite.ts';
import { renderHtmlTemplate, sendEmailViaSmtp } from '../services/super-admin-suite.ts';

const otpStore = new DurableTenantStore<PasswordOtpRecord>('auth_password_otps');
const twoFactorStore = new DurableTenantStore<TwoFactorRecord>('auth_two_factor');

export function isTwoFactorEnabledForEmail(email: string): boolean {
  const rec = twoFactorStore.get(email.trim().toLowerCase());
  return Boolean(rec?.enabled);
}

export function createSecurityAndPushRouter(deps?: {
  onPasswordReset?: (email: string, newPassword: string) => Promise<boolean> | boolean;
  onSendWhatsappOtp?: (phone: string, message: string) => void;
}) {
  const router = express.Router();

  // --- REAL-TIME CROSS-DASHBOARD PUSH NOTIFICATIONS ---
  router.get('/notifications', (req: Request, res: Response) => {
    const audience = (String(req.query.audience || 'ALL').toUpperCase() as NotificationAudience) || 'ALL';
    const items = listNotificationsForAudience(audience);
    res.json({
      audience,
      unreadCount: items.filter((i) => !i.read).length,
      notifications: items,
    });
  });

  router.get('/notifications/stream', (req: Request, res: Response) => {
    const audience = (String(req.query.audience || 'ALL').toUpperCase() as NotificationAudience) || 'ALL';
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ audience, connectedAt: new Date().toISOString() })}\n\n`);

    const cleanup = registerNotificationSseClient(res, audience);
    const keepalive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepalive);
        cleanup();
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepalive);
      cleanup();
    });
  });

  router.post('/notifications', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      audience?: NotificationAudience;
      severity?: 'INFO' | 'WARNING' | 'CRITICAL';
      category?: 'PRICE_CHANGE' | 'ORDER' | 'SLA_ERROR' | 'SYSTEM' | 'SECURITY' | 'DELIVERY';
      title?: string;
      body?: string;
      actionUrl?: string;
    };
    if (!body.title?.trim() || !body.body?.trim()) {
      res.status(400).json({ error: 'INVALID_NOTIFICATION', message: 'Title and body are required.' });
      return;
    }
    const notif = emitPushNotification({
      audience: body.audience || 'ALL',
      severity: body.severity || 'INFO',
      category: body.category || 'SYSTEM',
      title: body.title,
      body: body.body,
      actionUrl: body.actionUrl,
    });
    res.status(201).json({ notification: notif });
  });

  router.post('/notifications/:id/read', (req: Request, res: Response) => {
    const ok = markNotificationRead(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'NOTIFICATION_NOT_FOUND' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', (req: Request, res: Response) => {
    const audience = (String(req.body?.audience || 'ALL').toUpperCase() as NotificationAudience) || 'ALL';
    const markedCount = markAllNotificationsRead(audience);
    res.json({ ok: true, markedCount });
  });

  // --- FORGOT PASSWORD VIA SMTP EMAIL + SENDQON WHATSAPP OTP ---
  router.post('/forgot-password/request', async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      email?: string;
      phone?: string;
      channel?: 'EMAIL' | 'WHATSAPP' | 'BOTH';
    };
    const email = body.email?.trim().toLowerCase() || '';
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'VALID_EMAIL_REQUIRED', message: 'Please enter a valid work email address.' });
      return;
    }

    const channel = body.channel || (body.phone?.trim() ? 'BOTH' : 'EMAIL');
    const otp = generateSixDigitOtp();
    const record: PasswordOtpRecord = {
      email,
      phone: body.phone?.trim() || undefined,
      otpHash: hashSecretCode(otp),
      channel,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
      createdAt: new Date().toISOString(),
    };
    otpStore.set(email, record);

    const saState = getSuperAdminSuiteState();
    let emailDeliveryStatus = 'SKIPPED';
    let whatsappDeliveryStatus = 'SKIPPED';

    if (channel === 'EMAIL' || channel === 'BOTH') {
      const otpTpl = saState.emailTemplates.find((t) => t.key === 'auth_otp');
      const html = otpTpl
        ? renderHtmlTemplate(otpTpl.htmlBody, { otp_code: otp, owner_name: email.split('@')[0] })
        : `<p>Your Zill Bill password reset OTP is <strong>${otp}</strong>. Valid for 10 minutes.</p>`;
      const smtpRes = await sendEmailViaSmtp(saState.smtp, {
        to: email,
        subject: 'Zill Bill Password Reset Verification Code',
        html,
      });
      emailDeliveryStatus = smtpRes.status;
    }

    if ((channel === 'WHATSAPP' || channel === 'BOTH') && record.phone) {
      deps?.onSendWhatsappOtp?.(
        record.phone,
        `Zill Bill Security OTP: ${otp}. Use this code within 10 minutes to reset your password.`
      );
      whatsappDeliveryStatus = saState.sendqon.enabled ? 'SENT_SENDQON' : 'QUEUED_DRY_RUN';
    }

    const isDryRun = emailDeliveryStatus === 'DRY_RUN_LOGGED' || whatsappDeliveryStatus === 'QUEUED_DRY_RUN';
    res.json({
      ok: true,
      email,
      channel,
      expiresInSeconds: 600,
      emailDeliveryStatus,
      whatsappDeliveryStatus,
      // In non-production dry-run mode (when live SMTP isn't configured), return previewOtp so owner can test seamlessly
      previewOtp: isDryRun && process.env.NODE_ENV !== 'production' ? otp : undefined,
    });
  });

  router.post('/forgot-password/reset', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { email?: string; otp?: string; newPassword?: string };
    const email = body.email?.trim().toLowerCase() || '';
    const otp = body.otp?.trim() || '';
    const newPassword = body.newPassword || '';

    if (!email || !otp || newPassword.length < 8) {
      res.status(400).json({
        error: 'INVALID_RESET_PAYLOAD',
        message: 'Email, 6-digit OTP, and a new password (min 8 characters) are required.',
      });
      return;
    }

    const record = otpStore.get(email);
    if (!record) {
      res.status(400).json({ error: 'OTP_NOT_FOUND', message: 'No active reset request found. Request a new OTP.' });
      return;
    }
    if (Date.now() > record.expiresAt) {
      otpStore.delete(email);
      res.status(400).json({ error: 'OTP_EXPIRED', message: 'Verification code expired. Please request a new one.' });
      return;
    }
    if (record.attempts >= 5) {
      otpStore.delete(email);
      res.status(429).json({ error: 'OTP_LOCKED', message: 'Too many invalid attempts. Request a new OTP.' });
      return;
    }

    record.attempts += 1;
    if (hashSecretCode(otp) !== record.otpHash) {
      res.status(400).json({ error: 'INVALID_OTP', message: 'Incorrect verification code.' });
      return;
    }

    otpStore.delete(email);
    const updated = deps?.onPasswordReset ? await deps.onPasswordReset(email, newPassword) : false;
    if (!updated) {
      res.status(404).json({
        error: 'ACCOUNT_NOT_FOUND',
        message: 'No account found for this email. Please sign up or check the email address.',
      });
      return;
    }
    emitPushNotification({
      audience: 'TENANT',
      severity: 'INFO',
      category: 'SECURITY',
      title: 'Password Reset Completed',
      body: `Password was successfully reset for ${email} via OTP verification.`,
    });

    res.json({ ok: true, updated, message: 'Password updated successfully. You can now sign in.' });
  });

  // --- TOTP 2FA (AUTHENTICATOR APP + RECOVERY CODES) ---
  router.get('/2fa/status', (req: Request, res: Response) => {
    const email = String(req.query.email || '').trim().toLowerCase();
    const rec = email ? twoFactorStore.get(email) : undefined;
    res.json({
      email,
      enabled: Boolean(rec?.enabled),
      enrolledAt: rec?.enrolledAt || null,
      verifiedAt: rec?.verifiedAt || null,
      remainingRecoveryCodes: rec?.recoveryCodeHashes.length || 0,
    });
  });

  router.post('/2fa/setup', (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'VALID_EMAIL_REQUIRED' });
      return;
    }
    const secretBase32 = generateTotpSecret();
    const recoveryCodes = generateRecoveryCodes(8);
    const rec: TwoFactorRecord = {
      email,
      secretBase32,
      enabled: false,
      recoveryCodeHashes: recoveryCodes.map(hashSecretCode),
      enrolledAt: new Date().toISOString(),
    };
    twoFactorStore.set(email, rec);
    res.json({
      ok: true,
      email,
      secretBase32,
      otpauthUri: buildTotpOtpAuthUri(email, secretBase32, 'ZillBill'),
      recoveryCodes,
    });
  });

  router.post('/2fa/verify', (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();
    const rec = twoFactorStore.get(email);
    if (!rec) {
      res.status(404).json({ error: 'TWO_FA_NOT_SETUP', message: '2FA has not been initialized for this account.' });
      return;
    }

    let valid = verifyTotpCode(rec.secretBase32, code);
    let usedRecoveryCode = false;

    if (!valid && code.toUpperCase().startsWith('ZB-')) {
      const h = hashSecretCode(code);
      const idx = rec.recoveryCodeHashes.indexOf(h);
      if (idx !== -1) {
        rec.recoveryCodeHashes.splice(idx, 1);
        valid = true;
        usedRecoveryCode = true;
      }
    }

    if (!valid) {
      res.status(400).json({ error: 'INVALID_2FA_CODE', message: 'Invalid 6-digit authenticator or recovery code.' });
      return;
    }

    rec.enabled = true;
    rec.verifiedAt = new Date().toISOString();
    res.json({
      ok: true,
      enabled: true,
      usedRecoveryCode,
      remainingRecoveryCodes: rec.recoveryCodeHashes.length,
    });
  });

  router.post('/2fa/disable', (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    twoFactorStore.delete(email);
    res.json({ ok: true, enabled: false });
  });

  return router;
}
