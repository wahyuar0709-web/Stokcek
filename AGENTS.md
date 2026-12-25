# AGENTS.md — StokCek

> **Format Reference:** Open standard **`agentsmd/agents.md`** (Linux Foundation / Agentic AI Foundation).
> **Companion Specs:** Read `PRD.md` for requirements (`REQ-001`–`REQ-019`), `DESIGN.md` for UI/print tokens, and `SKILL.md` for inventory algorithms before modifying code.

## Tech Stack
- **Frontend:** React 19, TypeScript, Vite 8 (`esbuild ^0.28.0` aligned with Vite 8; keep `package-lock.json` committed)
- **Backend:** Supabase (PostgreSQL + RLS baca-saja, RPC `security definer` `001`–`004`, Auth, Storage privat bucket `media`, Edge Function `admin-users`)
- **Auth & Sessions:** Multi-user Supabase Auth (`admin` / `editor` / `viewer`) dengan pendaftaran publik nonaktif; manajemen akun khusus Admin melalui Edge Function `admin-users`
- **Styling:** Tailwind CSS v4 (`@tailwindcss/vite`, `@import "tailwindcss";` + `@custom-variant dark (&:where(.dark, .dark *));`)
- **Icons:** `lucide-react` (`strokeWidth={1.75}`)
- **PWA & Offline:** Zero-dependency native PWA (`public/manifest.webmanifest`, `public/sw.js` `stokcek-static-v6` precaching `/assets/*` & melewati seluruh endpoint Supabase, PNG icons 192/512/maskable/apple-touch, in-app install prompt), 7-day offline profile snapshot (id/name/role only, no token/password), `logoutPending` guard, and user-scoped IndexedDB outbox.

## Key Commands
- **Clean install:** `npm ci`
- **Build check:** `npm run build` (`vite build` → `dist/`)
- **Lint / Type check:** `npm run lint` (`tsc --noEmit`)
- **Install packages:** Use a single batched package install command when adding approved dependencies.
- **Dev server:** Managed automatically on port `3000` (never run `npm run dev` or `vite` directly in shell).

## Dev Environment Tips
- Keep `.gitignore` anchored with `/data/` and `/uploads/` so `src/data/` stays tracked in Git.
- Keep HMR disabled (`DISABLE_HMR=true` handled by `vite.config.ts`). Do not remove the `copy-unbundled-src-assets` plugin.
- Avoid `window.alert`, `window.confirm`, and `window.open`; always use accessible in-app modals and toasts.
- Put `@custom-variant dark (&:where(.dark, .dark *));` immediately below `@import "tailwindcss";` in `src/index.css`.
- Never place `SUPABASE_SERVICE_ROLE_KEY` in frontend env vars (`VITE_*`) or client code; keep it strictly inside Supabase Edge Functions (`admin-users`).
- Always keep `rpc_import_backup` (`supabase/migrations/004_backup_rpc.sql`) restricted to `admin` with `security definer set search_path = ''`, revoked from `public, anon`.
- Always verify both **Light Mode** and **Dark Mode** contrast plus **`@media print`** Light Mode isolation.
- Never leak internal paths or API keys; keep all UI copy and validation messages in **Bahasa Indonesia**.

## Non-Negotiable Domain Invariants
1. **Unified Position Model:** Every item's stock lives inside `batches` keyed by `(itemId, lotNumber, locationCode)` (`lotNumber: 'STD'` for non-batch items). `item.currentStock` must **always equal** the sum of active + quarantine positions for that item.
2. **Unique Barcode-Safe SKU:** Normalize SKUs to uppercase and validate against `^[A-Z0-9][A-Z0-9._-]{1,23}$` before saving; reject duplicates and non-ASCII characters.
3. **Integer-Scaled Quantity Math:** Perform arithmetic via `×1000` integer rounding (`roundQty`) to prevent floating-point ghost stock; block decimals when `allowDecimal === false`.
4. **Timezone-Safe Calendar Dates:** Store `manufactureDate` and `expiryDate` as `YYYY-MM-DD` strings and compare against `Asia/Jakarta` local date. Use ISO timestamps only for audit events (`createdAt`, `updatedAt`, `postedAt`).
5. **Immutable Ledger & Idempotency:** Never mutate or delete entries in `transactions` during normal operations. Every write must carry a unique `idempotencyKey` as its transaction `id` and reject duplicate execution. All mutations go through `security definer` Postgres RPCs (`supabase/migrations/003_write_rpc.sql`); atomic full-database replace is reserved exclusively for admin-only `rpc_import_backup` (`004_backup_rpc.sql`).
6. **FEFO & Quarantine Safety:** Sort `OUT` allocations by earliest `expiryDate` first; exclude expired and quarantined batches from normal production `OUT`. Support automatic multi-batch split with `+1 ms` `createdAt` increments per row.
7. **Dynamic Cycle Count Posting (`systemQtyAtCount`):** Record `systemQtyAtCount` only when `physicalQty` is newly entered or changed (clear when `null`, leave unchanged on reason-only edit). Restrict zone opname positions strictly to the selected zone (creating `new-` rows if no in-zone position exists). On posting `stockCounts`, compute `variance = physicalQty - systemQtyAtCount` and `nextPosQty = liveQty + variance`; reject out-of-zone rows, missing `systemQtyAtCount`, or negative `nextPosQty`. Write `ADJUST` transactions with `+1 ms` `createdAt` increments per row, flag `hadConflict` if `liveQty` drifted since `systemQtyAtCount`, and lock session to `completed`.
8. **Role Enforcement:** Enforce authenticated Supabase roles (`admin` / `editor` / `viewer`) via RLS (`public.my_role()`), `security definer` RPC checks, Edge Function `admin-users` checks, and UI controls — `viewer` must never mutate state, price tables (`item_prices`, `pr_prices`) are readable strictly by `admin`, and non-admins are blocked from backup import/export, settings, and user management.
9. **No Destructive Orphans:** Never hard-delete items with `currentStock > 0` or locations with stock positions. Soft-delete items via `isActive: false`. Reject receiving against inactive items or mismatched `prId`; restrict quarantine `target` strictly to `'active' | 'quarantine'`.

## Testing & Verification Instructions
- **Aturan Wajib — Cek Ulang, Tes & Bukti:** Setiap kali ada perubahan atau perbaikan kode, **wajib** cek ulang hasil perubahan, jalankan build + lint + tes yang relevan, dan **sertakan bukti konkret** (output ringkas build/lint, hasil tes unit/smoke/API, atau status HTTP/endpoint) di laporan akhir. Jangan pernah mengklaim selesai tanpa bukti verifikasi.
- After completing code changes, run **both** build and lint checks (`npm run build` + `npm run lint`).
- Verify pure domain logic: `roundQty`, `allocateFEFO` (split + skip expired/quarantine), `isExpiredWIB`, `calculateOpeningBalance`, and `encodeCode128B` (check digit + ASCII validation).
- Smoke-check core journeys: Auth setup/login/offline logout (`logoutPending`), Role enforcement (`Viewer` read-only lock, Editor `403` on Admin routes), duplicate SKU rejection, `IN` with partial PR receipt (rejecting inactive item / wrong `prId`), `OUT` multi-batch FEFO, `TRANSFER` preserving total stock, Opname zone isolation + `systemQtyAtCount` posting + equal-timestamp `calculateStockCard` chaining, A4 multi-page Kartu Stok print, SVG barcode label grid, gzip JSON responses (≥ 1 KB), and large Backup JSON export/import round-trip (20k+ transactions).

## Boundaries
- **Always:**
  - Read `PRD.md`, `DESIGN.md`, and `SKILL.md` before implementing or modifying warehouse workflows.
  - Selalu cek ulang perubahan, jalankan tes ulang, dan lampirkan bukti hasil tes nyata sebelum menutup pekerjaan.
  - Keep domain rules inside `src/domain/*`, database RPC migrations inside `supabase/migrations/*`, and client adapters inside `src/services/*`.
  - Scope offline outbox items by `userId` and append `[Offline, dibuat <waktu WIB>]` to notes without altering transaction `createdAt`.
  - Pair every semantic status color with an icon and explicit Indonesian text label.
  - Keep mobile input font-size `>= 16px` and primary mobile touch targets `>= 48×48px`.
  - Include confirmation modals before posting Opname, quarantining batches, deactivating items, deleting locations, removing offline queue items, importing backup JSON, or resetting data.
- **Ask First:**
  - Before migrating away from Supabase + Cloudflare Pages static hosting or changing auth providers.
  - Before installing heavy third-party barcode, PDF, or state libraries when pure TypeScript/CSS suffices.
  - Before changing Postgres table schemas or backup JSON structure without a migration helper.
- **Never:**
  - Never revert to unauthenticated `localStorage`-only persistence.
  - Never hardcode credentials, secrets, or fake telemetry/status tickers.
  - Never allow negative stock balances or edit/delete committed `transactions`.
  - Never leave `overflow-y-auto` or `h-screen` un-reset inside `@media print`.
  - Never use decorative `animate-pulse` dots, `border-l-4` accent stripes, or static pill-badge clutter on table metadata.
