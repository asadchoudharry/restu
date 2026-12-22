# Desktop Print Agent v1.5.5 — Packaging + Admin Upload — 2026-12-22

Assad go-ahead par mukammal:

- ChatGPT v1.5.4 audit ke P0 fixes: har printer port ab alag
  killable worker process mein hai. Ek printer connect mein atak
  jaye to 15 second mein wo process band ho jata hai aur dusra
  printer connect ho jata hai — pehle dusra hamesha ruk sakta tha.
  Dono Bluetooth printer ek waqt mein connected, printing parallel,
  fallback ON, mid-print ruka job UNKNOWN, auto-reprint nahi.
  Version 1.5.5 har jagah unified, parity test samet.
- CI: `.github/workflows/desktop-agent-ci.yml` Windows runner par
  npm ci, typecheck, build aur poora agent test suite chalata hai.
- Tests: typecheck PASS, build PASS, poora agent suite PASS
  (naya com-worker 28 checks samet).
- Installer zip:
  ZillBill-Print-Agent-EdgeHub-Win10-Installer-v1.5.5-2026-12-22.zip
  35,370,364 bytes, SHA-256
  7ed209048626657c6937991fe3839d64480a274746f67b3779770defab8d9c62.
  Zip integrity test PASS, asal ZillBill icon embed, GUI subsystem,
  Rektrs v1.5.5.0 version info, unsigned dev build.
- Admin panel (Hardware & Peripherals → Desktop Print Agent) mein
  v1.5.5 Latest upload, server SHA exact match verify, file
  permission 644, container ke andar readable (PK zip), purana
  v1.5.4 zip delete — ab sirf v1.5.5 hai.
- Error check: zillbill.com aur sarayenawab.zillbill.com dono
  200, container healthy, logs error 0, orders/data untouched,
  koi restart nahi hua.
- GitHub: v1.5.5 source, CI aur ye report main par push.
- ChatGPT se dobara sara test is ke baad karwaya jata hai.

## Physical proof (NOT RUN)

Cashier laptop par admin panel se v1.5.5 download, Install.bat
Run as administrator, laptop Bluetooth ON, Bill JP80M_02DC aur
Kitchen 1 JP80M_A6CF dono connected aur dono ka test print —
asal saboot wahi. Signed installer ke liye certificate Assad ka
faisla hai; tab tak SmartScreen "More info → Run anyway".
