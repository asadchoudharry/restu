# RESTU — Independent Ubuntu VPS Production Deployment & Operations Runbook

## 1. Host Hardening (Ubuntu 22.04 / 24.04 LTS)
1. Create a non-root deploy user (`sudo adduser deploy && sudo usermod -aG sudo,docker deploy`).
2. Configure UFW firewall (allow **only** SSH, HTTP, and HTTPS — PostgreSQL `5432` and Node `3000` are **never** exposed publicly):
   ```bash
   sudo ufw default deny incoming
   sudo ufw default allow outgoing
   sudo ufw allow 22/tcp
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable
   ```
3. Install Docker Engine + Docker Compose plugin and `openssl` / `gzip`.
4. Harden SSH (`/etc/ssh/sshd_config`: `PermitRootLogin no`, `PasswordAuthentication no`).

## 2. Environment & Secret Setup
1. Clone the repository into `/opt/restu` and copy the template:
   ```bash
   cp deploy/.env.production.example deploy/.env.production
   chmod 600 deploy/.env.production
   ```
2. Generate strong secrets (`openssl rand -hex 32`) for:
   - `POSTGRES_ADMIN_PASSWORD`
   - `RESTU_APP_DB_PASSWORD`
   - `BYOC_ENCRYPTION_KEY` (or `BYOC_ENCRYPTION_KEYS="v1=<key>"`)
   - `SESSION_SIGNING_SECRET` and `ZILLBILL_SESSION_SECRET`
   - `BACKUP_ENCRYPTION_PASSPHRASE` (`openssl rand -base64 48`)

## 3. Initial Bring-Up, Migrations & Least-Privilege RLS Role
1. Start PostgreSQL first:
   ```bash
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production up -d postgres
   ```
2. Run migrations using the admin database role (dry-run first, then apply):
   ```bash
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production run --rm \
     -e SQL_USER="$POSTGRES_ADMIN_USER" \
     -e SQL_PASSWORD="$POSTGRES_ADMIN_PASSWORD" \
     app npm run migrate:dry-run

   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production run --rm \
     -e SQL_USER="$POSTGRES_ADMIN_USER" \
     -e SQL_PASSWORD="$POSTGRES_ADMIN_PASSWORD" \
     app npm run migrate
   ```
3. Provision the least-privilege non-superuser `NOBYPASSRLS` application role:
   ```bash
   source deploy/.env.production
   docker compose -f deploy/docker-compose.prod.yml exec -T postgres \
     psql -U "$POSTGRES_ADMIN_USER" -d "$POSTGRES_DB" \
       -v app_user="$RESTU_APP_DB_USER" \
       -v app_password="$RESTU_APP_DB_PASSWORD" \
       < scripts/provision-rls-role.sql
   ```
   Verify output shows `rolsuper = f` and `rolbypassrls = f`.
4. Launch the application and Caddy reverse proxy:
   ```bash
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production up -d --build
   ```

## 4. Verification Probes
- Liveness: `curl -fsS https://$APP_DOMAIN/api/health`
- Readiness (verifies live PostgreSQL connectivity): `curl -fsS https://$APP_DOMAIN/api/ready`
- Verify PostgreSQL is unreachable from the internet (`nc -zv <VPS_IP> 5432` must fail/timeout).

## 5. Automated Daily Encrypted Backups & Weekly Restore Verification
Add to root/deploy crontab (`crontab -e`):
```cron
0 2 * * * set -a; . /opt/restu/deploy/.env.production; set +a; cd /opt/restu && ./scripts/backup-db.sh >> /var/log/restu-backup.log 2>&1
30 3 * * 0 set -a; . /opt/restu/deploy/.env.production; set +a; cd /opt/restu && ./scripts/restore-test.sh >> /var/log/restu-restore-test.log 2>&1
```

## 6. Key Rotation Procedure (Zero Downtime)
1. Generate a new 32+ char key (`v2`) and set:
   ```env
   BYOC_ENCRYPTION_KEYS="v2=<new-key>,v1=<old-key>"
   BYOC_ACTIVE_KEY_VERSION=v2
   ```
2. Restart `app`. All new secrets encrypt under `v2`, while existing `v1` records decrypt seamlessly.
3. Re-encrypt existing records via `rotateEncryptedEnvelope()` and remove `v1` once zero `v1` rows remain.

## 7. Rollback Procedure
1. Before every production deploy, run `./scripts/backup-db.sh`.
2. If an application release misbehaves, check out the previous Git tag and run:
   ```bash
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production up -d --build app
   ```
3. All forward migrations (`010_*`+) are strictly additive so rolling back the application container does not break existing schema columns.


## Cache purge after every deploy (mandatory)

After every deploy, purge and verify the cache before calling it live:

```bash
./scripts/purge-cache-after-deploy.sh https://restu.129.146.96.133.sslip.io
```

It forces revalidation of `/`, `/admin/login`, `/admin/modules`,
`/admin/profile`, `/sw.js`, `/registerSW.js` and the manifest, checks
`Cache-Control: no-store` on the shell/service worker, and verifies the
fresh index bundle is served. Browsers delete the outdated Workbox
precache when the new service worker activates
(`cleanupOutdatedCaches` + `skipWaiting` + `clientsClaim`).
