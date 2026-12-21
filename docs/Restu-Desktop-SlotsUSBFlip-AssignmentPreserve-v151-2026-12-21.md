# Desktop Slots USB Flip — Assignment Preserve Fix v1.5.1 (2026-12-21)

## Field screenshot (18:23 PKT, v1.5.0)
Teeno slots "USB printer · Not connected", 0/3 connected, setup 3 slots
attention, har card par "Another Windows driver or program is holding
this printer", aur banner: Bill Bluetooth JP80M_02DC paired hai lekin
Windows ne serial port nahi diya.

## Wajah
Owner assignment Bluetooth thi (Bill JP80M_02DC, Kitchen JP80M_A6CF,
Kitchen 2 off). Settings save mein form ka transport USB par gir jaye
to hidden Bluetooth naam/MAC bach jata tha lekin transport identity
wipe ho jati thi — cards "USB printer" jhoot bolte thay aur har slot
driver-held USB port report karta tha. Banner wala message save-reject
ka tha (Bill Bluetooth no serial port), cards purani flip hui halat
dikha rahe thay — status truth bhi toota hua tha.

## Fix (v1.5.1 source)
- `restoreBluetoothIdentity`: USB/COM slot jo Bluetooth MAC/naam rakhta
  ho, ya jis ka saved COM port asal mein Bluetooth serial port ho,
  wapas Bluetooth identity par aata hai. Enabled state aur kitchen
  naam bilkul preserve; asal USB slot kabhi nahi chhuta.
- Start aur Refresh Devices par ye restore chalta hai aur persist hota hai.
- `saveSettings` guard: transport USB ho lekin Bluetooth naam/MAC
  maujood ho to assignment Bluetooth hi save hogi, identity wipe nahi.
- `normalizePrinterSlots`: Bluetooth MAC/naam wala slot hamesha
  Bluetooth mana jayega.
- Card label: naam wala printer apne naam se dikhega, "USB printer"
  relabel nahi hoga.
- GUI editor: Bluetooth address wala slot USB present/save nahi hoga.

## Tests
Poora agent suite PASS: local-app 48, discovery 35, connector 35
(4 naye isi field case par), lan-identity 23, fallback 62, edge 39,
multi-Bluetooth 50, heartbeat 28, update 72, audit-part2 29, gui PASS,
audit-part3 36, phase4 68, status-reducer 20, soak 207,
installer-cleanup 31, copy-audit PASS. Typecheck + build saaf.

## Assad ke liye abhi resolve (v1.5.0 par bhi)
1. JP80M_02DC laptop se disconnect karein (ek printer ek waqt mein ek
   hi device se connect hota hai).
2. Windows Settings → Bluetooth → JP80M_02DC → Remove device, printer
   restart karke dobara pair karein (serial port tabhi milega).
3. App mein Refresh Devices, Printer Settings: Bill = Bluetooth
   JP80M_02DC, Kitchen 1 = Bluetooth JP80M_A6CF, Kitchen 2 = Off.
4. Save karke dono ka Test Print karein.

Physical proof cashier PC par abhi NOT RUN hai.

## Package
System flag ki wajah se package/upload/delete/push ke liye exact
go-ahead chahiye:
"v1.5.1 exe package karke admin panel mein Latest upload karo, purana
version delete karo aur GitHub push karo."
