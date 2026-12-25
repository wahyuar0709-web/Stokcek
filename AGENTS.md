# AGENTS.md — StokCek

> **Format Reference:** Open standard **`agentsmd/agents.md`** (Linux Foundation / Agentic AI Foundation).
> **Companion Specs:** Read `PRD.md` for requirements (`REQ-001`–`REQ-019`), `DESIGN.md` for UI/print tokens, and `SKILL.md` for inventory algorithms before modifying code.

## Tech Stack
- **Frontend:** React 19, TypeScript, Vite 8
- **Styling:** Tailwind CSS v4 (`@tailwindcss/vite`, `@import "tailwindcss";` + `@custom-variant dark (&:where(.dark, .dark *));`)
- **Icons:** `lucide-react` (`strokeWidth={1.75}`)
- **PWA:** Zero-dependency native PWA (`public/manifest.webmanifest`, `public/sw.js`, PNG icons 192/512/maskable/apple-touch, in-app install prompt) — Vite 8 safe without `vite-plugin-pwa` peer-dep issues.
- **Persistence (Tahap 1):** Browser `localStorage` (`stokcek_db_v1`) behind an swappable Repository Layer (no login, no Firebase yet).

## Key Commands
- **Build check:** `npm run build`
- **Lint / Type check:** `npm run lint`
- **Install packages:** Use a single batched package install command when adding approved dependencies.
- **Dev server:** Managed automatically on port `3000` (never run `npm run dev` or `vite` directly in shell).

## Dev Environment Tips
- Keep HMR disabled (`DISABLE_HMR=true` handled by `vite.config.ts`). Do not remove the `copy-unbundled-src-assets` plugin.
- Avoid `window.alert`, `window.confirm`, and `window.open`; always use accessible in-app modals and toasts.
- Put `@custom-variant dark (&:where(.dark, .dark *));` immediately below `@import "tailwindcss";` in `src/index.css`.
- Always verify both **Light Mode** and **Dark Mode** contrast plus **`@media print`** Light Mode isolation.
- Never leak internal paths or API keys; keep all UI copy and validation messages in **Bahasa Indonesia**.

## Non-Negotiable Domain Invariants
1. **Unified Position Model:** Every item's stock lives inside `batches` keyed by `(itemId, lotNumber, locationCode)` (`lotNumber: 'STD'` for non-batch items). `item.currentStock` must **always equal** the sum of active + quarantine positions for that item.
2. **Unique Barcode-Safe SKU:** Normalize SKUs to uppercase and validate against `^[A-Z0-9][A-Z0-9._-]{1,23}$` before saving; reject duplicates and non-ASCII characters.
3. **Integer-Scaled Quantity Math:** Perform arithmetic via `×1000` integer rounding (`roundQty`) to prevent floating-point ghost stock; block decimals when `allowDecimal === false`.
4. **Timezone-Safe Calendar Dates:** Store `manufactureDate` and `expiryDate` as `YYYY-MM-DD` strings and compare against `Asia/Jakarta` local date. Use ISO timestamps only for audit events (`createdAt`, `updatedAt`, `postedAt`).
5. **Immutable Ledger & Idempotency:** Never mutate or delete entries in `transactions`. Every write must carry a unique `idempotencyKey` as its transaction `id` and reject duplicate execution.
6. **FEFO & Quarantine Safety:** Sort `OUT` allocations by earliest `expiryDate` first; exclude expired and quarantined batches from normal production `OUT`. Support automatic multi-batch split.
7. **Dynamic Cycle Count Posting:** On posting `stockCounts`, always re-read live stock per entry, compute `liveVariance = physicalQty - liveStock`, flag `hadConflict` if changed since snapshot, write `ADJUST` transactions, and lock session to `completed`.
8. **Role Enforcement:** Respect `activeRole` (`admin` / `editor` / `viewer`) in **both** UI controls and repository mutation guards — `viewer` must never mutate state.
9. **No Destructive Orphans:** Never hard-delete items with `currentStock > 0` or locations with stock positions. Soft-delete items via `isActive: false`.

## Testing & Verification Instructions
- **Aturan Wajib — Cek Ulang, Tes & Bukti:** Setiap kali ada perubahan atau perbaikan kode, **wajib** cek ulang hasil perubahan, jalankan build + lint + tes yang relevan, dan **sertakan bukti konkret** (output ringkas build/lint, hasil tes unit/smoke/API, atau status HTTP/endpoint) di laporan akhir. Jangan pernah mengklaim selesai tanpa bukti verifikasi.
- After completing code changes, run **both** build and lint checks (`npm run build` + `npm run lint`).
- Verify pure domain logic: `roundQty`, `allocateFEFO` (split + skip expired/quarantine), `isExpiredWIB`, `calculateOpeningBalance`, and `encodeCode128B` (check digit + ASCII validation).
- Smoke-check core journeys: Role enforcement (`Viewer` read-only lock), duplicate SKU rejection, `IN` with partial PR receipt, `OUT` multi-batch FEFO, `TRANSFER` preserving total stock, dynamic Opname conflict flag, A4 multi-page Kartu Stok print, SVG barcode label grid, and Backup JSON export/import round-trip.

## Boundaries
- **Always:**
  - Read `PRD.md`, `DESIGN.md`, and `SKILL.md` before implementing or modifying warehouse workflows.
  - Selalu cek ulang perubahan, jalankan tes ulang, dan lampirkan bukti hasil tes nyata sebelum menutup pekerjaan.
  - Keep all business logic decoupled behind the repository/domain layer for Phase 2 Firebase swap.
  - Pair every semantic status color with an icon and explicit Indonesian text label.
  - Keep mobile input font-size `>= 16px` and primary mobile touch targets `>= 48×48px`.
  - Include confirmation modals before posting Opname, quarantining batches, deactivating items, deleting locations, removing offline queue items, or resetting data.
- **Ask First:**
  - Before adding Firebase Auth / Google Sign-In / Firestore (Tahap 2 scope).
  - Before installing heavy third-party barcode, PDF, or state libraries when pure TypeScript/CSS suffices.
  - Before changing `localStorage` schema key (`stokcek_db_v1`) without a migration helper.
- **Never:**
  - Never hardcode credentials, secrets, or fake telemetry/status tickers.
  - Never allow negative stock balances or edit/delete committed `transactions`.
  - Never leave `overflow-y-auto` or `h-screen` un-reset inside `@media print`.
  - Never use decorative `animate-pulse` dots, `border-l-4` accent stripes, or static pill-badge clutter on table metadata.
