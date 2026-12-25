# StokCek: Tinjauan Tata Letak dan Alur Gudang

Acuan: commit `8e4b15c`, data contoh, layar HP 390×844, ditambah pembacaan kode. Desktop, kamera asli, dan pengguna nyata belum diuji. Belum ada desain sebelumnya, jadi struktur di bawah adalah usulan.

**Asumsi:** pengguna utama adalah operator dengan HP Android, sering satu tangan, bersarung tangan, dan sering terputus di tengah pekerjaan.

## Yang dipertahankan
Menu bawah, sebagian besar target sentuh sudah 44px ke atas, tombol +/- di opname, FEFO otomatis, peringatan batch diblokir, status berupa ikon dan teks.

## Temuan

### Risiko salah catat (kerjakan dulu)
1. Form Masuk/Keluar **langsung memilih barang pertama**. Operator bisa menyimpan jumlah ke barang yang salah.
2. Tanggal produksi dan kedaluwarsa terisi otomatis. Jika tidak dibaca dari label, urutan FEFO ikut salah.
3. "Penerima / Departemen" terisi otomatis "Logistik & Gudang".
4. Daftar opname tidak diurutkan per rak, sehingga operator bolak-balik.

### Lambat dipakai
5. Tombol scan ada di kanan atas, posisi tersulit untuk ibu jari.
6. Pilih barang memakai dropdown; tidak praktis untuk ratusan SKU.
7. Form tertutup setelah simpan, jadi transaksi beruntun harus dibuka ulang.
8. Stok: tab, tombol Tambah Barang, pencarian kedua, dan 3 dropdown membuat hanya 1 barang terlihat utuh.
9. Opname: daftar hitung baru muncul di dasar layar.
10. Detail barang: unggah foto ada di atas stok; posisi rak per lot di bawah lipatan.
11. Beranda: grafik mendahului antrean FEFO dan reorder.

### Keterbacaan
12. Judul halaman terpotong oleh 4 ikon di header. Keluar berdampingan dengan notifikasi.
13. Ada 59 pemakaian teks 9–11px. Di halaman Transaksi, sekitar 59% elemen teks di bawah 12px.
14. Istilah teknis terlihat pengguna: "Idempotency", "immutable", "Snapshot · Acuan hitung · Stok Live". Istilah IN/OUT bercampur dengan Masuk/Keluar.

## Arah desain
Pakai warna dan font yang sudah ada di `src/index.css`. Satu ciri utama: **kode rak besar seperti label rak** (font mono, kontras tinggi) di daftar stok, hasil scan, detail, dan opname. Selebihnya dibuat tenang.

## Struktur usulan (HP)

```
Kerangka (AppShell)
- Header: judul, status offline/antrean, notifikasi
- Menu bawah: Beranda | Stok | SCAN (tengah, besar) | Opname | Lainnya
- Lainnya: Riwayat, Reorder, Kartu Stok, Label, Pengaturan, Tema, Keluar

Hasil scan barang (Modal sebagai bottom sheet)
- Nama, SKU
- Kode rak besar, stok tersedia
- Tombol: Keluar, Masuk
- Tautan: Pindah, Detail

Form transaksi
- Barang (ItemPicker: cari atau scan; kosong jika tanpa konteks)
- Kode rak, stok tersedia
- Jumlah (input besar)
- Isian wajib sesuai jenis
- "Detail lain" (terlipat): referensi, catatan, foto
- Tombol menempel: "Keluarkan 3 PCS dari SP-B01-B1"
- Setelah simpan: "Scan berikutnya" atau "Selesai"

Stok
- Pencarian + scan
- Chip: Semua, Menipis, Habis, FEFO, Filter
- Baris: kode rak, nama, SKU, jumlah, status
- Tambah Barang: ikon di header, hanya Admin

Detail barang
- Nama, SKU, total
- Posisi per rak dan lot (urut FEFO)
- Keterangan, foto
- Kartu Stok, Label, Ubah
- Tombol menempel: Keluar, Masuk

Opname (mode hitung, layar penuh)
- Judul sesi, progres "1/3"
- Filter: Belum dihitung, Semua
- Kelompok per rak, urut zona-rak-bin
  - Nama barang, input besar, -/+
- Tombol menempel: Scan rak, Tinjau
- Tinjau: selisih, alasan, Posting; Batalkan sesi terpisah

Beranda
- Tugas: opname aktif, FEFO/karantina, reorder
- Mutasi terbaru
- Ringkasan angka (satu baris), grafik (Admin, paling bawah)
```

## Instruksi untuk AI Studio

### Aturan
- Satu tahap per giliran, lalu berhenti dan laporkan.
- Ubah tampilan dan alur saja. Jangan ubah API, database, atau aturan stok.
- Pakai komponen yang ada (`Modal`, `EmptyState`, `StatusIndicators`, `Toast`). Komponen baru hanya `ItemPicker` dan `RackCode`.
- Warna, font, dan ukuran lewat token tema.
- Desktop: pertahankan sidebar.
- Bukti tiap tahap: `npm run lint`, `npm run build`, dan screenshot 360×800 serta 390×844.

### Tahap 1: Cegah salah catat
- Form tidak memilih barang otomatis; Simpan nonaktif sebelum barang dipilih.
- Tanggal kosong. Saran dari masa simpan tampil sebagai tombol yang harus diketuk.
- Penerima kosong; pilihan terakhir boleh jadi saran.
- Urutkan opname menurut kode rak.
- **Uji:** buka Keluar dari Beranda: barang kosong. Opname tampil urut rak.

### Tahap 2: Scan dan transaksi cepat
- Pindahkan scan ke tengah menu bawah; buat hasil scan dan `ItemPicker` sesuai struktur.
- Scan rak menampilkan isi rak. Kode tidak dikenal: tampilkan kode dan tombol cari manual.
- Kamera gagal: input manual langsung fokus.
- Tambah "Scan berikutnya". Pindahkan Karantina/Pemusnahan keluar dari form Keluar biasa, tetap dengan konfirmasi.
- **Uji:** dari halaman mana pun, scan lalu Keluar tersimpan dengan 3 ketukan ditambah isi jumlah.

### Tahap 3: Tata letak
- Susun ulang header, Stok, Detail, dan Opname sesuai struktur.
- Hitung buta: angka sistem disembunyikan sampai fisik diisi. Peringatan muncul jika stok bergerak.
- **Uji:** minimal 4 barang terlihat di Stok dan 3 baris di Opname pada 390×844. Judul tidak terpotong di 360px.

### Tahap 4: Keterbacaan dan Beranda
- Teks minimal 12px, isi 14–16px, jumlah stok minimal 24px.
- Hapus paragraf penjelasan di atas halaman; pindahkan ke keadaan kosong bila perlu.
- Ganti istilah: Masuk, Keluar, Pindah. Sembunyikan ID idempotency.
- Susun ulang Beranda.
- **Uji:** tidak ada kelas `text-[9px]`, `text-[10px]`, `text-[11px]` di layar aplikasi (gaya cetak label boleh).
