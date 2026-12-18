# Edge Hub Integration — Report 2026-12-18

Teen lanes (agent / web / cloud) ke contract mismatches theek karke asal
end-to-end test chalaya gaya. Web deploy nahi hua, exe package nahi hua.

## Ek contract: paisa har jagah

| Hop | Pehle | Ab |
|---|---|---|
| Agent → cloud sync | items `{menuItemId, unitPrice rupees}`, payments `{amount rupees}`, totals rupees | items `{itemId, unitPricePaisa, discountPaisa, modifiers, seatNo, courseNo}`, payments `{amountPaisa}`, `discountPaisa/serviceChargePaisa/taxPaisa/totalPaisa`, `channel` |
| Web → agent order/pay | web paisa bhejti thi, agent rupees samajhta tha | dono paisa: `itemId/unitPricePaisa`, pay `amountPaisa` (legacy rupees sirf intake par qabool, kabhi emit nahi) |
| Menu snapshot | web `{menu, settings}`, cloud `{items, settings}`, agent `{items price rupees, rules percent}` — teen shapes | ek canonical: `{items:[pricePaisa], tables, rules:{serviceChargeBps, serviceChargeApplyTo[], taxBps, taxConfigured}}`; agent purani shapes bhi normalize kar leta hai |
| Tax base | agent service charge par bhi tax lagata tha | cloud jaisa: sirf net subtotal; `taxConfigured` false = tax bilkul 0 |
| Held/Open jawab | agent rupees, web mapper paisa | agent paisa view, mapper 1:1 |

Agent ab cloud `GET /api/v1/edge/menu-snapshot` se **khud** snapshot leta
hai (start par + har 5 minute online) — web PUT par nirbhar nahi. Web PUT
bhi wahi canonical shape bhejti hai. Snapshot tenant mismatch reject.

## Token rasta (owner steps)

Normal path mein owner ko kuch copy-paste nahi karna:

1. Cashier PC agent enroll ho (pehle se hota hai) aur Router/LAN settings
   mein hub address set ho.
2. Cloud enrolled station se Edge device token derive karke har signed-in
   waiter/Till ko ctx mein khud de deta hai
   (`networkSettings.edgeToken`, source `auto`). Print HMAC secret browser
   tak kabhi nahi jata; lock-screen ctx mein token hota hi nahi; token
   tenant-scoped hai (dusre tenant ka station nahi chalega).
3. Manual fallback: agent GUI Edge Hub card mein local link + QR + token
   copy buttons hain; web Hardware/Router-LAN settings mein Edge Token
   field hai (khali = automatic, bhara = override).

## Dono raste, ek hi Edge Hub data

**1. Live address** (`sarayenawab.zillbill.com/waiter|/pos`): pehle SW
operational paths ko precache fallback se bahar rakhta tha (Terminal
Recovery fix) — offline refresh khulta hi nahi tha, aur ctx cache na hone
se "Loading…" par atak jata tha; App chunk precache mein bhi nahi tha.
Ab: operational navigation **NetworkFirst** (online hamesha fresh shell —
purani fix barqarar; offline cached shell, 3s timeout), App chunk
precache mein, trimmed offline ctx cache (menu/tables/held/Edge settings;
finance/PII nahi; 24h expiry; lock par clear), chunk-recovery offline
mein SW purge nahi karti. Session context SW storage mein ab bhi nahi
(PWA-001).

**2. Local link** (`http://<cashier-pc-ip>:18181/app`): agent khud halki
local app serve karta hai — waiter order, Held/Open, cash/manual pay,
menu snapshot se. Waiter mobile agent GUI ke QR se khole, Chrome
"Add to Home screen" se shortcut (manifest `ZillBill Local`, token
start_url mein). Cashier PC par installer/GUI se "ZillBill Local POS"
desktop shortcut. Saaf scope: ye poori cloud app ki copy nahi hai; LAN
http secure context nahi is liye mobile par SW cache nahi chalta — page
har dafa Cashier PC se load hoti hai, internet nahi chahiye sirf Wi-Fi.
Dono raste wahi SQLite + KOT + sync outbox; internet aate hi live sync
khud.

## Test saboot

- `scripts/edge-e2e-20261218.ts` — **16/16 PASS**: cloud demo tenant
  (asal `syncEdgeOrders`/`buildEdgeMenuSnapshot`/enrolled auth) + asal
  agent process + asal web client: snapshot pull, web PUT, local app
  page/manifest, waiter order OFF-001, duplicate POST ek order, Held
  mapper totals match, cash pay, cloud ek order PAID (Rs 1,039.50),
  journal ek balanced, dobara sync duplicate nahi.
- Agent `npm run test:edge` — **32/32 PASS** (local app order/Held/pay/
  sync, QR/link GUI, restart barqarar).
- Web/cloud unit: edge + offline suites **34/34 PASS**.
- `tsc --noEmit` dono taraf PASS. Vite build PASS; generated `sw.js`
  mein App chunk precache + NetworkFirst shell route mojood
  (precache 13 entries, 2,534 KiB).
- NOT RUN: asal Windows exe, asal mobile Chrome LNA permission + home
  screen, physical KOT print, live deploy — ye owner sitting/packaging
  lane ke hain.

## Flag / go-ahead alfaaz (packaging lane ke liye)

Exe package is lane mein nahi hua. Agent mein naya runtime dependency
`qrcode` (MIT, QR ke liye) package.json mein jora hai — packaging par
`npm install` lazmi hai warna QR khali aayega (link phir bhi chalega).
Go-ahead alfaaz: **"Edge Hub integration ke sath naya agent exe package
karo, qrcode dependency install karke"**.
