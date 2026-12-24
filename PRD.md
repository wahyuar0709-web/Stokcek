# StokCek — PRD & AI Coding Spec

> **Format Reference:** Spec-Driven Development pattern adapted from **`github/spec-kit`** and **`Fission-AI/OpenSpec`**.
> **Product:** StokCek — Sistem Inventaris Gudang Industri (Raw Material, Spare Part / MRO, & Tools / Indirect)
> **Organization:** PT Rayard Deli Indonesia
> **Stage:** Tahap 1 — Desain, Validasi Alur & Prototipe Internal (Tanpa Login, Penyimpanan Lokal)
> **Version:** 1.0.0
> **Last Updated:** 2026-12-24

---

## 1. Context & Problem

- **Who has the problem:**
  - **Operator Gudang (`Editor`)** yang mencatat penerimaan, pengeluaran, perpindahan rak/bin, karantina, dan hitung fisik harian di lantai gudang menggunakan ponsel/tablet atau PC.
  - **Planner / Maintenance Lead (`Editor` / `Admin`)** yang harus menjaga ketersediaan spare part kritis mesin, mencegah bahan baku kedaluwarsa, dan menyusun permintaan beli (PR).
  - **Manajemen / Auditor (`Viewer`)** yang membutuhkan akses cepat dan *read-only* terhadap saldo stok, Kartu Stok per rentang tanggal, dan laporan siap cetak PDF.
- **Current pain point:**
  - Pencatatan manual/spreadsheet menyebabkan duplikasi SKU, *phantom inventory* (selisih saldo sistem vs rak fisik), pengiriman *raw material* tidak mengikuti urutan kedaluwarsa (**FEFO**), dan keterlambatan reorder pada spare part kritis yang memicu *downtime* produksi.
  - Pencetakan Kartu Stok dan label rak barcode masih terpisah dari data stok aktif.
- **Business/User impact:**
  - Risiko *stockout* komponen kritis mesin, kerugian bahan baku kedaluwarsa (*scrap*), pemborosan waktu audit fisik, dan tidak adanya jejak audit (*who, when, lot, bin, before, after*).

---

## 2. Solution Overview

- **High-level summary:**
  StokCek adalah aplikasi **Progressive Web App (PWA)** berbahasa Indonesia untuk mengelola seluruh kategori barang gudang industri (**Raw Material**, **Spare Part / MRO**, dan **Tools / Indirect**) dalam satu katalog terpadu. Tahap 1 berjalan langsung tanpa login Google menggunakan penyimpanan lokal persisten (`localStorage`) + *Role Switcher* (`Admin` / `Editor` / `Viewer`) + Backup/Restore JSON, dengan arsitektur *Repository Layer* agar siap disambungkan ke **Firebase Firestore + Google Sign-In** pada Tahap 2 (*go-live*).
- **Core user journey:**
  1. Buka aplikasi → langsung masuk ke **Ringkasan Gudang** dengan data contoh realistis (*PT Rayard Deli Indonesia*), KPI prioritas, grafik IN/OUT 7 hari, dan daftar batch mendekati kedaluwarsa (**FEFO**).
  2. Kelola katalog **Master Inventaris** dan posisi stok per kombinasi `(Lot, Lokasi Bin)`.
  3. Catat **Barang Masuk (IN)** (termasuk tautan parsial ke PR), **Barang Keluar (OUT)** (auto-split FEFO lintas batch & blokir otomatis batch kedaluwarsa/karantina), **Transfer Antar-Bin**, dan **Karantina/Lepas**.
  4. Jalankan **Stock Opname / Cycle Count Dinamis** (per zona/kategori/kritikalitas) dengan deteksi konflik stok *live* sebelum posting penyesuaian (`ADJUST`).
  5. Tindak lanjuti **Peringatan Reorder** menjadi **Permintaan Beli (PR)** dengan pelacakan penerimaan parsial (*partial receipt*).
  6. Cetak **Kartu Stok PDF (A4 Portrait)** dengan Saldo Awal akurat serta **Label Rak Barcode Code-128B (SVG)** multi-format langsung dari browser.

---

## 3. Requirements (The Contract)

> *Rules for the AI agent: Every requirement has a unique ID referenced across code, reviews, and verification checks.*

### 3.1 Master Inventaris, Lokasi & Unified Stock Position

- **REQ-001:** Sistem harus mengelola satu katalog terpadu untuk tiga kategori barang: `raw_material`, `spare_part`, dan `tools_indirect`.
  - **Why:** Menghindari pencarian terpisah lintas gudang dan memungkinkan Stock Opname maupun cetak label gabungan.
  - **Done when:** Pengguna dapat memfilter dan membuat/mengubah item di ketiga kategori, termasuk atribut khusus (`trackBatch`, `shelfLifeDays`, `criticality`, `machineRef`, `leadTimeDays`, `supplierName`).
- **REQ-002:** Kode `sku` wajib unik, *case-normalized* huruf kapital, dan mematuhi pola barcode-safe ASCII `^[A-Z0-9][A-Z0-9._-]{1,23}$`; kode `location.code` wajib unik (contoh: `A-01-B2`).
  - **Why:** Mencegah duplikasi SKU (masalah utama MRO) dan menjamin kode dapat dikodekan ke barcode **Code-128B** tanpa gagal pindai.
  - **Done when:** Input SKU duplikat, karakter non-ASCII, atau >24 karakter ditolak dengan pesan error Bahasa Indonesia spesifik sebelum disimpan.
- **REQ-003:** Saldo seluruh item (baik ber-batch maupun non-batch) wajib disimpan per posisi `(Lot, Lokasi Bin)` dalam *Unified Position Model* (`lotNumber: 'STD'` untuk non-batch), di mana `item.currentStock` selalu sama dengan jumlah seluruh posisi `active` + `quarantine`.
  - **Why:** Menjamin transfer antar-rak parsial dan *Stock Opname* per bin selalu akurat tanpa logika ganda.
  - **Done when:** Setelah setiap transaksi `IN`, `OUT`, `TRANSFER`, `ADJUST`, atau `QUARANTINE`, total `sum(positions.quantity)` sama persis dengan `item.currentStock`.
- **REQ-004:** Item tidak boleh dihapus permanen; penonaktifan (*soft-delete* `isActive: false`) wajib diblokir jika `currentStock > 0`. Lokasi rak tidak boleh dihapus jika masih memiliki posisi stok aktif/karantina.
  - **Why:** Melindungi integritas riwayat Kartu Stok dan audit trail agar tidak terjadi referensi yatim.
  - **Done when:** Tombol nonaktifkan item/hapus lokasi ditolak disertai alasan jelas saat saldo > 0.

### 3.2 Integritas Angka, Tanggal & Ledger Transaksi

- **REQ-005:** Seluruh kalkulasi kuantitas wajib menggunakan pembulatan *integer-scaled* (`×1000`, presisi maks 3 desimal) untuk satuan curah (`KG`, `LITER`, `METER`, dll.) dan bilangan bulat untuk satuan diskrit (`PCS`, `SET`, `UNIT`, `BOX`, `ROLL` jika non-desimal).
  - **Why:** Menghilangkan galat *floating-point* (`0.1 + 0.2 = 0.30000000000000004`) yang memicu *ghost stock*.
  - **Done when:** Transaksi desimal seperti `0.3 - 0.1 - 0.2` menghasilkan tepat `0` dan unit `PCS` menolak input desimal `1.5`.
- **REQ-006:** Tanggal kalender produksi & kedaluwarsa (`manufactureDate`, `expiryDate`) wajib disimpan sebagai string `YYYY-MM-DD` dan dibandingkan terhadap tanggal lokal `Asia/Jakarta` (`UTC+7`), sedangkan stempel audit (`createdAt`, `updatedAt`, `postedAt`) menggunakan ISO timestamp lengkap.
  - **Why:** Mencegah bug pergeseran tanggal kedaluwarsa ±1 hari akibat konversi UTC.
  - **Done when:** Batch dengan `expiryDate` sama dengan tanggal hari ini di `Asia/Jakarta` belum dianggap kedaluwarsa; `expiryDate` kemarin otomatis diklasifikasikan kedaluwarsa.
- **REQ-007:** Setiap mutasi stok wajib memakai `idempotencyKey` unik sebagai ID transaksi dan menulis ke *immutable ledger* (`transactions`) yang tidak dapat diedit atau dihapus.
  - **Why:** Mencegah pencatatan ganda akibat klik cepat dan menjamin keutuhan jejak audit.
  - **Done when:** Submit ulang dengan `idempotencyKey` yang sama tidak membuat entri kedua maupun mengubah saldo dua kali; tidak ada tombol edit/hapus pada baris riwayat transaksi.

### 3.3 Penerimaan (IN), Pengeluaran FEFO (OUT), Transfer & Karantina

- **REQ-008:** Form **Barang Masuk (IN)** wajib memvalidasi `qty > 0`, bin tujuan, serta mewajibkan `lotNumber` + `expiryDate` untuk item `trackBatch: true`; mendukung tautan opsional ke PR aktif (`approved`/`partial`) untuk memperbarui `receivedQty` secara otomatis.
  - **Why:** Memastikan ketertelusuran batch sejak barang diterima dan menjaga akurasi status pengiriman supplier parsial.
  - **Done when:** Menyimpan IN dengan tautan PR menambah stok, menambah posisi batch, mencatat `transactions` bertipe `IN`, dan menaikkan `pr.receivedQty` (otomatis mengubah status PR ke `partial` atau `received`).
- **REQ-009:** Form **Barang Keluar (OUT)** wajib menerapkan pengurutan **FEFO** (*First-Expired, First-Out*) otomatis, memblokir batch **kedaluwarsa** atau **karantina** dari pengeluaran produksi normal, mendukung **Auto-Split Multi-Batch** bila permintaan melebihi satu batch terdekat, dan mencegah saldo negatif.
  - **Why:** Mencegah pemborosan bahan kedaluwarsa dan risiko keselamatan/mutu produksi.
  - **Done when:** Pengeluaran 25 KG dengan LOT-A (10 KG, exp lebih dekat) dan LOT-B (30 KG) otomatis menampilkan pratinjau split `10 KG + 15 KG` dan menghasilkan dua catatan ledger tertaut `groupRef` secara atomik; batch kedaluwarsa hanya dapat keluar lewat mode khusus `Karantina / Pemusnahan`.
- **REQ-010:** Sistem menyediakan aksi **Transfer Antar Lokasi Bin** (`TRANSFER`) yang memindahkan kuantitas dari posisi asal ke bin tujuan tanpa mengubah `currentStock` master, serta aksi **Karantina / Lepas Karantina** (`QUARANTINE`) dengan alasan wajib.
  - **Why:** Mendukung penataan ulang rak gudang dan isolasi fisik barang bermasalah.
  - **Done when:** Transfer memutasi kedua posisi bin dengan benar dan tetap tampil sebagai riwayat di Kartu Stok; batch yang dikarantina langsung tidak bisa dipilih di OUT normal.

### 3.4 Stock Opname / Cycle Count Dinamis

- **REQ-011:** Admin/Editor dapat membuat sesi **Stock Opname / Cycle Count** berdasarkan **Zona/Rak**, **Kategori**, atau **Spare Part Kritis**, mengisi `physicalQty` per posisi, dan meninjau selisih (*variance*).
  - **Why:** Memungkinkan audit berkala tanpa menghentikan seluruh operasi gudang.
  - **Done when:** Sesi opname mencatat `snapshotSystemQty`, menghitung selisih secara *real-time*, dan menyediakan input ramah sentuh (`48px`, tombol `− / +`).
- **REQ-012:** Saat posting penyesuaian opname, sistem wajib memeriksa ulang stok *live* tiap posisi (`liveStockAtPost`), menghitung delta aktual (`physicalQty - liveStockAtPost`), menandai `hadConflict: true` bila ada pergerakan di tengah sesi, membuat transaksi `ADJUST` untuk posisi berselisih, dan mengunci sesi ke status terminal `completed`.
  - **Why:** Mencegah *blind overwrite* ketika ada barang masuk/keluar saat opname berlangsung.
  - **Done when:** Sesi berstatus `completed` bersifat *read-only* penuh dan tidak dapat diubah/diposting ulang; konflik tampil jelas pada riwayat sesi.

### 3.5 Peringatan Reorder & Permintaan Beli (PR)

- **REQ-013:** Sistem otomatis mendeteksi item `currentStock <= reorderPoint` dan `currentStock === 0`, mengurutkannya berdasarkan prioritas (**Habis + Critical** paling atas), menghitung saran kuantitas pesan (`maxStock - currentStock`), dan menampilkan peringatan bila item sudah memiliki PR aktif (`draft`/`submitted`/`approved`/`partial`).
  - **Why:** Mencegah *stockout* spare part kritis sekaligus mencegah *double-ordering*.
  - **Done when:** Daftar Reorder dapat membuat PR satuan/massal dan langsung menandai PR aktif di baris item terkait.
- **REQ-014:** Siklus status PR wajib mengikuti transisi sah: `draft` → `submitted` → `approved` → `partial` → `received` (atau `cancelled` sebelum `received`).
  - **Why:** Menjaga tata kelola pengadaan barang gudang.
  - **Done when:** Perubahan status yang tidak sah disembunyikan/ditolak, dan pengguna dapat mencetak ringkasan PR dalam format A4.

### 3.6 Kartu Stok PDF, Label Rak Barcode & RBAC Lokal

- **REQ-015:** Halaman **Kartu Stok** harus mendukung filter rentang tanggal (`startDate`–`endDate`), menghitung **Saldo Awal** akurat (dari transaksi pertama dalam rentang atau saldo akhir terakhir sebelum `startDate`), menampilkan saldo berjalan, rincian posisi lot/bin aktif, dan siap cetak **A4 Portrait** lengkap dengan header *PT Rayard Deli Indonesia* & blok tanda tangan.
  - **Why:** Syarat wajib audit gudang fisik dan dokumentasi iso/internal.
  - **Done when:** `window.print()` menampilkan seluruh halaman tabel utuh (tidak terpotong di halaman 1) dalam mode Light paksa tanpa navigasi/tombol UI.
- **REQ-016:** Modul **Label Rak & Barcode** harus menghasilkan barcode **Code-128B** dalam format **SVG** murni di sisi klien (lengkap dengan *check digit* mod-103 dan *quiet zone* minimal 10× modul) dalam 3 format cetak: *A4 24 stiker*, *A4 12 stiker*, dan *Label Rak Besar 100×50mm*.
  - **Why:** Bekerja offline, hasil vektor tajam untuk printer laser/termal, dan benar-benar terbaca scanner laser/kamera.
  - **Done when:** Seluruh label terpilih dirender tajam dan tercetak rapi per kartu label (`break-inside: avoid`).
- **REQ-017:** Tahap 1 menyediakan **Role Switcher** (`Admin`, `Editor`, `Viewer`) + nama operator aktif yang langsung mengatur hak akses UI dan fungsi mutasi:
  - `Viewer`: hanya baca, filter, cari, lihat Kartu Stok/FEFO/PR, dan cetak PDF/label.
  - `Editor`: semua hak `Viewer` + tambah/edit item & lokasi, IN/OUT/Transfer/Karantina, Stock Opname, dan buat/kelola PR.
  - `Admin`: semua hak `Editor` + ubah profil perusahaan & ambang kedaluwarsa, Ekspor/Impor Backup JSON, dan Reset Data Contoh.
  - **Why:** Memungkinkan pengujian penuh pengalaman peran berbeda sebelum autentikasi cloud dipasang di Tahap 2.
  - **Done when:** Saat peran diganti ke `Viewer`, seluruh aksi tulis dinonaktifkan/disembunyikan dan pemanggilan mutasi di *repository* menolak eksekusi.

### 3.7 Penyimpanan Lokal, Backup JSON & PWA Offline-First

- **REQ-018:** Seluruh state disimpan persisten ke `localStorage` berversi (`stokcek_db_v1`) dengan perlindungan error kuota dan validasi skema saat dimuat atau diimpor dari file JSON.
  - **Why:** Data uji tidak hilang saat *refresh* dan dapat dibagikan antar perangkat lewat file backup JSON.
  - **Done when:** Ekspor JSON → Reset Data → Impor JSON memulihkan seluruh item, batch, transaksi, opname, PR, dan lokasi tanpa rusak.
- **REQ-019:** Aplikasi memenuhi standar **PWA** (`manifest.webmanifest`, service worker, ikon PNG 192/512/maskable/apple-touch-icon, tombol install dalam aplikasi + panduan iOS Safari, serta banner status jaringan `aria-live="polite"`).
  - **Why:** Dapat dipasang seperti aplikasi native di HP/tablet operator dan tetap terbuka tanpa sinyal.
  - **Done when:** Manifest dan service worker aktif di build Vite; tombol install disembunyikan otomatis saat mode `standalone`.

---

## 4. Guardrails & Rules to Keep

- **Tanpa Login pada Tahap 1:** Jangan menambahkan Firebase Auth, Google Sign-In, atau form API key pada Tahap 1.
- **Abstraksi Repository Siap Migrasi:** Seluruh operasi CRUD dan transaksi stok wajib melewati lapisan *repository/service* terpisah agar antarmuka tidak mengikat langsung ke `localStorage`.
- **Anti-Regresi Desain:** Ikuti token warna, tipografi (`Plus Jakarta Sans` + `JetBrains Mono tabular-nums`), target sentuh 48px mobile, *Zero-Pill static metadata*, dan `@media print` yang ditetapkan di **`DESIGN.md`**.
- **Minimal Dependencies:** Hindari paket eksternal berat untuk barcode/PDF — gunakan encoder **Code-128B SVG** murni dan `@media print` CSS standar.
- **Bahasa Konsisten:** Seluruh label UI, pesan validasi, status, dan dokumen cetak menggunakan **Bahasa Indonesia** yang jelas dan lugas.
- **No AI Slop:** Jangan menambahkan chatbot AI, skor buatan, status telemetry palsu, atau tombol tanpa fungsi.

---

## 5. Out of Scope (Tahap 1)

Fitur berikut sengaja ditunda ke **Tahap 2 (*Go-Live Cloud*)** atau fase lanjutan:
- Autentikasi **Google Sign-In** dan backend **Firebase Firestore** (serta penegakan `firestore.rules` server-side).
- Sinkronisasi *real-time* lintas banyak perangkat secara bersamaan dan antrean sinkronisasi *Background Sync* ke Google Apps Script / Cloud.
- Integrasi otomatis ke ERP eksternal (SAP/Odoo) atau modul PO/Akuntansi keuangan (*GL posting*, pajak/PPN, persetujuan multi-level email).
- Pemindaian barcode via kamera dengan *library* video berat (kolom pencarian & input cepat sudah dirancang siap menerima input langsung dari scanner USB/Bluetooth HID).
- Unggah lampiran foto fisik barang / surat jalan.

---

## 6. Open Questions / Future Decisions (Tahap 2)

- Saat siap *go-live* multi-pengguna: apakah backend Tahap 2 akan menggunakan **Firebase Firestore + Google Sign-In** (sesuai audit v2) atau **Google Apps Script v5.x + Google Sheets** (opsi awal di `DESIGN.md` v1.1.0)?
- Apakah nilai persediaan (`unitCost × qty`) perlu disembunyikan dari peran **Viewer** operasional (operator lantai gudang) dan hanya dibuka untuk **Admin** / manajemen?
- Apakah dibutuhkan nomor urut cetak khusus per surat jalan/form permintaan barang sesuai format dokumen resmi PT Rayard Deli Indonesia?
