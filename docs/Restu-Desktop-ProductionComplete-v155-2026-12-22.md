# Desktop Agent v1.5.5 — Production Fixes — 2026-12-22

ChatGPT v1.5.4 audit ke P0 fixes apply kar diye hain:

- **P0 indefinite COM block fixed:** har COM port ab killable child
  process (com-worker) mein hai. Open deadline (15s) par worker
  terminate hota hai, Bluetooth coordinator bounded waqt mein dusre
  printer par jata hai — ek atka printer dusre ko hamesha nahi rokta.
  Write stall par UNKNOWN (auto-reprint nahi), open fail NOT_SENT
  (fallback safe). Dono printer parallel print, same printer serialized.
- **CI:** `.github/workflows/desktop-agent-ci.yml` (windows-latest,
  npm ci → typecheck → build → test:agent) push staging mein tayyar.
- **Version 1.5.5** har jagah unified + parity test.
- **Tests:** typecheck PASS, build PASS, poora agent suite 17 suites
  PASS (naya com-worker 28 checks samet), clean-copy CI sequence PASS.

## Honest remaining
- Physical proof NOT RUN: laptop par dono JP80M connected + test print.
- Packaged exe ke andar com-worker self-spawn packaging ke baad verify hoga.
- Signed installer: certificate Assad ka faisla (Certum OV ~EUR209/year);
  tab tak SmartScreen "More info → Run anyway".
- Windows CI pehli dafa push par chalegi.

## Agla step
Package + admin Latest upload + purana delete + GitHub push (CI samet)
ke liye Assad ke plain alfaz chahiyein (system execution-risk flag).
