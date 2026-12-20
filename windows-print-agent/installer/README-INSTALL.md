# ZillBill Print Agent - Windows 10 Desktop Application v1.4.0

**Publisher:** Rektrs (Private) Limited
**Product:** ZillBill Print Agent
**Windows:** Windows 10 64-bit (also Windows 11). 32-bit Windows is not supported.
**PowerShell:** built-in Windows PowerShell 5.1 - nothing extra to install.

## If the screen is blinking right now

Old versions left behind auto-start entries that keep reopening the agent.
Stop it first, safely:

1. Extract this zip to a folder.
2. Double-click **Stop-Blinking-And-Clean-Old-Agent.bat** and click **Yes**
   on the administrator prompt. It removes every old agent version, task,
   watchdog, tray icon, shortcut and auto-start entry. The blinking stops.
   Your enrollment is backed up to the Desktop
   (ZillBill-Agent-Config-Backup).
3. Then double-click **Install.bat** to install the new version.

Manual alternative: press Ctrl+Shift+Esc (Task Manager), end every
**zillbill-print-agent** process, then run the cleanup bat above so the old
auto-start entries do not bring it back.

## Install (simple)

1. Extract the whole zip to a folder (do not run from inside the zip).
2. Double-click **Install.bat**. It asks for administrator rights itself -
   click **Yes** on the Windows prompt. No right-click needed.
3. The installer first removes ALL old ZillBill Print Agent versions
   (tasks, watchdog, tray, shortcuts, auto-start entries, firewall rules,
   install folders), then installs only this new version. Your enrollment
   is kept, so the PC stays enrolled.
4. If a blue **SmartScreen** window appears ("Windows protected your PC"),
   click **More info**, then **Run anyway**. This happens because the exe is
   not code-signed yet.
5. The **ZillBill Print Agent application window** opens once after install.
   If this PC is not enrolled yet, complete **Enrollment** in that window.
6. A log is saved on the Desktop as **ZillBill-Install-Log.txt**. If anything
   fails, send a photo of the installer window plus that log file.

## Printer Settings - you set every printer

There is no hard lock. In the application window, **Printer Settings** has
three slots:

- **Bill Printer** - bill, pre-bill, Z report and documents.
- **Kitchen 1 KOT Printer** - Kitchen 1 KOT.
- **Kitchen 2 KOT Printer** - Kitchen 2 KOT (turn on only if you use it).

For each slot you choose the connection - **USB**, **Bluetooth** or **LAN**
(network printer) - and the device: Bluetooth device name + COM port, USB
COM port, or printer LAN IP + port (usually 9100). For KOT slots you can
also write the kitchen name exactly as it is in the web app, so each
kitchen's KOT goes to its own printer.

Click **Save Printer Settings**. Whatever you save is what runs - after
refresh, after restart, after the PC restarts. Change it any time and save
again. If the same device is set on two slots, a warning is shown (saving
is still allowed). If a slot's printer is off or disconnected, its jobs
fall back to another connected printer (fallback is ON by default and can be turned off in Printer Settings).

## What is new in v1.4.0

- Naya saaf compact design: choti window, upar asal ZillBill logo,
  bari wazeh status (Connected / masla), har printer ek line mein -
  konsa printer kis slot par, ek click Test Print. Baqi settings
  band sections mein hain, clutter khatam.
- App hamesha background mein: window band karne se app system tray
  (clock ke paas asal ZillBill icon) mein zinda rehti hai; Windows
  start par khud chalti hai.
- Tray icon ka rang sach batata hai: sabz = Connected, peela =
  local chal raha hai / printer ya cloud ka masla, laal = band.
  Click se window, right-click se Open, Printer Settings, Test Print,
  Restart, Quit.
- Quit asal band karta hai (watchdog dobara nahi uthata); desktop
  shortcut se dobara chal jati hai.
- Do Bluetooth + Edge Hub always-connected, owner slots aur
  Printer Fallback ON - sab barqarar.

## What was new in v1.3.2

- Edge Hub hamesha connected: heartbeat har 5 second, fail ho to 1-2 second mein retry, services band hon to supervisor khud dobara uthata hai, watchdog kabhi haar nahi manta (har 1 minute check). "Not Running" wala jhoota flash khatam.
- Two Bluetooth printers stay connected at the same time (v1.3.1 fix included): each printer keeps its own persistent connection, Bill and Kitchen KOT can print at the same time.
- Installer purani tamam versions pehle delete karta hai (files, shortcuts, tasks, service, registry), sirf nayi version rehti hai; enrollment settings mehfooz rehti hain.

- Two Bluetooth printers stay connected at the same time: each printer keeps its own persistent connection, Bill and Kitchen KOT can print at the same time, and neither disconnects the other. Owner slot assignment (Bill / Kitchen 1 / Kitchen 2, USB/Bluetooth/LAN) and Printer Fallback ON are unchanged; a single printer on all slots still works.

- P06: stable local name sarayenawab-pos.local - IP badle to bhi local link
  aur waiter mobiles chalte rehte hain; DHCP check app khud karta hai.
- P07: offline sirf cash PAID hota hai; card/digital reference ke baghair
  record nahi hota, reference ke sath payment pending reconcile rehta hai.
- P08: wahi PC dobara enroll ho to wahi station rehta hai (duplicate nahi);
  enrollment errors saaf wajah ke sath; auto-update check admin panel se
  (Download and Verify SHA-256, staged install, rollback); Back Up Now aur
  Restore GUI se.
- P01+P03+P04+P05 fix shamil: merge sync + poora ack, status ek sach
  (Running/Stale/Not Running), Online/Local badge, connector sakhti aur
  test-print gate.
- Teen slots Bill/Kitchen 1/Kitchen 2, Bluetooth naam dropdown, fallback ON,
  blue blink fix barqarar.

## What was new in v1.1.3

- Enrollment fixed: tenant URL is pre-filled, COM ports and LAN IP are no
  longer required to enroll (set them after, in Printer Settings), the LAN
  IP fills itself in, and if enrollment fails the exact reason stays on
  screen in the Enrollment card. Server hiccups (502) are retried
  automatically 4 times.
- COM port fields can be typed (for example COM3) or picked from the list,
  on every slot: Bill, Kitchen 1 KOT and Kitchen 2 KOT. The settings
  screen no longer rebuilds itself every few seconds while you are
  selecting a port.
- Screen blinking fixed: the installer removes every old version first and
  leaves exactly one agent, one auto-start task and one watchdog.
- The watchdog only restarts the background service. It never opens the
  application window. The window opens only when you double-click the
  desktop shortcut or the tray icon.
- Crash-loop guard: if the agent keeps stopping, the watchdog stops
  restarting it after 5 tries in one hour and writes the reason to
  watchdog.log instead of flashing the screen.
- Printer assignment is fully owner-set: Bill, Kitchen 1 KOT, Kitchen 2
  KOT, each USB / Bluetooth / LAN, saved and kept across restarts.
- Stop-Blinking-And-Clean-Old-Agent.bat removes all old versions on demand.


## Device Check — Bluetooth, USB printer, missing drivers (Device Check)

In the application window, the **Device Check** card has one **Check
Devices** button. It reports, green/red with the reason: Bluetooth adapter
on/off, paired Bluetooth devices and whether your set printer is paired,
USB printer visible to Windows or not, real COM ports, missing drivers
(which device, Windows code 28), LAN IP fetched automatically from the
connected router, internet, and ZillBill server connection.

Buttons in the same card: **Open Bluetooth Settings** (pair the printer
there; steps are shown in the app), **Open Device Manager**,
**Open Windows Update**, and **Install Missing Drivers (Windows
Tareeqa)** — that runs Windows' own device scan (pnputil, admin prompt:
tap Yes) and then opens Windows Update. A driver Windows does not have
must be downloaded from the printer manufacturer's own website; the app
never gives a guessed download link.

## Enrollment values (first time only)

- Pair your Bluetooth printer in Windows; note its outgoing COM port
  (Bluetooth settings > More Bluetooth options > COM Ports).
- Note the USB printer COM port (Device Manager > Ports).
- Web app: Hardware and Peripherals > Desktop Print Agent > Generate
  Enrollment Code. The code works for **15 minutes only**, so enter it in
  the agent window straight away. Tenant URL is pre-filled
  (https://sarayenawab.zillbill.com). COM ports and LAN IP can be left
  blank at enrollment and set afterwards in Printer Settings; the LAN IP
  (for example 192.168.1.33) fills itself in.

## Auto-start and watchdog

- One Scheduled Task at sign-in (background service, no window) and one
  watchdog check every 2 minutes. Keep PC sleep set to **Never** and
  printers on charger.
- Firewall: TCP 18181, Private profile only, for waiter mobiles on the same
  router Wi-Fi. Never port-forward 18181 or 9100 on the router.

## Signing note

The exe is unsigned. On Windows 10 SmartScreen warns (More info > Run
anyway) and Defender may ask to allow it. The permanent fix is a real
code-signing certificate for Rektrs (Private) Limited (about EUR 209/year);
buying it is the owner's decision. On Windows 11 with Smart App Control the
unsigned exe is blocked outright - do not turn Smart App Control off.

## Uninstall (owner, admin)

Run Uninstall-ZillBill-Print-Agent.ps1 from the extracted package (or from
C:\Program Files\ZillBillPrintAgent). It removes all versions completely
and backs up enrollment to the Desktop.
