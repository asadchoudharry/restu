# Zill Bill Windows Desktop Print Agent

**Publisher:** Rektrs (Private) Limited  
**Version:** 1.0.0  
**Supported OS:** Windows 10 (64-bit) / Windows 11 (64-bit)

## Overview

The Zill Bill Windows Print Agent runs on the cashier counter Windows PC and owns physical connections to:
1. **Attached USB / COM Receipt Printer** — **Hard-locked** for Bills, Pre-Bills, Z-Reports, and Documents.
2. **Bluetooth Kitchen Printer (`JP80M_A6CF`)** — **Hard-locked** for Kitchen Order Tickets (KOT).

### Immutable Routing Locks Enforced Inside the Agent
- **Bills, Pre-Bills, Z-Reports, and Documents** print **only** on the attached USB/COM printer. Cross-fallback to Bluetooth or Windows OS/PDF print dialogs is disabled.
- **Kitchen Order Tickets (KOT)** print **only** on Bluetooth printer **`JP80M_A6CF`**. Cross-fallback to USB is disabled.
- **`JP80M_02DC`** is the POS/USB printer's Bluetooth name and is **explicitly rejected** by the agent if configured for KOT.
- **No WAN Port Forwarding:** The agent uses outbound HTTPS polling only. TCP 9100 is restricted strictly to private RFC1918 local LAN addresses.

---

## 1. Windows Smart App Control & Code-Signing Notice (IMPORTANT)

> **Honest Security Note:** An **unsigned** `.exe` or installer **will be blocked** on Windows 11 machines where **Windows Smart App Control** is enabled, and will trigger Windows Defender SmartScreen warnings on Windows 10/11. **Do not distribute unsigned builds to customer PCs expecting them to run everywhere.**

Before releasing to production restaurant PCs, build and sign the binary and installer with a real Authenticode certificate issued to **Rektrs (Private) Limited** (OV/EV certificate from DigiCert/Sectigo or **Microsoft Azure Trusted Signing**):

```powershell
# Example signing command (after packaging with your chosen Node/SEA or Electron wrapper):
signtool.exe sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /n "Rektrs (Private) Limited" .\dist\zillbill-print-agent.exe
signtool.exe sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /n "Rektrs (Private) Limited" .\installer\Output\ZillBillPrintAgent-Setup-1.0.0.exe

# Verify signature & timestamp:
signtool.exe verify /pa /v .\installer\Output\ZillBillPrintAgent-Setup-1.0.0.exe
```

For internal staging/testing on a controlled cashier PC prior to signing, run directly via Node.js (`node dist/index.js`) or add a controlled local test policy on a dedicated non-Smart-App-Control test machine.

---

## 2. Build & Install Steps

### Prerequisites
- Node.js 18.18+ (LTS 20.x recommended on Windows)
- Windows Bluetooth paired with **`JP80M_A6CF`** (assigned an outgoing COM port in *Windows Settings → Bluetooth & devices → More Bluetooth settings → COM Ports*)
- USB/COM receipt printer attached to the cashier PC

### Build from Source
```powershell
cd windows-print-agent
npm run typecheck
npm run build
```

### Pair & Enroll the Cashier PC
1. Sign in to Zill Bill web app as **Owner** or **Manager**.
2. Open **Hardware & Peripherals → Desktop Print Agent & Live Printer Status**.
3. Enter the station name (e.g., `Cashier Counter PC`) and click **Generate Enrollment Code**.
4. On the cashier PC run the enrollment command (gate merge-fix — this writes
   `%LOCALAPPDATA%\ZillBillPrintAgent\agent-config.json` with the agent token
   and LAN secret protected by Windows DPAPI):
   ```powershell
   node dist\index.js enroll --url https://<tenant>.zillbill.com --code ZB-XXXXXXXX --usb-com COM3 --kot-com COM5 --lan-host 192.168.1.50
   ```
   `--usb-com` is the attached USB/COM receipt printer port (bill/Z/documents),
   `--kot-com` is the outgoing Bluetooth COM port paired to `JP80M_A6CF` (KOT),
   `--lan-host` is this PC's private LAN IPv4 address on the restaurant router.
5. Start the agent: `node dist\index.js` (or the auto-start entry below).

### Auto-Start on Windows Login
The Inno Setup installer (`installer/zillbill-print-agent.iss`) registers:
```text
HKCU\Software\Microsoft\Windows\CurrentVersion\Run\ZillBillPrintAgent
```
When running via Node.js directly, create a Scheduled Task ("At log on", "Restart on failure") pointing to `node.exe dist\index.js`.

---

## 3. Windows Firewall & Offline Waiter Wi-Fi KOT Intake

When the restaurant's internet goes down, waiter mobiles on the **same Wi-Fi router** send signed KOT requests directly to the cashier PC's private LAN IP on port **`18181`** (`POST http://<cashier-lan-ip>:18181/local/print/jobs`).

1. Set the cashier PC's Wi-Fi/Ethernet network profile in Windows to **Private** (never Public).
2. Add the **Private-profile-only** inbound firewall rule (run in an elevated PowerShell prompt):
   ```powershell
   New-NetFirewallRule `
     -DisplayName "Zill Bill Print Agent (Private LAN KOT Intake)" `
     -Direction Inbound `
     -Protocol TCP `
     -LocalPort 18181 `
     -Profile Private `
     -Action Allow
   ```
3. Never open port `18181` on the Public profile and never port-forward port `18181` or TCP `9100` on the restaurant router.

---

## 4. Bluetooth Auto-Reconnect & Web App Status Mirroring

- Connecting `JP80M_A6CF` in the Windows Print Agent immediately mirrors **`Connected`** status and `lastConnectedAt` to the web app via outbound heartbeats (`/api/v1/agents/heartbeat`).
- After Windows sleep/wake or a Bluetooth drop, the agent automatically probes and reconnects every 5 seconds.
- While a printer is disconnected, queued jobs stay safely on disk (`%LOCALAPPDATA%\ZillBillPrintAgent\queue\print-queue-state.json`) **without burning retry attempts**, and print automatically as soon as the printer reconnects.
- If the agent crashes **after** sending bytes to a printer (`sendIntentAt` recorded), the job is marked **`UNKNOWN`** on restart and requires operator verification before any reprint — preventing duplicate bills or KOTs.
