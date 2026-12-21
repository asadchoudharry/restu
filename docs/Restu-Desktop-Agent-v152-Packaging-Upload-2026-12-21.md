# Desktop Print Agent v1.5.2 — Packaging + Admin Upload — 2026-12-21

Assad go-ahead par mukammal:

- v1.5.2 exe package: asal ZillBill icon embed, GUI subsystem,
  Rektrs v1.5.2.0 version info, unsigned dev build (signing
  certificate owner step baqi).
- Fix: Bluetooth printer port discovery — disconnected paired
  printer ka outgoing serial port bhi MAC pehchan se milta hai,
  Bill JP80M_02DC (COM6) aur Kitchen JP80M_A6CF (COM5) "no serial
  port" nahi kehte, reconnect automatic. Guidance sach wali:
  printer laptop/phone/browser se disconnect karke restart karein.
- Tests: typecheck + build saaf, poora agent suite PASS
  (discovery 40 checks samet) — pichli lane ki report.
- Installer zip:
  ZillBill-Print-Agent-EdgeHub-Win10-Installer-v1.5.2-2026-12-21.zip
  35,365,337 bytes, SHA-256
  57a2eca036da909d448528fb10dc81cdb680f258487fe3bae9b32a0828598359.
  Zip integrity test PASS.
- Admin panel (Hardware & Peripherals → Desktop Print Agent) mein
  v1.5.2 Latest upload, server SHA exact match verify, file
  permission 644, container ke andar readable (PK zip), purana
  v1.5.1 zip delete — ab sirf v1.5.2 hai.
- zillbill.com aur sarayenawab.zillbill.com dono 200, container
  healthy.
- GitHub: v1.5.2 source pehle se main 1695382 mein push tha
  (v1.5.1 lane ke sath version bump + discovery fix sath gaya);
  is lane mein v1.5.2 reports docs push ki gayin.

## Physical proof (NOT RUN)

Cashier laptop par admin panel se v1.5.2 download, Install.bat
Run as administrator, laptop Bluetooth ON, Bill JP80M_02DC aur
Kitchen 1 JP80M_A6CF Bluetooth select karke dono ka test print —
asal saboot wahi.
