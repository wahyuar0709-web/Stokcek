---
name: stokcek-inventory
description: |
  Domain engineering rules and algorithms for StokCek industrial warehouse inventory
  (Raw Material, Spare Part/MRO, and Tools/Indirect). Use when implementing or modifying
  stock math, lot/batch FEFO allocation, quarantine controls, dynamic cycle counts,
  partial Purchase Request receipts, Asia/Jakarta expiry classification, Code-128B SVG
  barcode encoding, A4 print stock cards, localStorage persistence, or migrating Phase 1
  local state to Firebase Firestore with hardened RBAC rules.
license: Apache-2.0
compatibility: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + native PWA (manifest.webmanifest + sw.js). Placed at project root for visibility; compatible with .agents/skills/stokcek-inventory/SKILL.md per agentskills.io.
metadata:
  author: stokcek-engineering
  version: "1.0.0"
---

# StokCek Industrial Inventory Skill

Use this skill alongside `PRD.md`, `DESIGN.md`, and `AGENTS.md` whenever building or modifying warehouse inventory logic.

## 1. Quantity Precision & Unit Rules

Always avoid raw IEEE-754 floating-point math for stock calculations (`0.3 - 0.1 - 0.2 !== 0`).

- Scale quantities by `1000` (3 decimal places max) before arithmetic:
  ```ts
  export const QTY_SCALE = 1000;
  export function roundQty(value: number): number {
    return Math.round((value + Number.EPSILON) * QTY_SCALE) / QTY_SCALE;
  }
  export function addQty(a: number, b: number): number {
    return Math.round((a + b) * QTY_SCALE) / QTY_SCALE;
  }
  export function subQty(a: number, b: number): number {
    return Math.round((a - b) * QTY_SCALE) / QTY_SCALE;
  }
  ```
- Units `PCS`, `SET`, `UNIT`, `EA`, `PACK` default to `allowDecimal: false` — validate `Number.isInteger(qty)`.
- Bulk units `KG`, `GRAM`, `LITER`, `ML`, `METER`, `ROLL` allow `allowDecimal: true` (max 3 decimal places).
- Format numbers with `tabular-nums` and concise Indonesian/clean locale formatting (hide trailing `.000`).

## 2. Timezone-Safe Calendar Dates (`Asia/Jakarta`)

Never parse `YYYY-MM-DD` strings with `new Date(str)` for UTC comparison.

```ts
export function getTodayWIB(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find(p => p.type === 'year')?.value;
  const m = parts.find(p => p.type === 'month')?.value;
  const d = parts.find(p => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

export function diffDaysCalendar(fromISO: string, toISO: string): number {
  const [fy, fm, fd] = fromISO.split('-').map(Number);
  const [ty, tm, td] = toISO.split('-').map(Number);
  const utcFrom = Date.UTC(fy, fm - 1, fd);
  const utcTo = Date.UTC(ty, tm - 1, td);
  return Math.round((utcTo - utcFrom) / 86_400_000);
}
```

Expiry classification rules relative to `todayWIB`:
- `expiryDate === null`: `none` (non-expiring)
- `daysLeft < 0`: `expired` (**block from normal `OUT`**)
- `0 <= daysLeft <= warnDays` (default `30`): `critical`
- `warnDays < daysLeft <= cautionDays` (default `60`): `warning`
- `daysLeft > cautionDays`: `safe`

## 3. Unified Position Model & FEFO Auto-Split Allocator

Every item stores stock in `batches[]` keyed by `(itemId, lotNumber, locationCode)`:
- Non-batch items use `lotNumber: 'STD'` and `expiryDate: null`.
- `item.currentStock` invariant = `sum(b.quantity)` over all positions with `b.itemId === item.id` and `b.status !== 'depleted'`.

FEFO allocation algorithm for normal `OUT`:
1. Filter positions where `itemId === targetId`, `status === 'active'`, `quantity > 0`, and NOT expired (`expiryDate === null || expiryDate >= todayWIB`).
2. Sort deterministically:
   - Dated batches before undated (`expiryDate !== null` first).
   - Earliest `expiryDate` ascending.
   - Oldest `receivedAt` ascending (FIFO tie-breaker).
   - `lotNumber` ascending, then `locationCode` ascending.
3. Walk sorted list allocating `take = min(remaining, pos.quantity)` until `remaining === 0`.
4. If `remaining > 0`, reject the `OUT` request — never allow negative stock.
5. Emit one immutable `OUT` transaction per allocated position sharing the same `groupRef`, using deterministic unique `idempotencyKey` IDs.

For **Quarantine / Scrap exit**, allow explicit selection of `status === 'quarantine'` or `expired` positions with mandatory `reason`.

## 4. Dynamic Cycle Count (Live Conflict Detection)

When posting a `stockCounts` session:
1. Never overwrite `currentStock` blindly using `snapshotSystemQty`.
2. For each counted entry:
   - Read live position balance `liveQty`.
   - Compute `varianceAtPost = subQty(entry.physicalQty, liveQty)`.
   - Set `hadConflict = liveQty !== entry.snapshotSystemQty`.
   - If `varianceAtPost !== 0`, create an `ADJUST` transaction (`qty = abs(varianceAtPost)`, `balanceBefore`, `balanceAfter`, `reason`), update the position & `item.currentStock`.
   - Mark entry `adjusted: true` and link `adjustmentTxId`.
3. Update session counters (`discrepancyCount`, `conflictCount`) and lock status to `completed` (read-only terminal state).

## 5. Purchase Request (PR) Partial Receipt Lifecycle

Valid status transitions:
- `draft` → `submitted` | `cancelled`
- `submitted` → `approved` | `draft` | `cancelled`
- `approved` → `partial` | `received` | `cancelled`
- `partial` → `partial` | `received` | `cancelled`
- `received` / `cancelled` → *(terminal)*

When an `IN` transaction references `prId`:
- `nextReceived = addQty(pr.receivedQty, qty)`
- Transition status automatically: `nextReceived >= pr.requestedQty ? 'received' : 'partial'`.
- Show an active-PR warning on the Reorder table whenever an item already has a PR in `draft | submitted | approved | partial`.

## 6. Kartu Stok Opening Balance Calculation

Given `(itemId, startDate, endDate)` in `YYYY-MM-DD`:
1. Convert range to local WIB bounds (`T00:00:00+07:00` to `T23:59:59.999+07:00`).
2. Sort item transactions chronologically (`createdAt ASC`, `id ASC`).
3. Transactions strictly before `startDate` determine `openingBalance` (the `balanceAfter` of the last transaction before `startDate`, or `0` if none — if `TRANSFER` doesn't change item total, `balanceAfter === balanceBefore`).
4. Walk transactions within `[startDate, endDate]` to compute totals (`totalIn`, `totalOut`, `totalAdjust`, `closingBalance`).

## 7. Pure SVG Code-128B Barcode Encoder

- Validate input against strict printable ASCII (`0x20`–`0x7E`); SKU field enforces `^[A-Z0-9][A-Z0-9._-]{1,23}$`.
- Build symbol sequence: Start Code B (`104`) + `(charCode - 32)` for each character + weighted checksum `(104 + sum(val * idx)) % 103` + Stop symbol (`106`).
- Render crisp monochrome `<rect>` bars inside an `<svg>` with explicit **quiet zones** (`>= 10` module units left and right) and `shapeRendering="crispEdges"` so USB/Bluetooth laser scanners and phone cameras read reliably at both A4 sticker and 100×50mm rack label scales.

## 8. Print Isolation (`@media print`)

Always isolate printed documents:
- Render printable view (`Kartu Stok A4`, `Ringkasan PR A4`, `Grid Label Barcode`) via a dedicated top-level print container.
- Inside `@media print`:
  - Force Light Mode variables (`#FFFFFF` background, `#000000` ink, `1px solid #000000` borders).
  - Reset `html, body, #root { height: auto !important; overflow: visible !important; position: static !important; }` so multi-page PDFs never truncate after page 1.
  - Hide navigation, sidebar, bottom nav, banners, filters, and action buttons.
  - Apply `break-inside: avoid` on table rows (`tr`) and barcode label cards.

## 9. Phase 1 → Phase 2 Migration Playbook (Local → Firebase Firestore)

The UI must depend strictly on a typed repository interface so swapping to **Firebase Firestore + Google Sign-In** in Phase 2 requires zero view rewrites:
1. Map each local collection directly to Firestore (`items`, `items/{id}/batches`, `locations`, `skuIndex/{normSku}`, `transactions/{idempotencyKey}`, `stockCounts/{id}/entries`, `purchaseRequests`, `settings/warehouse`, `users/{uid}`).
2. Wrap `IN`, `OUT`, `TRANSFER`, `ADJUST`, and `QUARANTINE` in Firestore `runTransaction`.
3. Add `getAfter()` / `existsAfter()` rules enforcing that every `items.currentStock` change matches a newly created immutable `transactions/{lastTxId}`.
4. Enable `persistentLocalCache` (multi-tab) for offline read-only access while gating mutating transactions behind online status checks.
5. Add required composite indexes: `collectionGroup('batches') (status, expiryDate)`, `transactions (itemId, createdAt ASC/DESC)`, and `purchaseRequests (status, updatedAt DESC)`.
