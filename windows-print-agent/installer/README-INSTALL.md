# ZillBill Print Agent - Windows 10 Desktop Application v1.5.5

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

## What is new in v1.5.5

- A Bluetooth printer that is off or unreachable can no longer block
  the other printer from connecting. Each printer connection now
  runs in its own helper process; if a connection attempt stalls, it
  is ended at its deadline and the next printer connects right
  after. Both printers still stay connected together once open, and
  printing still runs in parallel.
- A print job that stalls part-way is ended at its deadline and
  reported for paper verification instead of hanging the queue; it
  is never resent in full to another printer.

## What is new in v1.5.4

- Exclusive Bluetooth connection coordinator: only one Bluetooth
  connection is established at a time, even after a timeout.
- Stale connection verification and Bluetooth identity checks.

- Two Bluetooth printers connect together: Bluetooth connections are
  now established one printer at a time (both stay connected once
  open, and printing still runs in parallel), so the second printer
  no longer fails to connect while the first is connecting. After a
  re-pair, the live COM port is preferred over a stale leftover port
  for the same printer.
- Bluetooth port mapping fix: a disconnected printer's outgoing COM
  port (for example COM5/COM6 in Windows Bluetooth settings) is now
  recognised by the printer's Bluetooth address even while the
  printer is not connected, so the app no longer reports "paired
  but no serial port" for a printer that has a port. Opening that
  port is what starts the Bluetooth connection.

## What was new in v1.4.6

- Clean, compact design: a small window with the ZillBill logo, a clear
  status at the top, and one line per printer showing which printer is on
  which slot, with one-click Test Print. Everything else sits in collapsed
  sections, so there is no clutter.
- Always on in the background: closing the window keeps the app running in
  the system tray (the ZillBill icon near the clock), and it starts
  automatically with Windows.
- The tray icon colour tells the truth: green = Connected, amber = running
  locally or a printer/cloud problem, red = stopped. Click to open the
  window; right-click for Open, Printer Settings, Test Print, Restart, Quit.
- Quit stops the app for real; start it again from the desktop shortcut.
- Two Bluetooth printers connected at the same time, Edge Hub always
  connected, owner-set slots and Printer Fallback ON are unchanged.
- All messages, notices and errors are in professional English.

## Earlier improvements included

- Edge Hub always connected: heartbeat every 5 seconds, retry within
  1-2 seconds after a failure, a supervisor that restarts stopped
  services, and a watchdog that never gives up (checked every minute).
  No false "Not Running" flash.
- Two Bluetooth printers stay connected at the same time: each printer
  keeps its own persistent connection, Bill and Kitchen KOT can print at
  the same time, and neither disconnects the other. Owner slot assignment
  (Bill / Kitchen 1 / Kitchen 2, USB/Bluetooth/LAN) and Printer Fallback
  ON are unchanged; a single printer on all slots still works.
- The installer removes every older version first (files, shortcuts,
  tasks, service, registry), so only the new version remains; enrollment
  settings are preserved.
- Stable local name (for example sarayenawab-pos.local): the local link and
  waiter phones keep working even if the IP changes; the app checks DHCP
  itself.
- Offline, only cash is marked PAID. Card/digital payments need a
  reference and stay pending reconciliation.
- Re-enrolling the same PC keeps the same station (no duplicates);
  enrollment errors show the exact reason; auto-update checks the admin
  panel (download, SHA-256 verification, staged install, rollback);
  Back Up Now and Restore are in the app.
- Merge sync with full acknowledgement, one true status
  (Running/Stale/Not Running), Online/Local badge, strict connector
  guidance and the test-print gate.
- Three slots (Bill / Kitchen 1 / Kitchen 2), Bluetooth selection by name,
  fallback ON.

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
**Open Windows Update**, and **Install Missing Drivers (Windows Update)** — that runs Windows' own device scan (pnputil, admin prompt:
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
