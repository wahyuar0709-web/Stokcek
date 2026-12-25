# Instruksi Perbaikan StokCek (untuk AI Studio)

Acuan: commit `fd69790`. Temuan diuji dengan `src/data` dari commit `b024323`, karena folder itu tidak ada di GitHub.

## Aturan kerja
1. Kerjakan **satu tahap per giliran**, berurutan, lalu berhenti dan laporkan.
2. Periksa dulu apakah masalahnya masih ada di kode workspace (terutama `src/data/repository.ts`, yang mungkin lebih baru). Jika sudah beres, laporkan dan lewati.
3. Jangan menulis ulang atau mengganti `src/data` dari nol.
4. Arsitektur yang berlaku: Express + SQLite + login cookie HttpOnly. Bagian `AGENTS.md`/`PRD.md` yang menyebut `localStorage` tanpa login sudah usang. Jangan kembalikan ke sana.
5. Jangan ubah desain atau fitur di luar instruksi.
6. Di akhir tiap tahap, lampirkan hasil nyata `npm run lint`, `npm run build`, dan setiap "Uji" di tahap itu. Tulis "belum diuji" jika tidak bisa diuji.

## Tahap 0: Repo harus bisa di-build
- `.gitignore`: ganti `data/` menjadi `/data/` dan `uploads/` menjadi `/uploads/`. Baris lama ikut mengabaikan `src/data/`.
- Pastikan `src/data/repository.ts` dan `seed.ts` ikut ter-commit.
- `package.json`: `esbuild` menjadi `^0.28.0` (bentrok dengan Vite 8). Commit `package-lock.json`.
- **Uji:** dari clone baru, `npm ci && npm run lint && npm run build` lolos.

## Tahap 1: Angka stok salah (kritis)
**1a. Opname zona menghapus stok zona lain.** Di `createStockCountOp`, barang dengan rak default di zona terpilih tetapi stoknya di zona lain mendapat baris yang menunjuk posisi zona lain.
- Posisi cadangan hanya boleh berada di zona terpilih. Jika tidak ada, buat baris `new-` di rak default.
- Saat posting opname zona, tolak baris yang posisinya di luar zona.
- **Uji:** rak default zona P, stok 50 di zona Q; opname zona P, isi 0, posting. Stok tetap 50.

**1b. Posting opname membatalkan transaksi setelah penghitungan.**
- Tambah `systemQtyAtCount` pada baris opname: saldo posisi saat angka fisik diisi. Perbarui hanya jika angka fisik berubah (bukan saat alasan diedit). Kosongkan jika input dikosongkan.
- Posting: `selisih = fisik - systemQtyAtCount`; `stok baru = stok live + selisih`.
- Tolak posting jika `systemQtyAtCount` kosong (dihitung sebelum pembaruan) atau stok baru minus.
- Di `OpnameView.tsx`, tampilan selisih dan peringatan memakai acuan yang sama. Beri tahu pengguna: untuk hitung ulang, kosongkan lalu isi lagi.
- **Uji:** terima 10, hitung 10, keluar 3, posting: stok 7. Hitung 5 dari saldo 10, keluar 8, posting: ditolak.

**1c. Saldo Kartu Stok salah setelah opname multi-rak.** Baris berwaktu sama diurutkan berdasarkan ID acak.
- Beri `createdAt` berbeda (+1 ms per baris) pada posting opname dan pengeluaran multi-batch.
- Di `calculateStockCard`, untuk data lama dengan waktu sama, urutkan mengikuti rantai `balanceBefore` = `balanceAfter` sebelumnya.
- **Uji:** satu barang di 2 rak, sesuaikan keduanya; saldo akhir kartu = stok barang, ulangi 10 kali.

## Tahap 2: Sesi login dan offline
**2a. Logout saat offline tidak benar-benar logout (kritis di HP bersama).** Cookie tetap ada; setelah online dan dimuat ulang, aplikasi masuk tanpa password.
- Jika `/api/auth/logout` gagal karena jaringan, simpan penanda `logoutPending`. Saat boot, kirim logout dulu dan jangan masuk otomatis. Hapus penanda setelah berhasil atau setelah login baru.
- **Uji:** offline, klik Keluar: layar login tampil. Online, muat ulang: tetap diminta password.

**2b. Boot berjalan ulang setiap user berubah.** `loadAuthStatus` bergantung pada `handleAuthenticated` dan `currentUser?.id`, sehingga login memanggil `/api/state` dua kali dan logout offline menampilkan "Tidak Dapat Terhubung".
- Jalankan boot sekali saat mount; `applyServerDb` membaca user ID lewat ref.
- **Uji:** satu login = satu panggilan `/api/state`.

**2c. Aplikasi tidak bisa dibuka saat offline.**
- Setelah login/`me` berhasil, simpan profil saja (id, nama, peran, waktu simpan; tanpa token/password), berlaku 7 hari.
- Jika `status`/`me` gagal karena jaringan, tidak ada `logoutPending`, dan profil ada: buka dengan snapshot cache. Jika 401: hapus profil. Saat online lagi: validasi `me`, muat ulang state, kirim antrean.
- `sw.js`: saat install, cache juga file `/assets/*` yang dirujuk `index.html`; naikkan `CACHE_NAME`.
- **Uji:** login, matikan server, muat ulang: aplikasi terbuka.

**2d. Antrean offline.**
- Tambah `userId` pada item antrean; kirim dan tampilkan hanya milik user yang login.
- Tambahkan "[Offline, dibuat <waktu WIB>]" ke catatan. Jangan ubah `createdAt` transaksi.
- Status 502/503/504 dianggap gangguan jaringan (dicoba lagi), bukan konflik.
- Event `sync` di `sw.js` tidak pernah didaftarkan (`sync.register` tidak ada). Hapus kode itu.
- **Uji:** antrean user A tidak terkirim saat user B login.

## Tahap 3: Validasi dan keamanan
- Penerimaan: tolak `prId` milik barang lain, dan tolak barang nonaktif.
- Karantina: `target` hanya `active` atau `quarantine`.
- `trust proxy`: ganti `1` dengan env `TRUST_PROXY` (default `loopback`; Docker: `uniquelocal`; ubah string angka menjadi number).
- Produksi: database baru **kosong** kecuali `SEED_DEMO=1`; `/api/backup/reset-seed` balas 403; sembunyikan tombolnya.
- `DEPLOYMENT.md`: di baris crontab, `date +%F` menjadi `date +\%F`.
- **Uji:** keempat input salah dibalas 400/403; akses langsung (bukan localhost) dengan `X-Forwarded-For` palsu tetap kena 429; database baru berisi 0 barang.

## Tahap 4: Data besar
- Backup di atas 10 MB (sekitar 14 ribu transaksi) ditolak 413 saat restore. Beri route import parser sendiri (100 MB) **setelah** cek Admin; parser global melewati path itu.
- `writeWarehouseDatabase` menghapus dan menulis ulang semua tabel. Tulis hanya baris berubah, transaksi hanya insert baru; import/reset tetap ganti total. Perhatikan urutan foreign key.
- Kompres respons JSON besar dengan gzip.
- Paginasi riwayat transaksi belum perlu dikerjakan.
- **Uji:** 20 ribu transaksi, ekspor lalu impor: status 200 dan isi data sama.

## Penutup
Perbarui `AGENTS.md`, `PRD.md` (arsitektur saat ini; REQ-012 memakai `systemQtyAtCount`), dan `.env.example` (`TRUST_PROXY`, `SEED_DEMO`).
