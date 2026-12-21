# Desktop Agent — ChatGPT Audit Phases 0–6 (v1.5.0 source, 2026-12-21)

Assad order: ChatGPT ke steps ek ek wahi follow, koi garbar nahi.
Audit chat: https://chatgpt.com/c/6b290f87-af34-83ea-8c91-7d4558c1b5cf
Har phase usi tartib mein, pehle wala pass hue baghair agla nahi.

## Phase 0 — Pin and reproduce
- v1.4.9 baseline pin: typecheck + build saaf, poora suite PASS
  (installer-cleanup 31, copy audit PASS) — field maslay reproduce
  hue: Bill JP80M_02DC paired no serial port, Connected Kitchen par
  ghalat warning, 127.0.0.1:18181 refused jabke Edge Hub Running.

## Phase 1 — Installer and DataDir safety
- Locked exe, process stop, DataDir empty — teeno field failures ke
  fixes v1.4.6–v1.4.8 mein, regression tests 31 checks PASS.
- Enrollment aur local orders har cleanup path mein mehfooz.

## Phase 2 — Hub bind, health and status
- LAN server LAN IP ke sath 127.0.0.1 par bhi sunta hai (0.0.0.0
  ab bhi refused), /local/health aur /app jawab dete hain.
- "Edge Hub running" sirf jab server asal mein listening ho.

## Phase 3 — Bluetooth identity and SPP, dono concurrent
- Slot identity MAC address hai, naam sirf display; same-naam do
  printers alag pehchane jate hain, COM badle to slot MAC ke peeche
  chalta hai. Multi-Bluetooth test 50 checks PASS.
- Bill 02DC ka serial port Windows pairing ka masla hai: laptop se
  disconnect + dobara pair lazmi, code jhooti Connected nahi dikhata.

## Phase 4 — Status reducer test evidence (naya)
- test/status-reducer-test.mjs: 20 checks PASS — cloud/printer
  hysteresis, Edge/sync alag facts, headline matrix har fault ko
  usi surface ka naam deta hai.

## Phase 5 — Power, queue and soak (naya)
- test/soak-power-test.mjs: 207 checks PASS — 200 jobs drain bina
  loss/duplicate, mid-print power cut UNKNOWN (auto-reprint kabhi
  nahi), unsent claim wapas queue, poison job attempt cap par FAILED.

## Phase 6 — Pilot gate
- PILOT-GATE.md source mein: 8-item gate, cashier PC physical proof
  lazmi, missing item NOT RUN kabhi PASS nahi.

## Proof
- v1.5.0 source: typecheck + build saaf, poora test:agent suite
  PASS (local 48, discovery 35, connector 31, lan 23, fallback 62,
  edge 39, multi-Bluetooth 50, heartbeat 28, update 72, audit2 29,
  gui PASS, audit3 36, phase4 68, status-reducer 20, soak 207,
  installer-cleanup 31, copy audit PASS).
- Desktop copy professional English, regression test laga hai.
- Physical proof cashier PC par NOT RUN. Package/upload ke liye
  Assad ka saaf go-ahead chahiye: "v1.5.0 exe package karke admin
  panel mein Latest upload karo, purana version delete karo aur
  GitHub push karo."
