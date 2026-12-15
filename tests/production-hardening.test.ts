import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Request, Response } from 'express';

import {
  getAppOperatingMode,
  isLocalDevFallbackAllowed,
  isStrictProductionMode,
  ProductionDatabaseRequiredError,
} from '../server/services/runtime-mode.ts';
import {
  getLocalPosStore,
  resetLocalFallbackStoreForTests,
  resolveDevDataDir,
} from '../src/db/local-fallback-store.ts';
import {
  assertSqlConfiguredForProduction,
  buildPoolConfig,
  resolvePostgresSslConfig,
} from '../src/db/index.ts';
import { checkDatabaseHealth } from '../src/db/repository.ts';
import { redactLogData } from '../server/services/logger.ts';
import {
  buildContentSecurityPolicy,
  isTrustedHttpsRequest,
  resolveTrustedClientIp,
  resolveTrustedRequestHost,
  safeOutboundFetch,
  securityHeadersMiddleware,
  validateOutboundHttpUrl,
} from '../server/services/security.ts';
import {
  decryptByocSecret,
  decryptSecret,
  encryptByocSecret,
  encryptSecret,
  getActiveVaultKeyVersion,
  needsKeyRotation,
  rotateEncryptedEnvelope,
} from '../src/lib/crypto-vault.ts';
import {
  __resetFiscalOutboxForTests,
  enqueueIntegrationOutboxJob,
  markOutboxJobAttempt,
} from '../server/services/fiscal-outbox.ts';
import {
  discoverMigrations,
  normalizeMigrationSqlForTransaction,
} from '../scripts/migrate.ts';
import { computeDualTax } from '../src/utils/money.ts';

function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => T): T {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    prev[key] = process.env[key];
    if (overrides[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = overrides[key];
    }
  }
  try {
    return fn();
  } finally {
    for (const key of Object.keys(overrides)) {
      if (prev[key] === undefined) delete process.env[key];
      else process.env[key] = prev[key];
    }
  }
}

async function withEnvAsync<T>(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<T>
): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    prev[key] = process.env[key];
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(overrides)) {
      if (prev[key] === undefined) delete process.env[key];
      else process.env[key] = prev[key];
    }
  }
}

test('Sec 2: Operational JSON files are absent from repo and dev fallback stays strictly outside repo root', () => {
  const repoRoot = path.resolve(process.cwd());
  for (const rel of ['data/rektrs-db.json', 'data/rektrs-local-store.json', 'data/zillbill-control-state.json']) {
    assert.equal(fs.existsSync(path.join(repoRoot, rel)), false, `${rel} must not exist in source tree`);
  }

  const devDir = resolveDevDataDir();
  assert.equal(
    devDir.startsWith(repoRoot + path.sep) || devDir === repoRoot,
    false,
    `Dev data dir (${devDir}) must live outside repository root (${repoRoot})`
  );

  // Even if someone misconfigures RESTU_DEV_DATA_DIR inside repo, resolver rejects it and uses OS temp dir
  withEnv({ RESTU_DEV_DATA_DIR: path.join(repoRoot, 'data') }, () => {
    const guarded = resolveDevDataDir();
    assert.equal(guarded.startsWith(repoRoot + path.sep), false);
  });
});

test('Sec 6: Strict production mode fails closed (503) without PostgreSQL and forbids local JSON fallback', async () => {
  await withEnvAsync(
    {
      NODE_ENV: 'production',
      APP_MODE: 'development', // NODE_ENV=production MUST always win
      DATABASE_URL: undefined,
      SQL_HOST: undefined,
      SQL_DB_NAME: undefined,
    },
    async () => {
      resetLocalFallbackStoreForTests();
      assert.equal(getAppOperatingMode(), 'production');
      assert.equal(isStrictProductionMode(), true);
      assert.equal(isLocalDevFallbackAllowed(), false);

      assert.throws(() => assertSqlConfiguredForProduction(), ProductionDatabaseRequiredError);
      assert.throws(() => getLocalPosStore(), (err: unknown) => {
        return err instanceof ProductionDatabaseRequiredError && err.statusCode === 503;
      });

      const health = await checkDatabaseHealth();
      assert.equal(health.ok, false);
      assert.equal(health.mode, 'postgresql');
    }
  );
});

test('Sec 12: PostgreSQL TLS defaults ON with verify in production for remote hosts and configures timeouts', () => {
  withEnv(
    {
      NODE_ENV: 'production',
      SQL_SSL: undefined,
      SQL_SSL_REJECT_UNAUTHORIZED: undefined,
      DATABASE_URL: 'postgres://restu_app:secret@db.internal.example.com:5432/restu',
      SQL_STATEMENT_TIMEOUT_MS: '12000',
      SQL_QUERY_TIMEOUT_MS: '18000',
    },
    () => {
      const ssl = resolvePostgresSslConfig();
      assert.ok(ssl && typeof ssl === 'object');
      assert.equal((ssl as { rejectUnauthorized?: boolean }).rejectUnauthorized, true);
      const cfg = buildPoolConfig();
      assert.equal(cfg.statement_timeout, 12000);
      assert.equal(cfg.query_timeout, 18000);
    }
  );

  withEnv({ NODE_ENV: 'production', SQL_SSL: 'false' }, () => {
    assert.equal(resolvePostgresSslConfig(), false);
  });
});

test('Sec 4: Trusted proxy CIDR enforcement blocks X-Forwarded-For/Host spoofing from untrusted peers', () => {
  withEnv({ TRUSTED_PROXY_CIDRS: '127.0.0.1/32,172.16.0.0/12' }, () => {
    // Untrusted public client tries to spoof X-Forwarded-For, Host, and Proto
    const spoofedReq = {
      socket: { remoteAddress: '203.0.113.77' },
      secure: false,
      headers: {
        host: 'app.restu.pk',
        'x-forwarded-for': '198.51.100.1',
        'x-forwarded-host': 'evil.attacker.example',
        'x-forwarded-proto': 'https',
      },
    } as unknown as Request;

    assert.equal(resolveTrustedClientIp(spoofedReq), '203.0.113.77');
    assert.equal(resolveTrustedRequestHost(spoofedReq), 'app.restu.pk');
    assert.equal(isTrustedHttpsRequest(spoofedReq), false);

    // Trusted Caddy reverse proxy on Docker bridge 172.18.0.5
    const proxiedReq = {
      socket: { remoteAddress: '::ffff:172.18.0.5' },
      secure: false,
      headers: {
        host: 'app:3000',
        'x-forwarded-for': '198.51.100.42, 172.18.0.5',
        'x-forwarded-host': 'lahore.restu.pk',
        'x-forwarded-proto': 'https',
      },
    } as unknown as Request;

    assert.equal(resolveTrustedClientIp(proxiedReq), '198.51.100.42');
    assert.equal(resolveTrustedRequestHost(proxiedReq), 'lahore.restu.pk');
    assert.equal(isTrustedHttpsRequest(proxiedReq), true);
  });
});

test('Sec 4: Security headers middleware sets CSP, HSTS on HTTPS, X-Frame-Options in prod, and nosniff', () => {
  withEnv({ NODE_ENV: 'production', EMBEDDED_IFRAME_PREVIEW: 'false', TRUSTED_PROXY_CIDRS: '127.0.0.1/32' }, () => {
    const headers: Record<string, string> = {};
    const req = {
      secure: true,
      socket: { remoteAddress: '127.0.0.1' },
      headers: {},
    } as unknown as Request;
    const res = {
      setHeader(name: string, val: string) {
        headers[name.toLowerCase()] = val;
      },
    } as unknown as Response;

    let nextCalled = false;
    securityHeadersMiddleware(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['x-frame-options'], 'DENY');
    assert.ok(headers['content-security-policy'].includes("frame-ancestors 'none'"));
    assert.ok(headers['strict-transport-security'].includes('max-age=31536000'));
    assert.ok(buildContentSecurityPolicy().includes("object-src 'none'"));
  });
});

test('Sec 13: Structured logger redacts secrets, tokens, DB credentials, and masks PII recursively', () => {
  const redacted = redactLogData({
    password: 'super-secret-password',
    pinHash: 'scrypt:abc:def',
    authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456.signature123456',
    nested: {
      apiKey: 'sk_live_1234567890',
      databaseUrl: 'postgres://restu_app:MySecretPass!@10.0.0.5:5432/restu',
      rawMessage: 'Failed auth with rek.eyJpZCI6IjEyMyJ9.signature123456 and postgres://u:p@host/db',
    },
    email: 'owner@lahorebbq.pk',
    phone: '+923001234567',
    safeField: 'ORD-10042',
  }) as Record<string, unknown>;

  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.pinHash, '[REDACTED]');
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.email, 'ow***@lahorebbq.pk');
  assert.equal(redacted.phone, '+92****67');
  assert.equal(redacted.safeField, 'ORD-10042');

  const nested = redacted.nested as Record<string, string>;
  assert.equal(nested.apiKey, '[REDACTED]');
  assert.equal(nested.databaseUrl, '[REDACTED]');
  assert.equal(nested.rawMessage.includes('signature123456'), false);
  assert.equal(nested.rawMessage.includes('u:p@'), false);
});

test('Sec 9: Versioned key-ring supports zero-downtime key rotation and cross-version decryption', () => {
  const keyV1 = 'v1-primary-secret-key-at-least-32-characters-long-0001';
  const keyV2 = 'v2-rotated-secret-key-at-least-32-characters-long-0002';

  // Encrypt initially under v1
  let v1Envelope!: ReturnType<typeof encryptByocSecret>;
  let v1Compact = '';
  withEnv(
    {
      BYOC_ENCRYPTION_KEYS: `v1=${keyV1}`,
      BYOC_ACTIVE_KEY_VERSION: 'v1',
      BYOC_ENCRYPTION_KEY: undefined,
    },
    () => {
      assert.equal(getActiveVaultKeyVersion(), 'v1');
      v1Envelope = encryptByocSecret('fp_live_secret_token_991');
      v1Compact = encryptSecret('webhook_hmac_secret_abc');
      assert.equal(v1Envelope.keyVersion, 'v1');
      assert.ok(v1Compact.startsWith('v1:'));
    }
  );

  // Introduce v2 as active while keeping v1 in decryption ring
  withEnv(
    {
      BYOC_ENCRYPTION_KEYS: `v2=${keyV2},v1=${keyV1}`,
      BYOC_ACTIVE_KEY_VERSION: 'v2',
      BYOC_ENCRYPTION_KEY: undefined,
    },
    () => {
      assert.equal(getActiveVaultKeyVersion(), 'v2');
      assert.equal(decryptByocSecret(v1Envelope), 'fp_live_secret_token_991');
      assert.equal(decryptSecret(v1Compact), 'webhook_hmac_secret_abc');
      assert.equal(needsKeyRotation(v1Envelope), true);

      const rotated = rotateEncryptedEnvelope(v1Envelope);
      assert.equal(rotated.rotated, true);
      assert.equal(rotated.fromVersion, 'v1');
      assert.equal(rotated.toVersion, 'v2');
      assert.equal(needsKeyRotation(rotated.envelope), false);
      assert.equal(decryptByocSecret(rotated.envelope), 'fp_live_secret_token_991');

      const v2Compact = encryptSecret('new_stripe_secret');
      assert.ok(v2Compact.startsWith('v2:'));
      assert.equal(decryptSecret(v2Compact), 'new_stripe_secret');
    }
  );
});

test('Sec 9: SSRF guard blocks metadata, RFC1918, IPv6-mapped hex, decimal/octal/hex IPs, and 302 redirects to metadata', async () => {
  const blockedUrls = [
    'http://127.0.0.1:8080/admin',
    'http://localhost:5432/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://10.0.0.15/internal',
    'http://172.16.0.8/secret',
    'http://192.168.1.50/router',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[::ffff:a9fe:a9fe]/latest/meta-data/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'https://user:pass@api.example.com/hook',
  ];

  for (const url of blockedUrls) {
    const res = await validateOutboundHttpUrl(url, { skipDnsLookup: true });
    assert.equal(res.ok, false, `Expected SSRF guard to block: ${url}`);
  }

  // Live redirect SSRF PoC: local server returns 302 -> 169.254.169.254 (metadata IP)
  const server = http.createServer((_req, res) => {
    res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    await assert.rejects(
      () =>
        safeOutboundFetch(`http://127.0.0.1:${port}/start`, {
          allowLocalhost: true,
          requireHttpsInProd: false,
          timeoutMs: 3000,
        }),
      /SSRF protection|Blocked private/i
    );
  } finally {
    server.close();
  }
});

test('Sec 7: Migration discovery loads 001..010 in strict order with SHA-256 checksums and strips outer BEGIN/COMMIT', () => {
  const migrations = discoverMigrations(path.resolve(process.cwd(), 'migrations'));
  assert.ok(migrations.length >= 10, `Expected >= 10 migrations, found ${migrations.length}`);
  assert.equal(migrations[0].version, '001');
  assert.equal(migrations[migrations.length - 1].version, '016');

  for (const m of migrations) {
    assert.match(m.checksumSha256, /^[0-9a-f]{64}$/);
  }

  const normalized = normalizeMigrationSqlForTransaction('-- header\nBEGIN;\nCREATE TABLE t(id INT);\nCOMMIT;\n');
  assert.equal(/^\s*BEGIN\s*;/i.test(normalized), false);
  assert.equal(/COMMIT\s*;\s*$/i.test(normalized), false);
  assert.ok(normalized.includes('CREATE TABLE t(id INT);'));
});

test('Sec 10-11: Durable outbox enforces idempotency deduplication, backoff retries, dead-lettering, and honest provider states', () => {
  __resetFiscalOutboxForTests();
  const job1 = enqueueIntegrationOutboxJob({
    tenantId: 'tenant-ops',
    providerId: 'FOODPANDA',
    jobType: 'AGGREGATOR_CATALOG_PUSH',
    referenceId: 'cat-1',
    idempotencyKey: 'cat-push-tenant-ops-v1',
    payload: { items: 12 },
    maxAttempts: 2,
  });
  assert.equal(job1.providerState, 'JOB_QUEUED');

  // Duplicate idempotencyKey returns the exact existing job instead of duplicating
  const dup = enqueueIntegrationOutboxJob({
    tenantId: 'tenant-ops',
    providerId: 'FOODPANDA',
    jobType: 'AGGREGATOR_CATALOG_PUSH',
    referenceId: 'cat-1',
    idempotencyKey: 'cat-push-tenant-ops-v1',
    payload: { items: 12 },
    maxAttempts: 2,
  });
  assert.equal(dup.id, job1.id);

  // Attempt 1 fails -> RETRYING with honest FAILED providerState
  const r1 = markOutboxJobAttempt('tenant-ops', job1.id, {
    ok: false,
    httpStatus: 503,
    error: 'Upstream Foodpanda gateway 503',
  });
  assert.equal(r1?.status, 'RETRYING');
  assert.equal(r1?.providerState, 'FAILED');
  assert.equal(r1?.deadLetteredAt, null);

  // Attempt 2 exhausts maxAttempts -> DEAD_LETTER with reason recorded
  const r2 = markOutboxJobAttempt('tenant-ops', job1.id, {
    ok: false,
    httpStatus: 502,
    error: 'Persistent upstream 502',
  });
  assert.equal(r2?.status, 'DEAD_LETTER');
  assert.equal(r2?.providerState, 'FAILED');
  assert.ok(r2?.deadLetteredAt);
  assert.equal(r2?.deadLetterReason, 'Persistent upstream 502');
});

test('Sec 8: Exact 64-bit safe integer minor-unit calculations handle amounts above 32-bit INT_MAX cleanly', () => {
  // PKR 50,000,000.00 = 5,000,000,000 paisa (> 2,147,483,647 INT32_MAX)
  const largeNetPaisa = 5_000_000_000;
  const result = computeDualTax(largeNetPaisa, [
    { id: 'tl-1', method: 'CARD', amountPaisa: 5_400_000_000 },
  ]);
  assert.equal(Number.isSafeInteger(result.taxPaisa), true);
  assert.equal(Number.isSafeInteger(result.digitalTaxPaisa), true);
  assert.equal(result.taxPaisa, 400_000_000); // 8% (800 bps) default digital card tax
  assert.equal(result.digitalTaxPaisa, 400_000_000);
  assert.equal(result.cashTaxPaisa, 0);
});

test('Production pilot: critical writes awaited, archived tenants blocked, PWA precache trimmed', () => {
  const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  const viteSrc = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8');
  // Mutating responses wait for snapshot persistence; failure is honest 500.
  assert.match(serverSrc, /awaitCriticalWritesMiddleware/);
  assert.match(serverSrc, /PERSIST_FAILED/);
  assert.match(serverSrc, /app\.use\(awaitCriticalWritesMiddleware\)/);
  // Archived demo/sample tenants are blocked and cannot be resurrected by sync.
  assert.match(serverSrc, /TENANT_ARCHIVED/);
  assert.match(serverSrc, /existingMeta\.status === 'ARCHIVED'\) return/);
  // Precache is app-shell only; heavy imagery is runtime-cached.
  assert.match(viteSrc, /globIgnores: \['\*\*\/mockups\/\*\*', 'src\/assets\/\*\*'/);
  assert.match(viteSrc, /maximumFileSizeToCacheInBytes: 2 \* 1024 \* 1024/);
  assert.match(viteSrc, /restu-images-cache/);
});

test('Pilot: default tenant is owner workspace, public plans exempt from archive block', () => {
  const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSrc, /DEFAULT_TENANT_ID.*\|\| 'rektrs'/);
  assert.match(serverSrc, /isTenantExemptPublicPath/);
  const repoSrc = fs.readFileSync(path.join(process.cwd(), 'src/db/repository.ts'), 'utf8');
  assert.match(repoSrc, /seedDefaults = isStrictProductionMode\(\)/);
});
