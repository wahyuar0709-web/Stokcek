-- StokCek — Fase 1: Skema PostgreSQL + Row Level Security (RLS) + Storage
-- Idempoten: aman dijalankan ulang di SQL Editor tanpa menghapus data yang ada.
-- Catatan: jika public.profiles sudah ada dari proyek lain dengan kolom berbeda,
-- gunakan proyek Supabase baru atau periksa kolomnya terlebih dahulu.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  role text not null default 'viewer' check (role in ('admin','editor','viewer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  company_name text not null default 'PT Rayard Deli Indonesia',
  expiry_warn_days int not null default 30 check (expiry_warn_days between 1 and 365),
  expiry_caution_days int not null default 60 check (expiry_caution_days <= 730),
  active_department text not null default 'Logistik & Gudang',
  updated_at timestamptz not null default now(),
  check (expiry_caution_days >= expiry_warn_days)
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.locations (
  code text primary key,
  zone text not null,
  rack text not null default '',
  bin text not null default '',
  description text not null default '',
  is_active boolean not null default true
);

create table if not exists public.items (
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
create table if not exists public.item_prices (
  item_id text primary key references public.items(id) on delete cascade,
  unit_cost numeric(16,2) not null default 0
);

create table if not exists public.batches (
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
create index if not exists idx_batches_item_status on public.batches (item_id, status);

create table if not exists public.purchase_requests (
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

create table if not exists public.pr_prices (
  pr_id text primary key references public.purchase_requests(id) on delete cascade,
  estimated_cost numeric(16,2) not null default 0
);

create table if not exists public.transactions (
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
create index if not exists idx_transactions_created_id on public.transactions (created_at desc, id desc);
create index if not exists idx_transactions_item_created on public.transactions (item_id, created_at);
create index if not exists idx_transactions_group_ref on public.transactions (group_ref);

create table if not exists public.stock_counts (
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

create table if not exists public.stock_count_entries (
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
create index if not exists idx_stock_count_entries_session on public.stock_count_entries (session_id);

create table if not exists public.media (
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
create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;
revoke execute on function public.my_role() from public, anon;
grant execute on function public.my_role() to authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, username, display_name)
  values (new.id, split_part(new.email,'@',1), split_part(new.email,'@',1));
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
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
    execute format('drop policy if exists read_active on public.%I', t);
    execute format('create policy read_active on public.%I for select to authenticated
      using (public.my_role() is not null)', t);
  end loop;
end $$;

drop policy if exists read_profiles on public.profiles;
create policy read_profiles on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() = 'admin');

drop policy if exists read_item_prices on public.item_prices;
create policy read_item_prices on public.item_prices for select to authenticated
  using (public.my_role() = 'admin');

drop policy if exists read_pr_prices on public.pr_prices;
create policy read_pr_prices on public.pr_prices for select to authenticated
  using (public.my_role() = 'admin');

-- Storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media','media', false, 2097152, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;

drop policy if exists media_read on storage.objects;
create policy media_read on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.my_role() is not null);

drop policy if exists media_insert on storage.objects;
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.my_role() in ('admin','editor'));

drop policy if exists media_delete on storage.objects;
create policy media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and public.my_role() in ('admin','editor'));
