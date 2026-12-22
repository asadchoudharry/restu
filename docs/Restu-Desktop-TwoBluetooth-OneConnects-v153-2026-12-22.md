# Desktop Do Bluetooth Printer — Ek Connect, Dusra Nahi — v1.5.3 Fix (2026-12-22)

## Assad ki report
Abhi ek hi printer connect hota hai, dusra connect nahi hota. Ek
disconnect kar dein to dusra connect ho jata hai.

## Server heartbeat saboot (2026-12-22 17:14 PKT, Saray-e-Nawab)
- Desktop app v1.5.2 enrolled, heartbeat fresh.
- Bill Printer JP80M_02DC COM6: connected.
- Kitchen 1 JP80M_A6CF COM7: not connected, reason UNKNOWN:COM7,
  aakhri connected 13:23 PKT. Pehle ye printer COM5 par tha, re-pair
  ke baad COM7 par gaya.
- Kitchen 2 off hai, jaisa set hai.

## Root cause (app ka masla)
1. App dono Bluetooth printers ko ek hi waqt mein connect karne ki
   koshish karti thi (parallel probes, dono COM port ek sath open).
   Is Windows Bluetooth adapter aur JP80M jodi par dusra RFCOMM
   connect usi takraav mein fail ho jata hai — is liye jo pehle
   connect ho gaya wo chalta hai, dusra nahi, aur pehla disconnect
   karne par dusra foran connect ho jata hai. Dono printers theek
   hain, slot mapping bhi theek hai.
2. Lagataar fail honay par dusra printer backoff/circuit cooldown
   (120 second tak) mein chala jata tha, to connect honay ka mauqa
   aur der se milta tha.
3. Re-pair ke baad Windows ek hi printer ke do COM node chhor sakta
   hai (purana stale, naya live); app purana wala chun sakti thi.

## Fix v1.5.3 (source tayyar, tests PASS)
- Bluetooth connection ab ek printer at a time banta hai, chhota
  settle gap ke sath; dono ke handle khulay rehte hain, dono ek sath
  connected rehte hain, printing ab bhi parallel hai. Ek printer
  band ho to dusra hamesha ke liye ruka nahi rehta (bounded wait).
- Probes bhi slot order mein ek-ek karke chalte hain.
- Ek printer connect ho jaye to dusre ka backoff/circuit cooldown
  clear ho jata hai, retry seconds mein hota hai.
- Re-pair ke baad live (present) COM port stale purane port par
  tarjeeh pata hai.
- Heartbeat mein UNKNOWN ke sath asal Windows error number ayega,
  taake agli dafa wajah saaf dikhe.
- Version 1.5.3 (agent, package, installer, watchdog, README).

## Tests
- Typecheck + build saaf.
- Poora agent suite PASS: local-app 48, discovery 40, connector 35,
  lan-identity 23, fallback 62, edge 39, multi-bluetooth 50 + naye
  6 checks (sequential probe, circuit clear, live COM port
  preference), heartbeat 28, update 72, audit-part2 29, gui,
  audit-part3 36, phase4 68, status-reducer 20, soak-power 207,
  installer-cleanup 18+26+31, copy-audit 20 files.

## Packaging — execution-risk flag par ruka hai
v1.5.3 exe banate waqt system execution-risk flag aya hai. Assad ke
plain-words go-ahead ke baghair package, admin upload aur purana
version delete nahi hoga. Exact alfaz:

"v1.5.3 exe package karke admin panel mein Latest upload karo,
purana version delete karo aur GitHub push karo."

## Physical proof (NOT RUN, Assad ka)
Go-ahead ke baad admin panel se v1.5.3 download, Install.bat Run as
administrator, laptop Bluetooth ON, Bill JP80M_02DC aur Kitchen 1
JP80M_A6CF dono select karke dono connected aur dono test print —
asal saboot wahi hai. Tab tak ye fix code/test level par hai,
physical proof nahi.
