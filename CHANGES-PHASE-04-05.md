# File Manifest — Phase 04 (Print Designer Studio) & Phase 05 (Universal Report Centre)

All paths are repo-relative. Only files newly created or modified in Phase 04+05 are included in the ZIP.

## New Files (10)
1. `migrations/035_phase04_05_print_designer_and_report_centre.sql` — Forward-only additive PostgreSQL tables with RLS (`print_designer_templates`, `print_designer_revisions`, `print_designer_assets`, `report_centre_favourites`, `report_centre_export_audit`).
2. `src/lib/canonical-print-renderer.ts` — Shared canonical layout engine for Live Preview, Thermal ESC/POS, and WhatsApp Bill parity (`TEMPLATE_GALLERY`, `BLOCK_PALETTE`, `fitLogoAspectRatio`, `amountToEnglishWords`, `validateDesignerBlocks`, `renderCanonicalDocument`, `encodeCanonicalEscPosBytes`).
3. `server/services/print-designer-engine.ts` — Durable template draft save, immutable revision publish, rollback, canonical preview, asset upload validation, and locked test-print enqueue backed by `DurableTenantStore`.
4. `server/routes/print-designer.ts` — Role-guarded Express routes under `/api/v1/print/*`.
5. `server/services/report-centre-engine.ts` — Full 116-report catalogue (`R001`–`R116`) across 10 categories reconciling existing legacy reports, strict Owner/HR salary RBAC, real-field extraction via `financial-field-contract.ts`, drill-down engine, spreadsheet formula-injection escaping, and CSV/Excel/PDF-A4/Thermal-USB export engine backed by `DurableTenantStore`.
6. `server/routes/report-centre.ts` — Role-guarded Express routes under `/api/v1/reports/*`.
7. `tests/phase04-print-designer.test.ts` — Real-shape automated test suite for Phase 04 (9 tests).
8. `tests/phase05-report-centre.test.ts` — Real-shape automated test suite for Phase 05 (6 tests).
9. `docs/PHASE-04-05-EVIDENCE-REPORT.md` — Honest test results (PASS/FAIL/NOT RUN), hard-lock audit, migration list, and rollback instructions.
10. `CHANGES-PHASE-04-05.md` — This file manifest.

## Modified Files (4)
1. `server.ts` — Mounts `createPrintDesignerRouter` and `createReportCentreRouter` under `/api/v1` (authenticated + role-guarded; neither added to public allowlists).
2. `src/components/PrintDesignerStudio.tsx` — Upgraded Business English studio bound to `renderCanonicalDocument`, template gallery with `Use This Template` per document type, per-block font family & size, drag-and-drop + keyboard reorder, undo/redo, Thermal & WhatsApp preview parity, and durable publish.
3. `src/lib/hardware-hub.ts` — Binds `buildEscPosReceipt` and `buildEscPosKot` to the saved Print Designer template via `renderCanonicalDocument` + `encodeCanonicalEscPosBytes` (preserving legacy fallback when no saved template exists).
4. `src/components/UniversalReportCentre.tsx` — Upgraded to the 116-report 10-category server-backed UI with universal Date/Branch/Shift/Channel filters, search, durable favourites, definition notes (formula + source fields), drill-down panel, CSV/Excel/PDF-A4/Thermal-USB exports, and honest empty/blocked/restricted states while preserving backwards-compatible `export const REPORTS`.
