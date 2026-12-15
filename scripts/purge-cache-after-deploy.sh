#!/usr/bin/env bash
# Run after EVERY deploy. Forces revalidation of the app shell, service
# worker and manifest through any proxy/CDN in front of the app, then
# verifies the fresh bundle is the one being served. Browsers purge their
# outdated Workbox precache when the new service worker activates
# (cleanupOutdatedCaches + skipWaiting + clientsClaim in vite.config.ts).
set -euo pipefail
BASE="${1:-https://restu.129.146.96.133.sslip.io}"
BASE="${BASE%/}"
STAMP="$(date +%s)"

check() {
  local path="$1" expect_no_store="${2:-no}"
  local headers status
  headers="$(curl -sS -D - -o /tmp/restu-purge-body -H 'Cache-Control: no-cache' -H 'Pragma: no-cache' "$BASE$path?purge=$STAMP")"
  status="$(printf '%s' "$headers" | awk 'NR==1{print $2}')"
  if [ "$status" != "200" ]; then
    echo "PURGE FAIL $path -> HTTP $status" >&2
    exit 1
  fi
  if [ "$expect_no_store" = "yes" ] && ! printf '%s' "$headers" | grep -qi 'cache-control:.*no-store'; then
    echo "PURGE FAIL $path missing Cache-Control no-store" >&2
    exit 1
  fi
  echo "purged $path (200)"
}

check "/" yes
check "/admin/login" yes
check "/admin/modules" yes
check "/admin/profile" yes
check "/sw.js" yes
check "/registerSW.js" yes
check "/manifest.webmanifest" yes

BUNDLE="$(curl -sS -H 'Cache-Control: no-cache' "$BASE/?purge=$STAMP" | grep -o 'assets/index-[A-Za-z0-9_-]*\.js' | head -1)"
if [ -z "$BUNDLE" ]; then
  echo "PURGE FAIL no index bundle in fresh shell" >&2
  exit 1
fi
check "/$BUNDLE" no
echo "CACHE PURGE VERIFIED bundle=$BUNDLE base=$BASE"
