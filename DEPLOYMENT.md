# Panduan Deploy StokCek — Cloudflare Pages + Supabase (Rp 0)

Panduan ini menyiapkan **StokCek** sebagai aplikasi web statis (Vite SPA + PWA offline-first) di **Cloudflare Pages** yang terhubung langsung ke backend **Supabase** (PostgreSQL, Row Level Security, RPC atomik, Auth, Storage privat, dan Edge Function `admin-users`).

## 1. Arsitektur Produksi

- **Frontend / PWA:** React 19 + Vite 8 + Tailwind CSS v4 → hasil build statis di folder `dist/`
- **Hosting:** Cloudflare Pages (HTTPS otomatis, wajib untuk kamera scan barcode & Service Worker)
- **Database & Keamanan:** Supabase PostgreSQL dengan RLS ketat (baca saja untuk klien; semua tulis melalui RPC `security definer`)
- **Autentikasi:** Supabase Auth (pendaftaran publik **dimatikan**; pengelolaan akun melalui Edge Function `admin-users`)
- **Penyimpanan Foto:** Supabase Storage bucket privat `media` (batas **2 MB per file**; foto dikompres otomatis di browser ke ~50–140 KB untuk item dan ~150–420 KB untuk nota/surat jalan)
- **Service Worker:** `public/sw.js` (`stokcek-static-v6`) — hanya menyimpan aset statis aplikasi dan **tidak pernah** men-cache respons API Supabase (`.supabase.co`, `.supabase.in`, `/rest/v1/`, `/auth/v1/`, `/storage/v1/`, `/functions/v1/`).

---

## 2. Siapkan Proyek Supabase

1. Buat proyek baru di [Supabase Dashboard](https://supabase.com/dashboard) (disarankan region **Southeast Asia / Singapore** agar latensi rendah dari Indonesia).
2. Di **Authentication → Providers → Email**, pastikan **Allow new users to sign up** dimatikan (nonaktif) agar hanya Admin yang dapat membuat akun pengguna.
3. Jalankan skrip migrasi SQL secara berurutan di **SQL Editor**:
   1. `supabase/migrations/001_schema.sql` — 12 tabel, RLS, pemisahan tabel harga (`item_prices`, `pr_prices` khusus Admin), dan bucket privat `media` (2 MB, `image/webp`, `image/jpeg`, `image/png`).
   2. `supabase/migrations/002_read_rpc.sql` — fungsi agregasi server (`rpc_dashboard_summary`, `rpc_stock_card`).
   3. `supabase/migrations/003_write_rpc.sql` — 17 fungsi tulis atomik (IN, OUT FEFO, TRANSFER, QUARANTINE, opname `systemQtyAtCount`, PR, item/lokasi/pengaturan, media).
   4. `supabase/migrations/004_backup_rpc.sql` — fungsi `rpc_import_backup` khusus Admin untuk impor/restore backup JSON dalam satu transaksi Postgres.
      - Saat menjalankan `004_backup_rpc.sql`, Supabase akan menampilkan peringatan *"Potential issue detected"* karena di dalam fungsi terdapat pernyataan `delete from` untuk mengosongkan tabel sebelum restore atomik. Ini aman (tidak ada `DROP`/`TRUNCATE`/`ALTER TABLE`, dilindungi peran `admin`, dan otomatis rollback jika ada kesalahan).
4. Deploy Edge Function `admin-users` (berada di `supabase/functions/admin-users`) menggunakan Supabase CLI:
   ```bash
   supabase functions deploy admin-users
   ```
   Pastikan `SUPABASE_SERVICE_ROLE_KEY` hanya disimpan sebagai secret di lingkungan Edge Function Supabase — **jangan pernah** menaruh `service_role` di frontend atau environment Cloudflare Pages.
5. Buat akun **Admin pertama** di **Authentication → Users** (email + password kuat), lalu pastikan baris di tabel `public.profiles` memiliki `role = 'admin'` dan `is_active = true`.
6. Salin nilai berikut dari **Project Settings → API**:
   - `Project URL` → untuk `VITE_SUPABASE_URL`
   - `anon public` key → untuk `VITE_SUPABASE_ANON_KEY`

---

## 3. Deploy Frontend ke Cloudflare Pages

1. Push repository GitHub Anda (branch `main`).
2. Buka **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
3. Pilih repository StokCek dan atur konfigurasi build:
   - **Framework preset:** `Vite` (atau `None`)
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Node.js version:** `22` (atur lewat variable `NODE_VERSION=22`)
4. Tambahkan **Environment Variables** (baik untuk *Production* maupun *Preview*):

| Nama Variable | Wajib | Keterangan |
| :--- | :---: | :--- |
| `VITE_SUPABASE_URL` | Ya | URL proyek Supabase (mis. `https://xxxx.supabase.co`) |
| `VITE_SUPABASE_ANON_KEY` | Ya | Kunci publik `anon` Supabase (bukan `service_role`) |
| `VITE_USER_EMAIL_DOMAIN` | Opsional | Domain email default jika operator login memakai username tanpa `@` |

5. Klik **Save and Deploy**. Cloudflare Pages otomatis menerbitkan HTTPS dan memicu build ulang setiap kali ada `push` ke branch `main`.
6. Tambahkan URL produksi Cloudflare Pages ke **Supabase Dashboard → Authentication → URL Configuration** (`Site URL` dan `Redirect URLs`).

> **Catatan SPA:** Jika rute dalam aplikasi dibuka langsung dan mengembalikan 404, pastikan `dist/_redirects` memuat `/* /index.html 200` (atau gunakan fallback SPA bawaan Cloudflare Pages).

---

## 4. Pengembangan Lokal & CI

```bash
npm ci
cp .env.example .env
# Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY di .env
npm run dev
```

Perintah pemeriksaan:
- `npm run lint` — pengecekan tipe TypeScript (`tsc --noEmit`).
- `npm run build` — build statis Vite ke `dist/`.
- `npm run start` — preview lokal hasil `dist/` di port `3000`.

Workflow GitHub Actions (`.github/workflows/ci-deploy.yml`) menjalankan `npm ci`, `npm run lint`, dan `npm run build` otomatis pada setiap `push`/`pull_request` ke `main` menggunakan Node.js 22.

---

## 5. Batas Paket Gratis Supabase & Kebijakan Backup

| Aspek | Batas Paket Gratis | Rekomendasi Operasional |
| :--- | :--- | :--- |
| **Database PostgreSQL** | 500 MB | Cukup untuk ratusan ribu baris transaksi. Pantau ukuran tabel di Dashboard Supabase. |
| **Storage (`media`)** | 1 GB total (batas **2 MB/file** per bucket) | Kompresi otomatis browser menjaga foto item ~50–140 KB dan nota ~150–420 KB (muat ribuan foto). |
| **Auto-Pause** | Proyek tidak aktif ~7 hari akan dijeda (*paused*) | Gunakan secara berkala atau buka Dashboard Supabase untuk *Restore/Resume* jika dijeda. |
| **Backup & Restore** | Tidak ada backup harian otomatis di paket gratis | **Wajib** jalankan **Ekspor Backup JSON** (menu **Pengaturan**, khusus Admin) secara berkala (mis. mingguan) dan simpan di penyimpanan aman (Google Drive/lokal). |

**Penting tentang Backup JSON:**
- Backup JSON berisi seluruh tabel data gudang (`settings`, `locations`, `items`, `item_prices`, `batches`, `purchase_requests`, `pr_prices`, `transactions`, `stock_counts`, `stock_count_entries`).
- File **foto di Supabase Storage tidak disertakan** di dalam JSON. Saat restore, `rpc_import_backup` otomatis mempertahankan referensi `photo_id` hanya bila metadata file terkait masih tersedia di tabel `public.media`.
- Saat mengembalikan backup, konfirmasi dua tahap di antarmuka akan mengganti seluruh data transaksi/master aktif secara atomik dalam satu transaksi Postgres.
