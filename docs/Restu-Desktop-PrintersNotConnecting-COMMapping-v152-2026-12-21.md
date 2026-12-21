# Desktop Printers Not Connecting — COM Mapping Fix v1.5.2 (2026-12-21)

## Server heartbeat evidence (Saray-e-Nawab, printer_core state)

- Desktop agent v1.5.0 is enrolled and its heartbeat is fresh
  (last heartbeat 2026-12-21 13:40:29 UTC / 18:40 PKT).
- Slot mapping on the server is correct:
  - Bill Printer = JP80M_02DC on COM6, transportConnected = false,
    last connected 13:27:31 UTC, disconnect reason moved from
    UNKNOWN:COM6 to ENOENT:COM6.
  - Kitchen 1 KOT Printer = JP80M_A6CF on COM5,
    transportConnected = false, last connected 13:28:59 UTC,
    disconnect reason moved from UNKNOWN:COM5 to ENOENT:COM5.
  - Kitchen 2 is off (SLOT_OFF), as intended.
- So both printers connected briefly around 18:27–18:28 PKT and then
  dropped; now opening COM5/COM6 fails at the Windows device path
  (ENOENT = the port device is not present to open). The mapping is
  not wrong; the Bluetooth link itself is not coming up. The usual
  causes are the printer being held by another host (laptop, phone,
  browser), the printer being off/asleep/out of range, or a stale
  pairing whose COM assignment no longer has a live device node.

## Code defect found and fixed (v1.5.2 source)

Windows Bluetooth settings showed COM5 (JP80M_A6CF) and COM6
(JP80M_02DC) as outgoing ports, but a disconnected printer's SPP
port node is installed yet not present in PnP. Discovery queried
ports with `-PresentOnly`, so both ports were hidden and the app
could report "paired but no serial port" for printers that have a
port. Also, a real SPP port node carries the service GUID in its
InstanceId, not the device MAC address, so MAC mapping had no
identity to match on.

Fix in `src/printer-discovery.ts`:

- Ports are enumerated without `-PresentOnly`, with the present
  flag, the DEVPKEY_Bluetooth_DeviceAddress property and the parent
  device node read for each port.
- A non-present Bluetooth port is kept only when its MAC address
  belongs to a paired device (the real outgoing assignment; opening
  that COM port starts the link). Stale leftovers from removed
  pairings and unplugged adapters stay hidden.
- MAC identity resolution order: Bluetooth address property, parent
  DEV_<MAC> node, then InstanceId fallback.
- A present entry wins over a non-present duplicate COM number.

Guidance fix in `src/connector-health.ts` and `src/index.ts`: a
Bluetooth printer that is not answering now tells the cashier to
disconnect it from any laptop, phone or browser that may be holding
it and restart the printer, instead of only "check power and
range".

Version bumped to 1.5.2 (agent, package, installer, watchdog,
README, version tests).

## Tests

- typecheck and build clean.
- Full agent suite PASS, including discovery 40 checks with the new
  field case: disconnected JP80M_A6CF maps to COM5 and JP80M_02DC
  maps to COM6 by MAC address from non-present SPP nodes, stale
  non-present leftovers stay hidden, and parent-node identity maps
  when the address property is unavailable.
- Physical proof on the cashier PC is NOT RUN.

## Cashier PC steps (physical side, still required)

1. Turn the laptop Bluetooth off (JP80M_02DC was connected to the
   laptop) and disconnect both printers from any phone or browser.
2. Restart both printers, keep them on and near the PC.
3. In the app press Refresh Devices, confirm Bill = JP80M_02DC and
   Kitchen 1 = JP80M_A6CF, Save, then Reconnect and Test Print on
   both.
4. If a printer still does not connect, remove only that printer in
   Windows Bluetooth settings, restart it, pair it again, then
   Refresh Devices and select it again. Do not remove the working
   printer.

## Packaging

Not packaged yet. Exact go-ahead needed:
"v1.5.2 exe package karke admin panel mein Latest upload karo,
purana version delete karo aur GitHub push karo."
