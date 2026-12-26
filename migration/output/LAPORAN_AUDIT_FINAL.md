# Laporan Audit & Anomali Final — Migrasi Data Legacy StokCek (Tahap 1)

**Tanggal generasi:** 2026-12-26T13:27:06.213Z
**Status:** File staging siap ditinjau (**belum dieksekusi ke Supabase produksi**).

## 1. Ringkasan Verifikasi Matematika & Invarian

| Entitas | Jumlah | Catatan |
|---|---:|---|
| Lokasi (`locations`) | **32** | Termasuk lokasi default `BELUM-DIATUR` untuk baris tanpa rak |
| Barang (`items`) | **2411** | 1874 SKU dari 4 tab + 537 SKU Master stok 0 (3 SKU arsip duplikat dilewati) |
| Posisi stok (`batches`) | **2063** | 1435 `active`, 628 `depleted` |
| Transaksi (`transactions`) | **4085** | 2059 `IN` + 2026 `OUT` (ledger imutabel, timestamp `+1 ms`) |
| **Total Qty IN** | **79.520** | Sesudah mengecualikan 13 baris arsip `Spare Part` |
| **Total Qty OUT** | **35.591** | Sesudah koreksi 6 sel tanggal Excel (`-12`) |
| **Total Stok Akhir (`items`)** | **43.929** | Selisih IN−OUT−Stok = **0** |
| **Total Stok Posisi (`batches`)** | **43.929** | Selisih items−batches = **0** |

### Breakdown per Tab (Aktif)
| Tab | Baris | Event OUT | Qty In | Qty Out | Stok Akhir |
|---|---:|---:|---:|---:|---:|
| SPARE | 747 | 235 | 16.333 | 9.015 | 7.318 |
| TOOLS | 228 | 250 | 9.655 | 1.096 | 8.559 |
| INDIRECT | 1040 | 1216 | 47.519 | 20.508 | 27.011 |
| CONSUMABLE | 48 | 325 | 6.013 | 4.972 | 1.041 |

## 2. Pemisahan 5 SKU Bentrok (Item Berbeda — Keputusan Q2)

| Kode Asli | Kode Baru | Tab / Keterangan |
|---|---|---|
| `MRO-04-02-158` | `MRO-04-02-167` | Bentrok dg Tools (Milling Cutter 200x8x60) vs Spare Part (BRUSH 3814022550) |
| `MRO-04-02-159` | `MRO-04-02-168` | Bentrok dg Tools (Milling Cutter 200x6.5x60) vs Spare Part (SCRAPER 31*0.4*27.5) |
| `MRO-04-02-160` | `MRO-04-02-169` | Bentrok dg Tools (Cutter 76x23xHSK25R RH) vs Spare Part (CUTTER BLADE 14.3x14.3x2.5mm) |
| `MRO-04-02-161` | `MRO-04-02-170` | Bentrok 3 item: Tools (Cutter 76x23xHSK25R LH) vs Indirect (Flocked Sandpaper 180mesh) |
| `MRO-04-02-161` | `MRO-04-02-171` | Bentrok 3 item: Tools (Cutter 76x23xHSK25R LH) vs Indirect (Amplas Velcro Deli P180) |
| `MRO-07-08-077` | `MRO-07-08-088` | Bentrok internal Indirect: Gantungan baju/celana vs Sifon leher angsa wastafel Toto |

## 3. Barang Tanpa Kode yang Diberi Kode Otomatis (Q6)

| Tab | Kode Baru | Nama Barang | Spek | Qty Awal |
|---|---|---|---|---:|
| SPARE | `MRO-01-09-313` | wegmessystem massband + abdeckba | 4008602075 | 2700 mm |
| SPARE | `MRO-01-09-314` | gd65 thermal grease | - | 1 PCS |

## 4. Perbaikan Error Format Excel (Q5)

### 4.1 6 Sel Tanggal Excel di `Spare Part` (Total `-12`)
| Baris | SKU | Tanggal | Isi Asli | Diperbaiki Jadi |
|---|---|---|---|---:|
| r156 | `MRO-03-01-036` | 2026-08-20 | `1900-01-01` | **2** |
| r157 | `MRO-03-01-037` | 2026-08-15 | `1900-01-01` | **2** |
| r158 | `MRO-03-01-038` | 2026-08-15 | `1900-01-01` | **2** |
| r158 | `MRO-03-01-038` | 2026-08-22 | `1899-12-31` | **1** |
| r174 | `MRO-03-01-054` | 2026-08-15 | `1900-01-01` | **2** |
| r174 | `MRO-03-01-054` | 2026-10-30 | `1899-12-31` | **1** |
| r176 | `MRO-03-01-055` | 2026-08-21 | `1899-12-31` | **1** |
| r177 | `MRO-03-01-056` | 2026-08-21 | `1899-12-31` | **1** |

### 4.2 Header Tanggal Typo
| Tab | Header Asli | Diperbaiki Jadi |
|---|---|---|
| SPARE | `19/08/20262` | `19/08/2026` |
| TOOLS | `05/10/2027` | `05/10/2026` |
| INDIRECT | `25-Agu-252` | `25/08/2025` |
| INDIRECT | `04/03/2027` | `04/03/2026` |
| INDIRECT | `2026-06-11 00:00:00.1` | `11/06/2026` |
| CONSUMABLE | `2026-03-04 00:00:00.1` | `04/03/2026` |
| CONSUMABLE | `21/09/2027` | `21/09/2026` |
| CONSUMABLE | `05/10/2027` | `05/10/2026` |
| CONSUMABLE | `06/10/2028` | `06/10/2026` |
| CONSUMABLE | `9/10/2027` | `09/10/2026` |

### 4.3 7 Sel OUT Non-Angka Dilewati (`Indirect`)
| Baris | SKU | Nama | Tanggal | Isi Asli |
|---|---|---|---|---|
| r343 | `MRO-01-09-043` | Cap Lampu TL | 2026-10-01 | `F` |
| r357 | `MRO-07-07-012` | Air accu | 2025-07-31 | `Pcs` |
| r358 | `MRO-07-08-068` | Tissue Gulung Toilet | 2025-07-31 | `Pcs` |
| r359 | `MRO-08-01-006` | Tinta Printer | 2025-07-31 | `Pcs` |
| r360 | `MRO-08-01-007` | Tinta Printer | 2025-07-31 | `Pcs` |
| r361 | `MRO-08-01-008` | Tinta Printer | 2025-07-31 | `Pcs` |
| r362 | `MRO-08-01-009` | Tinta Printer | 2025-07-31 | `Pcs` |

## 5. Daftar Dugaan Baris Dobel dalam 1 Invoice (WAJIB DICEK MANUAL)

> **Catatan Penting:** Semua baris di bawah tetap diimpor sesuai stok buku spreadsheet dan diberi penanda `[CEK DOBEL]` di `notes` supaya **tidak ada stok nyata yang terhapus otomatis** (perhatikan `MRO-03-01-135`, `MRO-03-01-153`, dan `Tools MRO-04-02-028` yang punya pergerakan/qty berbeda).

- **SPARE — `MRO-01-02-093`** (BELT For edge banding machine | inv `WXZL-RDI261101`):
  - baris `2`: masuk **2**, keluar **0** (0 event), sisa **2**
  - baris `3`: masuk **2**, keluar **0** (0 event), sisa **2**
- **SPARE — `MRO-02-10-047`** ([A52010100103] GEAR MOTOR For feeding drive of woodworking machinery | inv `WXZL-RDI261101`):
  - baris `12`: masuk **1**, keluar **0** (0 event), sisa **1**
  - baris `13`: masuk **1**, keluar **0** (0 event), sisa **1**
- **SPARE — `MRO-03-01-135`** (JOINT Used for air compressors | inv `WXZL-RDI260109`):
  - baris `278`: masuk **30**, keluar **30** (1 event), sisa **0**
  - baris `279`: masuk **30**, keluar **30** (1 event), sisa **0**
- **SPARE — `MRO-03-01-153`** (FRONT CONVEYOR ROLLING MACHINEFor conveying material | inv `WXZL-RDI251225`):
  - baris `312`: masuk **1**, keluar **1** (1 event), sisa **0**
  - baris `315`: masuk **1**, keluar **0** (0 event), sisa **1**
- **SPARE — `MRO-03-03-029`** (HEATING TUBEUsed for Edge banding machine | inv `WXZL-RDI251225`):
  - baris `317`: masuk **2**, keluar **0** (0 event), sisa **2**
  - baris `318`: masuk **2**, keluar **0** (0 event), sisa **2**
- **TOOLS — `MRO-04-02-028`** (SAW BLADESUsed for Electric sawing machine | inv `WXZL-RDI251225`):
  - baris `197`: masuk **13**, keluar **0** (0 event), sisa **13**
  - baris `198`: masuk **13**, keluar **0** (0 event), sisa **13**
- **TOOLS — `MRO-01-04-028`** (*Gear puller 100 / 100 MM* | inv `WXZL-RDI250815`): baris `r7` dan `r11` keduanya `1 Pc`. Kode `MRO-01-04-023` ada di Master sebagai `Gear puller | 100mm`.

## 6. 13 Baris Arsip `Spare Part` yang Dikecualikan (Q3)

| Baris | Kode | Nama | Qty | Catatan |
|---|---|---|---:|---|
| r286 | `MRO-04-02-148` | SLOTTING CUTTER Used for milling machine | 2 | Duplikat Tools r185 (MRO-04-02-116, Cutter Leitz Diamond 680375456, Qty 2) - jangan dihitung ganda |
| r310 | `MRO-03-01-151` | DRILLSUsed for drilling machine | 50 | Duplikat Tools r86 (MRO-04-09-010, Mata bor 7,5x70L, Qty 50) - jangan dihitung ganda |
| r311 | `MRO-03-01-152` | DRILLSUsed for drilling machine | 50 | Duplikat Tools r29 (MRO-04-09-009, Mata bor 7,5x70R, Qty 50) - jangan dihitung ganda |
| r740 | `5606-00016` | SAW BLADES 90*30*4.0-3.0*182 1PC/BOX | 5 | Sudah dirinci di tab Tools (bundel BC) - jangan dihitung ganda |
| r741 | `5606-00022` | SAW BLADES 90*30*4.0-3.0*182 2PC/BOX | 3 | Sudah dirinci di tab Tools (bundel BC) - jangan dihitung ganda |
| r747 | `5606-00001` | DRILL BITS 7-35*57-70 R/L | 1900 | Sudah dirinci per ukuran di tab Tools (Mata bor) - jangan dihitung ganda |
| r748 | `5606-00002` | DRILL BITS 2.9-15*57-90 R/L | 3100 | Sudah dirinci per ukuran di tab Tools (Mata bor) - jangan dihitung ganda |
| r749 | `5606-00003` | DRILL BITS FOR BORING MACHINE 65*70 (WUXI ZHOULING) | 100 | Sudah dirinci per ukuran di tab Tools (Mata bor) - jangan dihitung ganda |
| r750 | `5606-00004` | SAW BLADE FOR PANEL SAWS 270-300x2.8-3.2x30-100x60T | 120 | Sudah dirinci di tab Tools - jangan dihitung ganda |
| r752 | `5606-00006` | KNIVES FOR CUTTING MACHINES 45.8x17x2 R1x2/R1.5/R2x2 F45° R/L | 60 | Ditambahkan dari BC 2.3 (Pembelian Sparepart) | Diarsipkan ke Arsip Duplikat BC 18 Des 2026: duplikat dari Tools!r174:r175 (30 L + 30 R = 60 pcs) |
| r754 | `5606-00008` | SAW BLADES FOR EDGE BANDING MACHINE 170x3.2x30 Z36 | 10 | Sudah dirinci di tab Tools - jangan dihitung ganda |
| r755 | `5606-00009` | SAW BLADES FOR PANEL SAW 180-450x4.8-4.85 | 50 | Sudah dirinci di tab Tools - jangan dihitung ganda |
| r756 | `5606-00010` | CUTTERS FOR EDGE BANDING MACHINE | 117 | Sudah dirinci di tab Tools (22 baris Cutter Leuco Diamond r186-r207) - jangan dihitung ganda |

## 7. Multi-Satuan (23 SKU)

| SKU | Nama | Satuan Utama | Satuan Lain | Variasi Mentah |
|---|---|---|---|---|
| `MRO-03-04-099` | JOINT | **SET** | PCS | SETS / PCS |
| `MRO-01-09-062` | SOKLIN LANTAI | **JERIGEN** | PCS | Jerigen / Jrg / Pcs |
| `MRO-05-03-050` | Sabun Cuci Tangan | **JERIGEN** | PCS | Jerigen / Jrg / Pcs |
| `MRO-05-01-001` | Kipas Dinding " SEKAI " IWF2639 220VAC | **PCS** | UNIT | PCS / Unit / Pcs |
| `MRO-07-08-068` | Tisu Toilet Roll, 4Ply | **PCS** | PACK | Pcs / pack |
| `HSE-01-03-033` | Sarung Tangan Chemical | **PSG** | PCS | PAIR / Pc |
| `MRO-05-06-001` | Acrylic | **LEMBAR** | PCS | Lembar / Pcs |
| `MRO-07-01-020` | Kertas HVS A4 Kuning | **RIM** | DUS | Rim / Dus |
| `MRO-07-07-018` | Dispenser galon atas , Cosmos | **UNIT** | PCS | Unt / Pcs |
| `MRO-07-08-050` | Minyak Lobby Duster (Conq'r Dust) Johnson | **JERIGEN** | PCS | Jrg / Pcs |
| `MRO-04-03-087` | Caliper (M) Digital Caliper | **PCS** | UNIT | PCS / Unit |
| `HSE-01-03-032` | Masking Tape Nachi | **ROLL** | PCS | Pcs / Roll |
| `MRO-01-09-056` | Lakban Kuning Hitam (Police Line) 3M | **ROLL** | PCS | Pcs / Roll |
| `MRO-05-01-002` | KIPAS ANGIN | **UNIT** | PCS | PCS / Unit / Unt |
| `MRO-05-06-013` | Cat Besi | **KG** | PAIL | Kg / PAIL |
| `MRO-07-08-056` | Kertas HVS | **PCS** | RIM | Pcs / Rim |
| `MRO-06-05-008` | Lakban Kain Kuning | **ROLL** | PCS | Pcs / Roll |
| `MRO-07-07-010` | Air Accu | **PCS** | PACK | Pcs / Pack |
| `MRO-06-05-027` | Double Tape | **ROLL** | PCS | Roll / Pcs |
| `HSE-01-03-001` | Sarung Tangan Comet Hitam | **PSG** | PCS | Psg / Pcs / Pair |
| `MRO-06-05-029` | Double Tape | **PCS** | ROLL | Pcs / Roll |
| `HSE-01-05-001` | Masker KN95 | **PACK** | BOX | Pack / PACK / BOX |
| `HSE-01-05-008` | Masker Medis | **PACK** | PCS, BOX | Pack / Pcs / BOX |

## 8. File Output Tahap 1

- `supabase/migrations/007_items_spec_notes.sql` (0.6 KB)
- `supabase/migrations/008_legacy_migration.sql` (2668.2 KB)
- `migration/output/locations_clean.csv`
- `migration/output/items_clean.csv`
- `migration/output/batches_clean.csv`
- `migration/output/transactions_clean.csv`
- `migration/output/migration_summary.json`

## 9. Cara Menjalankan di Supabase SQL Editor (Setelah Tinjauan Anda)

1. Pastikan migrasi `001`–`006` sudah dijalankan.
2. Jalankan `supabase/migrations/007_items_spec_notes.sql`.
3. Jalankan `supabase/migrations/008_legacy_migration.sql` (sudah dibungkus `BEGIN; ... COMMIT;` dan idempoten `ON CONFLICT DO NOTHING`).
4. Setelah itu, jalankan query cek cepat di SQL Editor:
   ```sql
   select count(*) as items, sum(current_stock) as total_stock from public.items;
   select count(*) as batches, sum(quantity) as total_batch_qty from public.batches;
   select count(*) as txs, sum(signed_delta) as net_tx from public.transactions;
   ```
5. Catatan `STO 18 Des 2026` (**141 baris** di `Tools`) sudah tersimpan di kolom `notes` untuk diverifikasi lewat modul **Stok Opname**.
6. **11 baris** memiliki tanggal keluar lebih awal daripada tanggal terima di spreadsheet (tanggal `IN` digeser tepat sebelum `OUT` pertama agar saldo berjalan tidak negatif).
7. **2 item** tanpa satuan di `Consumable` (`HSE-01-03-044/045`) diisi sementara `PSG`.
8. **62 SKU** berstatus `2 - BARU DARI BC` memakai kode BC asli sebagai SKU sementara (Q7 Opsi A).
