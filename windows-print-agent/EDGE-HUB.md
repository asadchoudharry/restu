# ZillBill Edge Hub — Agent v1.2.1

Publisher: Rektrs (Private) Limited

The cashier-PC agent is now also the restaurant's **Edge Hub**: when the
internet is down but the router LAN is up, waiter mobiles and the Till send
orders to this agent over Wi-Fi. Orders are stored in a local SQLite
database on the cashier PC, appear in Held/Open, print their KOT on the
owner-set kitchen slot, take cash / manual-reference payment, and sync to
the cloud when the internet returns. Owner decision: 2026-12-18.

## Local database

- Engine: Node built-in `node:sqlite` (embedded Node 22+/24 in the exe —
  no native dependency, nothing extra to install on Windows).
- File: `<agent data dir>/edge-hub.db`, WAL mode, `synchronous=FULL`,
  foreign keys on. A power cut does not lose a punched order.
- Tables: `local_orders`, `local_order_items`, `local_payments`,
  `local_print_jobs`, `sync_outbox`, `menu_snapshot`, `audit`, `edge_meta`.
- Migration is idempotent (`PRAGMA user_version`); a pre-migration file
  backup is taken first, plus a daily `VACUUM INTO` backup under
  `edge-backups/` (last 7 kept).
- Fallback: if `node:sqlite` is unavailable in the runtime, Edge Hub stays
  off with a clear `EDGE_SQLITE_UNAVAILABLE` error in the log and GUI card,
  and printing continues exactly as before. There is deliberately no
  silent JSON-file fallback for order money data.

## LAN API (port 18181, same server as print intake)

Device auth on **every** `/edge/*` route (401 without it), one of:

- `X-ZillBill-Edge-Token: <lanSharedSecret or agentToken>`
- `X-Edge-Token: ...` / `X-ZillBill-Lan-Secret: ...`
- `Authorization: Bearer <lanSharedSecret or agentToken>`

CORS: only `https://zillbill.com`, `https://*.zillbill.com`, and
`http(s)://localhost` / `127.0.0.1` origins. No wildcard. `OPTIONS`
preflight answers `Access-Control-Allow-Private-Network: true` so Chrome
Local Network Access lets an HTTPS tenant page call the hub; the waiter
device still grants the one-time Chrome permission.

| Route | Meaning |
|---|---|
| `POST /edge/orders` | Create local order. Client `uuid` is the idempotency key: re-sending returns the same order (`deduplicated: true`, HTTP 200) and never queues a second KOT. New order: HTTP 201. |
| `GET /edge/orders?status=HELD,FIRED` | Held/Open list (default `HELD,FIRED`). |
| `GET /edge/orders/:uuid` | One order with items, payments, print jobs. |
| `POST /edge/orders/:uuid/pay` | Cash / manual-reference payment. Send `idempotencyKey` so retries never double-pay. |
| `GET /edge/health` | Hub status: counts, pending sync, last sync, LAN address, printer devices. |
| `GET /edge/menu-snapshot` | Stored menu + price/service/tax rules (404 until first PUT). |
| `PUT /edge/menu-snapshot` | Replace menu snapshot (cloud/Till pushes when online). |

### Create order body

```json
{
  "uuid": "client-generated-uuid",
  "status": "FIRED",
  "tableId": "t5", "tableName": "5", "sectionName": "Family Hall",
  "orderType": "DINE_IN", "waiterName": "Ali", "customerName": null,
  "items": [{ "itemId": "m1", "qty": 1, "unitPricePaisa": 120000, "note": "kam mirch" }]
}
```

- `status` defaults to `FIRED`; `HELD` parks it in Held/Open.
- Prices come from the menu snapshot when present (authoritative); a
  client-sent `unitPrice` is only a fallback before the first snapshot.
- Bill total = subtotal − discount + service charge + tax, from snapshot
  rules (bps). **Tax is charged only when `rules.taxConfigured === true`**
  (an FBR/other fiscal plugin is configured) at `rules.taxBps` on the net
  subtotal. No tax plugin = tax exactly 0, enforced in the agent.
- Response order carries `localNumber` (`OFF-001`, `OFF-002`, …),
  `cloudOrderId`/`cloudNumber` (null until synced), items, payments,
  print jobs, and money fields in integer paisa (`*Paisa`).
- KOT: queued in the **same SQLite transaction** as the order, then
  mirrored into the durable disk print queue under idempotency key
  `edge-kot:<uuid>` and printed first on the owner-set kitchen slot
  matching the item kitchen (Kitchen 1 slot by default). Printer
  Fallback (default ON, GUI ON/OFF): if that printer is off/not found the
  KOT prints on another available printer (USB Bill printer included);
  the print job then carries `printedSlot`, `printedPrinter` and
  `fallbackUsed: true`. A possibly-partial (UNKNOWN) print is never
  resent in full to another printer. `printKot: false` suppresses the KOT.

### Pay body

```json
{ "method": "CASH", "amount": 1512, "tendered": 2000,
  "reference": null, "idempotencyKey": "pay-..." }
```

`amount` defaults to the full balance; `change` is computed from
`tendered`. Offline card/digital is manual reference only
(`method: "MANUAL"`, `reference: "..."`) — never fake-authorized. A fully
paid order becomes `PAID`; payment re-opens cloud sync for that order.

### Menu snapshot body

```json
{
  "version": "menu-2026-12-18",
  "items": [{ "id": "m1", "name": "Chicken Karahi", "nameUrdu": "چکن کڑاہی",
              "price": 1200, "kitchenId": null, "kitchenName": "Kitchen 1" }],
  "rules": { "serviceChargePercent": 5, "taxPercent": 16, "taxConfigured": false }
}
```

## Cloud sync contract (cloud lane implements the other side)

The agent pushes pending orders every 15 seconds and immediately after an
order/payment, with exponential backoff on failure (endpoint missing /
internet down simply keeps orders pending — nothing is lost).

```
POST {tenant}/api/v1/edge/sync/orders
Headers: Authorization: Bearer <agentToken>
         X-Agent-Token: <agentToken>
         x-rektrs-tenant: <tenantId>
         Content-Type: application/json
Body: {
  "tenantId": "...", "branchId": "...", "stationId": "...",
  "agentVersion": "1.2.1",
  "orders": [{
    "uuid": "...", "localNumber": "OFF-001", "status": "PAID",
    "tableId": null, "tableName": "5", "sectionName": "Family Hall",
    "orderType": "DINE_IN", "customerName": null, "waiterName": "Ali",
    "items":    [{ "menuItemId": "m1", "name": "...", "nameUrdu": "...",
                   "qty": 1, "unitPrice": 1200, "lineTotal": 1200,
                   "note": null, "kitchenId": null, "kitchenName": "Kitchen 1" }],
    "payments": [{ "id": "...", "method": "CASH", "amount": 1512,
                   "tendered": 2000, "change": 488, "reference": null,
                   "createdAt": "..." }],
    "subtotal": 1440, "serviceCharge": 72, "tax": 0, "discount": 0,
    "total": 1512, "paid": 1512, "balance": 0,
    "createdAt": "...", "updatedAt": "..."
  }]
}
Reply 200: { "results": [{ "uuid": "...", "cloudOrderId": "...", "cloudNumber": "5001" }] }
```

- A bare `{ "cloudOrderId": "...", "cloudNumber": "..." }` reply is also
  accepted when a single order was sent.
- **Cloud must upsert by `uuid`**: re-sending the same order (retry, or a
  later payment on an already-synced order) updates it, never duplicates
  it, and never overwrites a confirmed paid cloud order with older state.
- The agent stores `cloudOrderId`/`cloudNumber` against the local
  `OFF-###` number for reconciliation and marks the outbox row sent.
  Orders missing from `results` stay pending and retry.

## GUI

The application window shows an **Edge Hub** card: local orders count,
open Held/Fired count, pending sync, queued kitchen jobs, last cloud
sync, and the LAN address waiter/Till devices use.

## Test

```
npm run build
npm run test:edge
```

Runs the real agent process against a mock cloud: auth, CORS/LNA
preflight, menu snapshot, order intake and totals (tax 0 without a fiscal
plugin), duplicate UUID, Held/Open list, cash payment, cloud sync with
cloud-number reconciliation, GUI status, and restart persistence.

## Integration contract (2026-12-18, paisa everywhere)

One money contract on every hop — web LAN API, agent store/view,
agent→cloud sync: **integer paisa in `*Paisa` fields**. Legacy rupees
fields are accepted on intake only and never emitted.

- Order intake items: `{ itemId, qty, unitPricePaisa, discountPaisa,
  note, seatNo, courseNo, modifiers }`; top-level `discountPaisa`.
- Pay: `{ method, amountPaisa, tenderedPaisa?, reference?,
  idempotencyKey }`.
- Held/Open view: `items[].unitPricePaisa/lineTotalPaisa`,
  `subtotalPaisa/discountPaisa/serviceChargePaisa/taxPaisa/
  totalPaisa/paidPaisa/balancePaisa`, `payments[].amountPaisa`.
- Cloud sync `POST /api/v1/edge/sync/orders`: same paisa fields +
  `channel`, `payments[].amountPaisa`. Cloud upserts by `uuid`;
  journal posts exactly once.
- Menu snapshot canonical (web PUT and cloud GET emit the same):
  `{ tenantId, items: [{ id, name, urduName, pricePaisa, station,
  soldOut86 }], tables, rules: { serviceChargeBps,
  serviceChargeApplyTo[], taxBps, taxConfigured } }`. The agent also
  **pulls it itself** from cloud `GET /api/v1/edge/menu-snapshot` on
  start and every 5 minutes while online — no browser PUT needed.
  Tax base mirrors cloud: net subtotal only, service excluded;
  `taxConfigured` false = tax exactly 0.
- Token provisioning: the Edge device token is
  `HMAC-SHA256(lanSharedSecret, "zillbill-edge-hub-v1")`. The cloud
  derives it from the enrolled station and provisions it to signed-in
  waiter/Till terminals in ctx (`networkSettings.edgeToken`) — no
  owner copy-paste in the normal path, and the print HMAC secret
  itself never reaches browsers. Fallbacks: agent GUI shows the token
  + local link + QR (copy buttons, desktop-shortcut button); Hardware
  settings has an Edge Token override field (empty = automatic).

## Two ways in, one Edge Hub data

1. **Live address** — `sarayenawab.zillbill.com/waiter|/pos`: service
   worker serves the shell offline (operational navigations are
   NetworkFirst: fresh shell online — Terminal Recovery fix intact —
   cached shell offline), the last signed-in context (trimmed:
   menu/tables/held/Edge settings, no finance/PII, 24h, cleared on
   lock) restores the terminal, orders go to this hub over LAN.
2. **Local link** — `http://<cashier-pc-ip>:18181/app`: halki local
   app served by this agent (waiter order + Held/Open + pay, menu
   from snapshot). Waiter mobile scans the QR in the agent GUI, then
   Chrome "Add to Home screen" keeps the same local link as a
   shortcut (manifest `ZillBill Local`). Cashier PC gets a
   "ZillBill Local POS" desktop shortcut from the installer/GUI.
   Scope: ye poori cloud app ki copy nahi hai — offline zaroorat ki
   halki app hai. LAN http secure context nahi, is liye mobile par
   SW cache nahi chalta; page har dafa Cashier PC se load hoti hai
   (internet nahi chahiye, sirf router Wi-Fi).

Both paths write the same SQLite orders/KOT/sync outbox; internet
aate hi data live system par khud sync ho jata hai.

## Tests

- Agent: `npm run build && npm run test:edge` (32 checks).
- Integration E2E (cloud demo tenant + agent process + real web
  client + local app): `restu/scripts/edge-e2e-20261218.ts`
  (`npx tsx scripts/edge-e2e-20261218.ts`, 16 checks).
