# StokCek: Migrasi Backend ke Supabase

Instruksi untuk AI Studio. Pemilik repo **sudah menyetujui** migrasi dari Express + SQLite ke Supabase (syarat "Ask First" di `AGENTS.md` terpenuhi).

## 0. Aturan kerja

1. Baca `AGENTS.md`, `PRD.md`, `SKILL.md`, `src/data/repository.ts`, `src/domain/*`, `server.ts`, `server/db.ts`.
2. Kerja di branch `supabase`. Jangan push ke `main` (push ke `main` memicu deploy).
3. Kerjakan **satu fase per giliran**, lalu berhenti. Laporkan file yang diubah, hasil `npm run lint` + `npm run build`, dan hasil uji fase itu.
4. Jika sebuah langkah butuh dashboard Supabase (SQL Editor, Auth, Storage), berikan instruksinya ke pemilik dan tunggu. Jangan mengaku sudah menjalankannya.
5. `repository.ts` adalah sumber kebenaran aturan bisnis. Jangan menyederhanakan aturan atau pesan error (Bahasa Indonesia).
6. Frontend hanya boleh memakai `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY` (anon/publishable key). **`service_role` / secret key dilarang** ada di frontend atau repo.

## 1. Arsitektur target

| Sekarang | Target |
|---|---|
| Express routes | `supabase-js` + fungsi Postgres (RPC) |
| SQLite (`data_json`) | Tabel Postgres berkolom |
| Login scrypt + cookie | Supabase Auth |
| Folder `uploads/` | Storage bucket privat `media` |
| `/api/state` (semua data) | Query per halaman |
| Kelola user | Edge Function `admin-users` |
| VPS | Hosting statis gratis (Cloudflare Pages) |

Prinsip: **semua penulisan data lewat RPC**. Tabel hanya bisa dibaca langsung.

## Fase 1: Skema + RLS

Simpan sebagai `supabase/migrations/001_schema.sql`. Pemilik menjalankannya di SQL Editor pada proyek baru.

```sql
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  role text not null default 'viewer' check (role in ('admin','editor','viewer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.settings (
  id int primary key default 1 check (id = 1),
  company_name text not null default 'PT Rayard Deli Indonesia',
  expiry_warn_days int not null default 30 check (expiry_warn_days between 1 and 365),
  expiry_caution_days int not null default 60 check (expiry_caution_days <= 730),
  active_department text not null default 'Logistik & Gudang',
  updated_at timestamptz not null default now(),
  check (expiry_caution_days >= expiry_warn_days)
);
insert into public.settings (id) values (1);

create table public.locations (
  code text primary key,
  zone text not null,
  rack text not null default '',
  bin text not null default '',
  description text not null default '',
  is_active boolean not null default true
);

create table public.items (
  id text primary key default gen_random_uuid()::text,
  sku text not null unique check (sku ~ '^[A-Z0-9][A-Z0-9._-]{1,23}$'),
  name text not null,
  category text not null check (category in ('raw_material','spare_part','tools_indirect')),
  sub_category text not null default '',
  unit text not null,
  allow_decimal boolean not null default false,
  current_stock numeric(14,3) not null default 0 check (current_stock >= 0),
  min_stock numeric(14,3) not null default 0,
  reorder_point numeric(14,3) not null default 0,
  max_stock numeric(14,3) not null default 0,
  default_location_code text not null default '',
  photo_id uuid,
  track_batch boolean not null default false,
  shelf_life_days int,
  criticality text not null default 'standard' check (criticality in ('critical','essential','standard')),
  machine_ref text not null default '',
  lead_time_days int not null default 0,
  supplier_name text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Harga dipisah karena RLS membatasi baris, bukan kolom
create table public.item_prices (
  item_id text primary key references public.items(id) on delete cascade,
  unit_cost numeric(16,2) not null default 0
);

create table public.batches (
  id text primary key default gen_random_uuid()::text,
  item_id text not null references public.items(id),
  lot_number text not null,
  location_code text not null references public.locations(code) on update cascade,
  manufacture_date date,
  expiry_date date,
  quantity numeric(14,3) not null check (quantity >= 0),
  status text not null check (status in ('active','quarantine','depleted')),
  supplier_ref text not null default '',
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.batches (item_id, status);

create table public.purchase_requests (
  id text primary key default gen_random_uuid()::text,
  pr_number text not null unique,
  item_id text not null references public.items(id),
  sku text not null,
  item_name text not null,
  unit text not null,
  criticality text not null,
  current_stock_at_create numeric(14,3) not null,
  reorder_point numeric(14,3) not null,
  requested_qty numeric(14,3) not null check (requested_qty > 0),
  received_qty numeric(14,3) not null default 0,
  supplier_name text not null default '',
  status text not null default 'draft'
    check (status in ('draft','submitted','approved','partial','received','cancelled')),
  notes text not null default '',
  requested_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.pr_prices (
  pr_id text primary key references public.purchase_requests(id) on delete cascade,
  estimated_cost numeric(16,2) not null default 0
);

create table public.transactions (
  id text primary key, -- idempotency key
  group_ref text,
  type text not null check (type in ('IN','OUT','TRANSFER','ADJUST','QUARANTINE')),
  item_id text not null references public.items(id),
  sku text not null,
  item_name text not null,
  unit text not null,
  pos_id text not null,
  lot_number text not null,
  expiry_date date,
  qty numeric(14,3) not null,
  signed_delta numeric(14,3) not null,
  balance_before numeric(14,3) not null,
  balance_after numeric(14,3) not null,
  from_location text,
  to_location text,
  pr_id text,
  reference_doc text not null default '',
  counterparty text not null default '',
  reason text not null default '',
  notes text not null default '',
  actor_name text not null,
  actor_role text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.transactions (created_at desc, id desc);
create index on public.transactions (item_id, created_at);
create index on public.transactions (group_ref);

create table public.stock_counts (
  id text primary key default gen_random_uuid()::text,
  code text not null unique,
  title text not null,
  scope_type text not null check (scope_type in ('all','zone','category','critical')),
  scope_value text not null default '',
  status text not null check (status in ('draft','in_progress','completed','cancelled')),
  created_by_name text not null,
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.stock_count_entries (
  id text primary key default gen_random_uuid()::text,
  session_id text not null references public.stock_counts(id) on delete cascade,
  item_id text not null references public.items(id),
  sku text not null,
  item_name text not null,
  unit text not null,
  allow_decimal boolean not null,
  pos_id text not null,
  lot_number text not null,
  location_code text not null,
  expiry_date date,
  snapshot_system_qty numeric(14,3) not null,
  system_qty_at_count numeric(14,3),
  physical_qty numeric(14,3) check (physical_qty >= 0),
  live_stock_at_post numeric(14,3),
  variance_at_post numeric(14,3),
  had_conflict boolean not null default false,
  adjusted boolean not null default false,
  adjustment_tx_id text,
  reason text not null default ''
);
create index on public.stock_count_entries (session_id);

create table public.media (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('item','receipt')),
  entity_id text not null,
  storage_path text not null unique,
  mime_type text not null,
  size_bytes int not null,
  uploaded_by uuid not null references public.profiles(id),
  uploaded_by_name text not null,
  created_at timestamptz not null default now()
);

-- Peran pengguna aktif; null jika nonaktif / tidak dikenal
create function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, username, display_name)
  values (new.id, split_part(new.email,'@',1), split_part(new.email,'@',1));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Hak akses: baca saja, tanpa insert/update/delete langsung
do $$
declare t text;
begin
  foreach t in array array['profiles','settings','locations','items','item_prices','batches',
    'purchase_requests','pr_prices','transactions','stock_counts','stock_count_entries','media']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  foreach t in array array['settings','locations','items','batches','purchase_requests',
    'transactions','stock_counts','stock_count_entries','media']
  loop
    execute format('create policy read_active on public.%I for select to authenticated
      using (public.my_role() is not null)', t);
  end loop;
end $$;

create policy read_profiles on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() = 'admin');
create policy read_item_prices on public.item_prices for select to authenticated
  using (public.my_role() = 'admin');
create policy read_pr_prices on public.pr_prices for select to authenticated
  using (public.my_role() = 'admin');

-- Storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media','media', false, 2097152, array['image/webp','image/jpeg','image/png']);
create policy media_read on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.my_role() is not null);
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.my_role() in ('admin','editor'));
create policy media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and public.my_role() in ('admin','editor'));
```

**Uji:** user anon tidak bisa membaca apa pun; viewer dan editor mendapat 0 baris dari `item_prices`; `insert` langsung ke `transactions` ditolak.

## Fase 2: Login

- Dashboard: **matikan** pendaftaran publik (Authentication → "Allow new users to sign up").
- Username tetap dipakai: email internal `<username>@<USER_EMAIL_DOMAIN>`. Pakai satu domain konstan; pastikan diterima Supabase. Tidak ada email yang dikirim.
- Admin pertama: pemilik membuat user di dashboard (Auto Confirm), lalu `update public.profiles set role='admin' where username='...';`. Hapus layar "Setup Admin Pertama".
- Edge Function `admin-users` untuk buat user, ubah peran, nonaktifkan, reset password. Fungsi wajib memverifikasi JWT pemanggil ber-role `admin`, dan admin tidak boleh menonaktifkan/menurunkan dirinya sendiri. Password minimal 8 karakter.
- Ganti password sendiri: `supabase.auth.updateUser`.
- Pertahankan profil offline 7 hari, guard `logoutPending`, dan outbox per `userId`.

## Fase 3: Baca data

- Ganti `/api/state` dengan query per halaman. Transaksi: 50 per halaman, urut `created_at desc, id desc`.
- Ingat batas default 1.000 baris per query; jangan mengandalkan "ambil semua".
- Dashboard dan Kartu Stok (saldo awal per periode): hitung lewat RPC, bukan mengunduh semua transaksi.
- Buat lapisan mapper `snake_case` → tipe di `src/types/inventory.ts` agar komponen UI minim berubah.

## Fase 4: RPC penulisan

Simpan di `supabase/migrations/002_rpc.sql`. Setiap fungsi wajib:

- `security definer set search_path = ''`, nama tabel lengkap (`public.x`).
- Cek peran dengan `coalesce(public.my_role(),'')`, karena `null` tidak boleh lolos.
- Kunci baris barang (`for update`) **sebelum** cek duplikat idempotency key.
- `revoke execute ... from public, anon;` lalu `grant execute ... to authenticated;`.
- `actor_name` dan `actor_role` diambil dari `profiles`, bukan dari parameter.

Contoh acuan (ikuti polanya untuk fungsi lain):

```sql
create function public.rpc_receive(
  p_key text, p_item_id text, p_qty numeric, p_location text,
  p_lot text default '', p_mfg date default null, p_exp date default null,
  p_supplier_ref text default '', p_counterparty text default '',
  p_pr_id text default null, p_notes text default ''
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles; it public.items; pr public.purchase_requests;
  v_lot text; v_loc text := upper(trim(p_location)); v_exp date; v_mfg date;
  v_pos text; v_after numeric(14,3);
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role,'') not in ('admin','editor') then
    raise exception 'Akses ditolak.' using errcode = '42501';
  end if;
  if coalesce(p_key,'') = '' then raise exception 'Idempotency key wajib diisi.'; end if;

  select * into it from public.items where id = p_item_id for update;
  if not found then raise exception 'Barang tidak ditemukan.'; end if;
  if exists (select 1 from public.transactions where id = p_key) then
    return jsonb_build_object('tx_id', p_key, 'duplicate', true);
  end if;
  if not it.is_active then
    raise exception 'Barang "%" berstatus nonaktif. Aktifkan kembali sebelum mencatat barang masuk.', it.sku;
  end if;
  if p_qty is null or p_qty::text in ('NaN','Infinity','-Infinity') or p_qty < 0.001 then
    raise exception 'Jumlah harus lebih besar dari 0.';
  end if;
  if p_qty <> round(p_qty,3) then raise exception 'Maksimal 3 angka di belakang koma.'; end if;
  if not it.allow_decimal and p_qty <> trunc(p_qty) then
    raise exception 'Satuan barang ini hanya menerima bilangan bulat.';
  end if;
  if not exists (select 1 from public.locations where code = v_loc) then
    raise exception 'Lokasi rak "%" tidak ditemukan.', v_loc;
  end if;

  if it.track_batch then
    v_lot := upper(trim(coalesce(p_lot,''))); v_exp := p_exp; v_mfg := p_mfg;
    if v_lot = '' then raise exception 'Nomor Lot/Batch wajib diisi untuk barang ber-batch.'; end if;
    if v_exp is null then
      raise exception 'Tanggal kedaluwarsa (YYYY-MM-DD) wajib diisi untuk barang ber-batch.';
    end if;
    if v_mfg > v_exp then
      raise exception 'Tanggal produksi tidak boleh lebih baru dari tanggal kedaluwarsa.';
    end if;
  else
    v_lot := 'STD';
  end if;

  if p_pr_id is not null then
    select * into pr from public.purchase_requests where id = p_pr_id for update;
    if not found or pr.status not in ('approved','partial') then
      raise exception 'Permintaan Beli (PR) yang ditautkan tidak aktif atau sudah selesai.';
    end if;
    if pr.item_id <> it.id then
      raise exception 'Permintaan Beli (PR %) adalah untuk barang "%", bukan "%".', pr.pr_number, pr.sku, it.sku;
    end if;
    update public.purchase_requests
      set received_qty = received_qty + p_qty,
          status = case when received_qty + p_qty >= requested_qty then 'received' else 'partial' end,
          updated_at = now()
      where id = pr.id;
  end if;

  select id into v_pos from public.batches
    where item_id = it.id and lot_number = v_lot and location_code = v_loc
      and expiry_date is not distinct from v_exp and status <> 'quarantine'
    limit 1;
  if v_pos is null then
    insert into public.batches (item_id, lot_number, location_code, manufacture_date,
      expiry_date, quantity, status, supplier_ref)
    values (it.id, v_lot, v_loc, v_mfg, v_exp, p_qty, 'active', trim(coalesce(p_supplier_ref,'')))
    returning id into v_pos;
  else
    update public.batches
      set quantity = quantity + p_qty, status = 'active',
          supplier_ref = coalesce(nullif(trim(p_supplier_ref),''), supplier_ref), updated_at = now()
      where id = v_pos;
  end if;

  select coalesce(sum(quantity),0) into v_after from public.batches
    where item_id = it.id and status <> 'depleted';
  update public.items set current_stock = v_after, updated_at = now() where id = it.id;

  insert into public.transactions (id, type, item_id, sku, item_name, unit, pos_id, lot_number,
    expiry_date, qty, signed_delta, balance_before, balance_after, to_location, pr_id,
    reference_doc, counterparty, reason, notes, actor_name, actor_role)
  values (p_key, 'IN', it.id, it.sku, it.name, it.unit, v_pos, v_lot, v_exp, p_qty, p_qty,
    it.current_stock, v_after, v_loc, p_pr_id,
    coalesce(nullif(trim(p_supplier_ref),''), 'Penerimaan'),
    coalesce(nullif(trim(p_counterparty),''), nullif(it.supplier_name,''), 'Supplier'),
    case when p_pr_id is null then 'Barang Masuk' else 'Penerimaan dari PR' end,
    trim(coalesce(p_notes,'')), me.display_name, me.role);

  return jsonb_build_object('tx_id', p_key, 'duplicate', false);
end $$;

revoke execute on function public.rpc_receive from public, anon;
grant execute on function public.rpc_receive to authenticated;
```

Fungsi yang masih harus dibuat (port dari fungsi `*Op` di `repository.ts`):

| RPC | Acuan | Hal yang mudah terlewat |
|---|---|---|
| `rpc_issue` | `issueStockOp`, `fefo.ts` | FEFO: expiry (null terakhir), received_at, lot, lokasi. Tanggal hari ini `Asia/Jakarta`. Split: id `key-1..n`, `group_ref`=key, cek duplikat di `id` **atau** `group_ref`, `created_at` naik 1 ms. Termasuk mode `quarantine_scrap` |
| `rpc_transfer` | `transferStockOp` | Gabung hanya jika lot, expiry, dan status sama; `signed_delta`=0 |
| `rpc_quarantine` | `toggleQuarantineOp` | Tambahkan `p_key` (versi lama membuat id acak sehingga kirim ulang dobel) |
| `rpc_upsert_location`, `rpc_delete_location` | `upsertLocationOp`, `deleteLocationOp` | Ganti kode ikut memperbarui `default_location_code` |
| `rpc_upsert_item`, `rpc_set_item_active` | `upsertItemOp`, `setItemActiveOp` | Hanya admin yang boleh mengubah `unit_cost` |
| `rpc_opname_create`, `_update_entry`, `_post`, `_cancel` | `*StockCount*Op` | Aturan `systemQtyAtCount`, zona, stok negatif. `pos_id` berawalan `new-` berarti buat batch baru |
| `rpc_pr_create`, `rpc_pr_status` | `createPurchaseRequestOp`, `updatePRStatusOp` | Salin `ALLOWED_PR_TRANSITIONS`; biaya masuk `pr_prices` |
| `rpc_update_settings` | `updateSettingsOp` | Admin saja |
| `rpc_attach_media`, `rpc_delete_media` | `saveMediaRecord`, `deleteMediaRecord` | Cek entitas ada; lampiran receipt dibaca dari tabel `media`, `transactions` tidak diubah |

Di frontend: antrean offline memanggil RPC dengan `idempotencyKey` yang sama saat kirim ulang. Error jaringan tetap `pending`; error aturan bisnis menjadi `conflict`.

## Fase 5: Foto

Upload ke bucket `media` (`items/<uuid>.<ext>` atau `receipts/<uuid>.<ext>`), lalu `rpc_attach_media`. Tampilkan lewat signed URL atau `download()`. Jika RPC gagal, hapus file yang baru diunggah. Foto barang lama dihapus setelah penggantinya tersimpan.

## Fase 6: Backup, bersih-bersih, deploy

- Ekspor/impor JSON khusus admin (format `WarehouseDatabase` tetap). Impor lewat Edge Function atau RPC, **satu transaksi**, jangan lewat insert dari browser. Ekspor wajib mengambil semua halaman. Foto tidak termasuk.
- Hapus `server.ts`, `server/`, dependensi `express` dan `dotenv`, job deploy VPS di `ci-deploy.yml`, `DEPLOYMENT.md` lama.
- Sesuaikan `public/sw.js`: jangan cache request ke domain Supabase; naikkan versi cache.
- Perbarui `.env.example`, `AGENTS.md`, `PRD.md`, dan tulis `DEPLOYMENT.md` baru untuk Cloudflare Pages (`npm run build`, output `dist`).

## Uji akhir (wajib lulus)

- [ ] Viewer tidak bisa menulis, termasuk dengan memanggil RPC langsung
- [ ] Non-admin tidak bisa membaca harga
- [ ] Kirim ulang key yang sama tidak menggandakan stok
- [ ] Dua pengeluaran bersamaan tidak membuat stok negatif
- [ ] `current_stock` = jumlah batch aktif + karantina
- [ ] FEFO melewati batch kedaluwarsa dan karantina
- [ ] Opname zona tidak mengubah zona lain
- [ ] Antrean offline tersinkron setelah online

## Batas paket gratis

Proyek dijeda setelah sekitar seminggu tidak dipakai, database 500 MB, tidak ada backup otomatis. Ekspor JSON secara berkala.
