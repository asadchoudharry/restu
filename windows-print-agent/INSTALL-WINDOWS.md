# Zill Bill Windows Print Agent — Install (Phase 03)

Publisher: Rektrs (Private) Limited · Version 1.0.0

## Honest signing note
This package contains the compiled agent (`dist/`) and source. It does NOT
contain a signed `.exe`. An unsigned exe/installer will be blocked on
Windows 11 with Smart App Control enabled — do not turn Smart App Control
off. A real Authenticode OV certificate issued to Rektrs (Private) Limited
(e.g. Certum Standard OV + SimplySign cloud, ~EUR 209 first year) is the
owner's purchase decision; once available, sign the exe + installer and the
publisher will show as Rektrs (Private) Limited.

## Run on the cashier PC (Node.js 20 LTS required until signed exe)
1. Pair Bluetooth kitchen printer `JP80M_A6CF` in Windows; note its outgoing
   COM port (Bluetooth settings → More Bluetooth settings → COM Ports).
2. Note the attached USB/COM receipt printer COM port.
3. In Zill Bill web app: Hardware & Peripherals → Desktop Print Agent →
   Generate Enrollment Code (Owner/Manager).
4. Enroll (writes config with DPAPI-protected secrets):
   ```
   node dist\index.js enroll --url https://sarayenawab.zillbill.com --code ZB-XXXXXXXX --usb-com COM3 --kot-com COM5 --lan-host 192.168.1.50
   ```
   Replace COM ports and the PC's private LAN IP with the real values.
5. Start: `node dist\index.js`
6. Auto-start: Task Scheduler "At log on", restart on failure, pointing to
   `node.exe dist\index.js`. Keep PC sleep set to Never; printer on charger.
7. Firewall: allow TCP 18181 on the Private profile only. Never port-forward
   18181 or 9100 on the router.

## Printer slots + fallback (owner-set in the application window)
- Bill / Kitchen 1 KOT / Kitchen 2 KOT slots: owner sets USB, Bluetooth
  or LAN per slot in Printer Settings. No hard lock.
- Printer Fallback is ON by default (ON/OFF in Printer Settings, saved):
  owner slot first; if that printer is off/not found the job prints on
  another available printer (Bill on Bluetooth, KOT on USB included),
  marked FALLBACK in job/log/GUI. A possibly-partial print is never
  resent in full to another printer.
- No OS/PDF print dialog, no WAN 9100.
