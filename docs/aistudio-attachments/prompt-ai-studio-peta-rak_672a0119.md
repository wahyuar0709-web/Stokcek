# Tugas: Upgrade Peta Rak StokCek

Kamu adalah senior engineer React 19 + TypeScript + Supabase yang bekerja di repo StokCek ini. Upgrade fitur Peta Rak secara bertahap.

## Cara kerja
1. Baca dulu `AGENTS.md`, `PRD.md`, `DESIGN.md`, `SKILL.md`, lalu kode terkait:
   - `src/views/RackMapView.tsx`, `src/domain/rackMap.ts`
   - `src/domain/bulkTransfer.ts`, `src/components/modals/BulkTransferModal.tsx`
   - `src/components/modals/TransactionModal.tsx`, `src/components/modals/CameraScannerModal.tsx`
   - `src/utils/urlRoute.ts`, `src/App.tsx`, `src/views/OpnameView.tsx`
2. Kerjakan **hanya FASE 0** sekarang. Setelah selesai, kirim laporan dan berhenti. Fase berikutnya dikerjakan kalau saya tulis "lanjut Fase N".
3. Di dalam satu fase, langsung eksekusi tanpa minta konfirmasi. Tanya hanya jika harus mengubah skema database, RPC, atau menambah dependensi.
4. Jika kode aktual berbeda dari deskripsi di prompt ini, ikuti kode aktual dan sebutkan bedanya di laporan.

## Yang sudah ada (jangan dibuat ulang)
- Grid 9 rak × 5 kolom × 4 tingkat (bin A–T), pintu masuk di depan Rak 6 dan 7.
- Cari barang, sorot lokasi, chip multi-lokasi, pemetaan kode lama `3-A`..`3-O` ke Rak 3.
- Label rak dengan barcode Code128 berisi kode lokasi (`rack-labels` di `PrintRoot.tsx`).
- Scan kode lokasi sudah membuka modal "Isi Rak" (`handleBarcodeDetected` di `App.tsx`).
- Transfer massal lewat `BulkTransferModal` dan RPC `rpc_transfer`.
- Prop `initialLocationCode` di `RackMapView` sudah ada, tetapi belum dikirim dari `App.tsx`.

## Aturan wajib
- Semua perubahan stok lewat RPC/`writeService` yang sudah ada. Jangan menulis langsung ke tabel.
- Jangan ubah skema, migrasi, atau RPC. Jangan tambah library.
- `viewer` hanya baca: sembunyikan semua tombol aksi jika `canEdit` false. Mode demo mengikuti pembatasan yang sudah ada.
- Perilaku offline mengikuti yang sudah ada di transfer dan transaksi.
- Logika murni di `src/domain/*`, bukan di komponen.
- Aksi stok memakai kode lokasi asli di batch (`batch.locationCode`), bukan kode kanonik. Bin `3A` bisa berisi posisi `3A` **dan** `3-A`; keduanya harus ikut.
- UI Bahasa Indonesia, mobile-first, target sentuh minimal 48×48px, input minimal 16px, mode terang dan gelap, token warna dari `DESIGN.md`.
- Status tidak boleh hanya dibedakan warna: selalu sertakan ikon dan teks.
- Ikon `lucide-react` dengan `strokeWidth={1.75}`. Tanpa `alert/confirm`.

---

## FASE 0: Rapikan lokasi (kerjakan sekarang)
Latar: di CSV migrasi, sebagian besar batch masih di `BELUM-DIATUR`, `RAK-7`, dan `RAK-4`, sehingga tidak muncul di grid.

**0.1 Stok tanpa bin terlihat di rak**
- Di `buildRackMapIndex`, kenali `RAK-1`..`RAK-9` sebagai "rak diketahui, bin belum ada". Simpan jumlah SKU unik per rak.
- Tombol rak menampilkan tambahan "+N tanpa bin". Di tampak depan, tampilkan banner "N SKU di Rak X belum punya bin" dengan tombol "Tempatkan".
- Area tersebut tetap muncul di "Area Lain". Jangan hitung ganda.

**0.2 Mode Penempatan**
- Tambah tombol "Tempatkan" di panel area non-grid (`BELUM-DIATUR`, `RAK-n`) dan di banner rak.
- Pakai ulang `BulkTransferModal` dengan prop opsional baru, misalnya `initialFromLocation` dan `initialToLocation`. Tanpa prop itu, perilaku lama tidak berubah.
- Alur: asal sudah terisi → pilih barang → pilih atau scan bin tujuan → pindahkan. Peta langsung diperbarui.
- Scan kode lokasi saat modal ini terbuka harus mengisi bin tujuan. Sekarang scan di modal hanya mencocokkan SKU.

**0.3 Panel Area Lain**
- Tambah pencarian (SKU/nama) dan paginasi 50 baris.

**0.4 Label status**
- Ganti "Ada stok" menjadi "Barang di sini". Rak lain tetap menampilkan jumlah SKU.

**Selesai jika:**
- Barang dari `BELUM-DIATUR` bisa dipindah ke bin `7A` dan langsung muncul di grid.
- Total stok per barang tidak berubah setelah transfer.
- Viewer tidak melihat tombol "Tempatkan".
- Panel dengan ratusan barang tetap lancar di HP.

---

## FASE 1: Scan dan aksi dari bin
- Modal "Isi Rak" hasil scan: tambah tombol "Lihat di Peta".
- Kirim `initialLocationCode` dari `App.tsx` ke `RackMapView`, sertakan di `key`, dan tambah parameter `?loc=6N` di `urlRoute.ts`.
- Tombol "Scan" di halaman peta rak: scan kode bin langsung memilih bin tersebut.
- Panel bin: tombol **Pindah**, **Masuk**, **Keluar**, **Cetak Label**, memakai modal dan cetak yang sudah ada. Tambah prop prefill seperlunya.
- **Keluar** tetap mengikuti aturan FEFO; batch karantina dan kedaluwarsa tidak boleh lolos ke pengeluaran normal.

**Selesai jika:** scan label bin → peta terbuka di bin itu → transaksi dari panel memakai lokasi yang benar, termasuk kode lama.

## FASE 2: Lapisan warna peta
- Pilihan mode di atas grid: **Isi** (default), **Stok Menipis**, **Kedaluwarsa/Karantina**, **Tidak Bergerak**, **Sering Keluar**.
- Stok menipis: pakai aturan yang sama dengan halaman inventori (`minStock`).
- Kedaluwarsa: pakai tanggal WIB dan ambang di pengaturan.
- Tidak bergerak: tanpa transaksi keluar 90 hari. Sering keluar: jumlah transaksi keluar 30 hari.
- Cek dulu apakah data transaksi di klien lengkap untuk rentang itu. Kalau dibatasi, jangan tampilkan angka menyesatkan; laporkan.
- Legenda mengikuti mode. Rak di baris atas juga diberi penanda. Pilihan mode disimpan di `localStorage` (dibungkus try/catch).

## FASE 3: Opname dan picking
- Opname per rak memakai scope `zone` yang sudah ada. Di peta, tandai bin: belum dihitung, sebagian, selesai, ada selisih. Urutan hitung: kolom 1→5, tingkat 1→4.
- Daftar Ambil (hanya di state, tanpa tabel baru): pilih beberapa barang dan jumlah, sarankan batch sesuai FEFO, urutkan rute dari pintu masuk: Rak 7→9, lalu Rak 6→1; dalam rak kolom 1→5, tingkat bawah→atas. Tampilkan nomor urut di peta.

## FASE 4 (opsional)
- Saran bin saat barang masuk: bin yang sudah berisi barang sama, lalu bin default, lalu bin kosong terdekat dari pintu masuk. Hanya saran, tetap bisa diubah.
- Jumlah rak, kolom, dan tingkat diturunkan dari data `locations`, bukan konstanta.

**Di luar lingkup:** peta 3D, editor denah drag-and-drop, persentase kapasitas bin.

---

## Verifikasi dan laporan (tiap fase)
1. Jalankan `npm run lint` dan `npm run build`. Keduanya harus lolos.
2. Uji fungsi domain baru dengan contoh input dan output, termasuk kode `3-A`, `RAK-7`, qty desimal, dan stok 0.
3. Cek di lebar 360px, mode terang dan gelap, serta peran viewer.
4. Laporan singkat: file yang diubah, bukti output lint/build/tes, hal yang belum diuji, dan risiko.

Jangan menyatakan selesai tanpa bukti. Kalau sesuatu tidak bisa diuji, tulis terus terang.
