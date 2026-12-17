import crypto from 'node:crypto';
import type { GiftCard } from '../../src/types/rektrs.ts';

/**
 * Gift card security (Phase A trust fix).
 *
 * Codes are crypto-random and unguessable (the old REK-GC-#### space had
 * fewer than 9,000 possibilities). Every new card also gets a 4-digit PIN
 * that is shown once at issue and stored only as a hash. Full codes never
 * leave the server after issue: context/registry payloads carry a masked
 * code plus a stable id for status changes.
 */

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I/L/O/0/1 ambiguity

export function generateGiftCardCode(existingCodes: Iterable<string> = []): string {
  const taken = new Set([...existingCodes].map((c) => c.toUpperCase()));
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const bytes = crypto.randomBytes(12);
    const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
    const code = `ZB-GC-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
    if (!taken.has(code)) return code;
  }
  throw new Error('Could not generate a unique gift card code');
}

export function generateGiftCardPin(): string {
  return String(crypto.randomInt(1000, 10000));
}

export function hashGiftCardPin(code: string, pin: string): string {
  return crypto
    .createHash('sha256')
    .update(`zillbill-gift-card:${code.trim().toUpperCase()}:${pin.trim()}`)
    .digest('hex');
}

export function verifyGiftCardPin(card: GiftCard, pin: string | undefined): boolean {
  if (!card.pinHash) return true; // legacy card issued before PINs existed
  if (!pin) return false;
  const candidate = Buffer.from(hashGiftCardPin(card.code, pin));
  const stored = Buffer.from(card.pinHash);
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}

export function maskGiftCardCode(code: string): string {
  const clean = code.trim().toUpperCase();
  const last4 = clean.replace(/[^A-Z0-9]/g, '').slice(-4);
  return `•••• ${last4}`;
}

/** Public view of a card: masked code, no PIN hash, stable id for actions. */
export function publicGiftCard(card: GiftCard): GiftCard {
  const { pinHash: _pinHash, ...rest } = card;
  return { ...rest, id: card.id || `gc-${maskGiftCardCode(card.code).slice(-4).toLowerCase()}`, code: maskGiftCardCode(card.code) };
}

export type GiftCardRedeemCheck =
  | { ok: true }
  | { ok: false; error: string; message: string };

/**
 * Status/expiry/PIN enforcement at redemption. Frozen, voided, redeemed and
 * expired cards can never be spent, online or offline.
 */
export function checkGiftCardRedeemable(
  card: GiftCard,
  pin: string | undefined,
  now: Date = new Date()
): GiftCardRedeemCheck {
  const status = card.status || (card.balancePaisa > 0 ? 'ACTIVE' : 'REDEEMED');
  if (status === 'FROZEN') {
    return { ok: false, error: 'GIFT_CARD_FROZEN', message: 'This gift card is frozen and cannot be redeemed.' };
  }
  if (status === 'VOIDED') {
    return { ok: false, error: 'GIFT_CARD_VOIDED', message: 'This gift card has been voided.' };
  }
  if (status === 'REDEEMED' || card.balancePaisa <= 0) {
    return { ok: false, error: 'GIFT_CARD_REDEEMED', message: 'This gift card has no remaining balance.' };
  }
  if (card.expiresAt) {
    const expiry = new Date(card.expiresAt);
    if (!Number.isNaN(expiry.getTime()) && expiry.getTime() < now.getTime()) {
      return { ok: false, error: 'GIFT_CARD_EXPIRED', message: 'This gift card has expired.' };
    }
  }
  if (!verifyGiftCardPin(card, pin)) {
    return {
      ok: false,
      error: 'GIFT_CARD_PIN_INVALID',
      message: 'Enter the gift card code and its 4-digit PIN exactly as issued.',
    };
  }
  return { ok: true };
}

/** Tender reference format: "CODE" (legacy) or "CODE:PIN" (new cards). */
export function parseGiftCardReference(reference: string | undefined): { code: string; pin?: string } {
  const raw = (reference || '').trim();
  const idx = raw.lastIndexOf(':');
  if (idx > 0 && /^\d{4}$/.test(raw.slice(idx + 1).trim())) {
    return { code: raw.slice(0, idx).trim().toUpperCase(), pin: raw.slice(idx + 1).trim() };
  }
  return { code: raw.toUpperCase() };
}
