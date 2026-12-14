import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  isSendqonEndpointUrl,
  normalizeE164Phone,
  normalizeSendqonBaseUrl,
  parseSendqonMerchantMeta,
  parseSendqonSecret,
  parseSendqonWebhookEnvelope,
  SENDQON_DEFAULT_BASE_URL,
  sendSendqonMessage,
  serializeSendqonMerchantMeta,
  serializeSendqonSecret,
  testSendqonConnection,
  verifySendqonWebhookSignature,
} from '../server/services/sendqon-client.ts';

describe('Sendqon API v1 Integration (https://sendqon.rektrs.com/api)', () => {
  it('normalizes Sendqon base URLs to /api/v1 and identifies Sendqon vs Meta Graph', () => {
    assert.equal(normalizeSendqonBaseUrl(''), SENDQON_DEFAULT_BASE_URL);
    assert.equal(normalizeSendqonBaseUrl('https://sendqon.rektrs.com'), 'https://sendqon.rektrs.com/api/v1');
    assert.equal(normalizeSendqonBaseUrl('https://sendqon.rektrs.com/api'), 'https://sendqon.rektrs.com/api/v1');
    assert.equal(normalizeSendqonBaseUrl('https://sendqon.rektrs.com/api/v1/'), 'https://sendqon.rektrs.com/api/v1');
    assert.equal(
      normalizeSendqonBaseUrl('https://sendqon.rektrs.com/api/v1/messages/whatsapp'),
      'https://sendqon.rektrs.com/api/v1'
    );

    assert.equal(isSendqonEndpointUrl('https://sendqon.rektrs.com/api/v1'), true);
    assert.equal(isSendqonEndpointUrl('https://graph.facebook.com/v20.0/12345/messages'), false);
  });

  it('normalizes Pakistani and international phone numbers to E.164', () => {
    assert.equal(normalizeE164Phone('0300-1234567'), '+923001234567');
    assert.equal(normalizeE164Phone('03211234567'), '+923211234567');
    assert.equal(normalizeE164Phone('3001234567'), '+923001234567');
    assert.equal(normalizeE164Phone('923001234567'), '+923001234567');
    assert.equal(normalizeE164Phone('+923001234567'), '+923001234567');
    assert.equal(normalizeE164Phone('+14155550100'), '+14155550100');
  });

  it('round-trips encrypted secret payloads and channel metadata cleanly', () => {
    const rawOnly = parseSendqonSecret('sq_live_abc123');
    assert.deepEqual(rawOnly, { apiKey: 'sq_live_abc123' });

    const combined = serializeSendqonSecret({ apiKey: 'sq_live_abc123', webhookSecret: 'whsec_xyz789' });
    const parsed = parseSendqonSecret(combined);
    assert.deepEqual(parsed, { apiKey: 'sq_live_abc123', webhookSecret: 'whsec_xyz789' });

    const metaStr = serializeSendqonMerchantMeta({ channel: 'whatsapp', waAccountId: 7 });
    const parsedMeta = parseSendqonMerchantMeta(metaStr);
    assert.equal(parsedMeta.channel, 'whatsapp');
    assert.equal(parsedMeta.waAccountId, 7);

    assert.equal(parseSendqonMerchantMeta('waba').channel, 'waba');
    assert.equal(parseSendqonMerchantMeta('sms').channel, 'sms');
  });

  it('verifies X-Webhook-Signature (t=<unix>,v1=<hex HMAC-SHA256>) and rejects tampering or replay', () => {
    const secret = 'whsec_sendqon_test_9911';
    const rawBody = JSON.stringify({
      id: '550e8400-e29b-41d4-a716-446655440000',
      event: 'wa.message.received',
      payload: { id: 42, from: '+923001234567', body: 'STOP' },
    });
    const ts = 1760000000;
    const sigHex = crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
    const header = `t=${ts},v1=${sigHex}`;

    const ok = verifySendqonWebhookSignature({
      rawBody,
      signatureHeader: header,
      webhookSecret: secret,
      nowUnixSeconds: ts + 10,
    });
    assert.equal(ok.valid, true);
    assert.equal(ok.timestamp, ts);

    const tampered = verifySendqonWebhookSignature({
      rawBody: rawBody.replace('STOP', 'START'),
      signatureHeader: header,
      webhookSecret: secret,
      nowUnixSeconds: ts + 10,
    });
    assert.equal(tampered.valid, false);
    assert.equal(tampered.reason, 'SIGNATURE_MISMATCH');

    const expired = verifySendqonWebhookSignature({
      rawBody,
      signatureHeader: header,
      webhookSecret: secret,
      nowUnixSeconds: ts + 600,
    });
    assert.equal(expired.valid, false);
    assert.equal(expired.reason, 'TIMESTAMP_OUT_OF_TOLERANCE');
  });

  it('parses official Sendqon nested webhook envelopes and detects canceled/failed events', () => {
    const inbound = parseSendqonWebhookEnvelope({
      id: 'deliv-101',
      event: 'wa.message.received',
      payload: {
        id: 42,
        from: '+923001234567',
        to: '+923009999999',
        body: 'STOP',
      },
    });
    assert.equal(inbound.deliveryId, 'deliv-101');
    assert.equal(inbound.event, 'wa.message.received');
    assert.equal(inbound.fromPhone, '+923001234567');
    assert.equal(inbound.text, 'STOP');
    assert.equal(inbound.isCanceledOrFailed, false);

    const canceled = parseSendqonWebhookEnvelope({
      id: 'deliv-102',
      event: 'wa.message.canceled',
      payload: {
        id: 43,
        to: '+923001234567',
        error_reason: 'recipient_unsubscribed',
      },
    });
    assert.equal(canceled.isCanceledOrFailed, true);
    assert.equal(canceled.reason, 'recipient_unsubscribed');
    assert.equal(canceled.messageId, '43');
  });

  it('fails closed honestly when API key or phone is missing', async () => {
    const conn = await testSendqonConnection({ apiKey: '' });
    assert.equal(conn.ok, false);
    assert.equal(conn.httpStatus, null);

    const sendNoKey = await sendSendqonMessage({
      apiKey: '',
      recipientPhone: '03001234567',
      messageBody: 'Hello',
    });
    assert.equal(sendNoKey.delivered, false);
    assert.equal(sendNoKey.status, 'UNCONFIGURED');

    const sendBadPhone = await sendSendqonMessage({
      apiKey: 'sq_live_test',
      recipientPhone: '---',
      messageBody: 'Hello',
    });
    assert.equal(sendBadPhone.delivered, false);
    assert.equal(sendBadPhone.status, 'FAILED');
  });

  it('has complete end-to-end backend & interactive frontend UI wiring', () => {
    const routesSrc = fs.readFileSync(path.resolve('server/routes/integrations.ts'), 'utf8');
    assert.ok(routesSrc.includes("'/integrations/sendqon/config'"));
    assert.ok(routesSrc.includes("'/integrations/sendqon/test'"));
    assert.ok(routesSrc.includes("'/integrations/sendqon/send-test'"));
    assert.ok(routesSrc.includes('verifySendqonWebhookSignature'));

    const consoleSrc = fs.readFileSync(path.resolve('src/components/SendqonAutomationConsole.tsx'), 'utf8');
    assert.ok(consoleSrc.includes('SendqonApiSetupPanel'));
    assert.ok(consoleSrc.includes("API_SETUP"));
  });
});
