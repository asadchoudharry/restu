# Desktop Print Agent v1.5.4 — Packaging + Admin Upload — 2026-12-22

Assad go-ahead par mukammal:

- ChatGPT audit (BT-001–BT-010) fixes: Bluetooth connection ab
  cancellable exclusive coordinator se strictly ek printer at a
  time banta hai, lamba timeout dusre printer ke connection se
  overlap nahi kar sakta. Version identity 1.5.4 har jagah
  unified hai — application, package, package-lock, installer.
- Tests: typecheck saaf, build saaf, poora agent suite PASS
  (soak 207 checks, installer cleanup, copy audit samet).
- Installer zip:
  ZillBill-Print-Agent-EdgeHub-Win10-Installer-v1.5.4-2026-12-22.zip
  35,366,894 bytes, SHA-256
  341366f1350e67b22122cb89fb3d69d99c0ee813223b6622d34abc762408ad88.
  Zip integrity test PASS, asal ZillBill icon embed, GUI subsystem,
  Rektrs v1.5.4.0 version info, unsigned dev build.
- Admin panel (Hardware & Peripherals → Desktop Print Agent) mein
  v1.5.4 Latest upload, server SHA exact match verify, file
  permission 644, container ke andar readable (PK zip), purana
  v1.5.3 zip delete — ab sirf v1.5.4 hai.
- Error check: zillbill.com aur sarayenawab.zillbill.com dono
  200, container healthy, logs error 0, orders/data untouched,
  koi restart nahi hua.
- GitHub: v1.5.4 source + ye report main par push.
- ChatGPT se dobara sara test is ke baad karwaya jata hai.

## Physical proof (NOT RUN)

Cashier laptop par admin panel se v1.5.4 download, Install.bat
Run as administrator, laptop Bluetooth ON, Bill JP80M_02DC aur
Kitchen 1 JP80M_A6CF dono connected aur dono ka test print —
asal saboot wahi.
