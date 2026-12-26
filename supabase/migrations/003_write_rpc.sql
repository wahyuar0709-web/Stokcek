-- StokCek — Fase 4: RPC Penulisan Atomik (Sumber kebenaran: src/data/repository.ts)
-- Idempoten: aman dijalankan ulang di Supabase SQL Editor.
-- Prinsip keamanan:
--   * security definer + set search_path = '' + nama tabel lengkap (public.*)
--   * cek peran dari public.profiles dengan coalesce(me.role, '')
--   * kunci baris barang (FOR UPDATE) SEBELUM cek duplikat idempotency key
--   * actor_name & actor_role selalu diambil dari public.profiles, bukan parameter
--   * revoke execute dari public, anon; grant execute hanya ke authenticated

-- 1. BARANG MASUK (IN)
create or replace function public.rpc_receive(
  p_key text,
  p_item_id text,
  p_qty numeric,
  p_location text,
  p_lot text default '',
  p_mfg date default null,
  p_exp date default null,
  p_supplier_ref text default '',
  p_counterparty text default '',
  p_pr_id text default null,
  p_notes text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  it public.items;
  pr public.purchase_requests;
  v_lot text;
  v_loc text := upper(btrim(coalesce(p_location, '')));
  v_exp date;
  v_mfg date;
  v_pos text;
  v_after numeric(14,3);
  v_next_recv numeric(14,3);
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if coalesce(btrim(p_key), '') = '' then
    raise exception 'Idempotency key wajib diisi.' using errcode = '22023';
  end if;

  -- Kunci baris barang terlebih dahulu sebelum cek duplikat
  select * into it from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.transactions where id = p_key) then
    return jsonb_build_object('tx_id', p_key, 'duplicate', true);
  end if;

  if not it.is_active then
    raise exception 'Barang "%" berstatus nonaktif. Aktifkan kembali sebelum mencatat barang masuk.', it.sku
      using errcode = '22023';
  end if;

  if p_qty is null or p_qty::text in ('NaN', 'Infinity', '-Infinity') or p_qty < 0.001 then
    raise exception 'Jumlah harus lebih besar dari 0.' using errcode = '22023';
  end if;
  if p_qty <> round(p_qty, 3) then
    raise exception 'Maksimal 3 angka di belakang koma.' using errcode = '22023';
  end if;
  if not it.allow_decimal and p_qty <> trunc(p_qty) then
    raise exception 'Satuan barang ini hanya menerima bilangan bulat.' using errcode = '22023';
  end if;

  if not exists (select 1 from public.locations where code = v_loc) then
    raise exception 'Lokasi rak "%" tidak ditemukan.', v_loc using errcode = '22023';
  end if;

  if it.track_batch then
    v_lot := upper(btrim(coalesce(p_lot, '')));
    v_exp := p_exp;
    v_mfg := p_mfg;
    if v_lot = '' then
      raise exception 'Nomor Lot/Batch wajib diisi untuk barang ber-batch.' using errcode = '22023';
    end if;
    if v_exp is null then
      raise exception 'Tanggal kedaluwarsa (YYYY-MM-DD) wajib diisi untuk barang ber-batch.' using errcode = '22023';
    end if;
    if v_mfg is not null and v_mfg > v_exp then
      raise exception 'Tanggal produksi tidak boleh lebih baru dari tanggal kedaluwarsa.' using errcode = '22023';
    end if;
  else
    v_lot := 'STD';
    v_exp := null;
    v_mfg := null;
  end if;

  if p_pr_id is not null and btrim(p_pr_id) <> '' then
    select * into pr from public.purchase_requests where id = p_pr_id for update;
    if not found or pr.status not in ('approved', 'partial') then
      raise exception 'Permintaan Beli (PR) yang ditautkan tidak aktif atau sudah selesai.'
        using errcode = '22023';
    end if;
    if pr.item_id <> it.id then
      raise exception 'Permintaan Beli (PR %) adalah untuk barang "%", bukan "%".', pr.pr_number, pr.sku, it.sku
        using errcode = '22023';
    end if;
    v_next_recv := round(pr.received_qty + p_qty, 3);
    update public.purchase_requests
      set received_qty = v_next_recv,
          status = case when v_next_recv >= pr.requested_qty then 'received' else 'partial' end,
          updated_at = now()
      where id = pr.id;
  end if;

  select b.id into v_pos
  from public.batches b
  where b.item_id = it.id
    and b.lot_number = v_lot
    and b.location_code = v_loc
    and b.expiry_date is not distinct from v_exp
    and b.status <> 'quarantine'
  limit 1
  for update;

  if v_pos is null then
    insert into public.batches (
      item_id, lot_number, location_code, manufacture_date,
      expiry_date, quantity, status, supplier_ref
    )
    values (
      it.id, v_lot, v_loc, v_mfg,
      v_exp, round(p_qty, 3), 'active', btrim(coalesce(p_supplier_ref, ''))
    )
    returning id into v_pos;
  else
    update public.batches
      set quantity = round(quantity + p_qty, 3),
          status = 'active',
          supplier_ref = coalesce(nullif(btrim(p_supplier_ref), ''), supplier_ref),
          updated_at = now()
      where id = v_pos;
  end if;

  select coalesce(sum(b.quantity), 0)::numeric(14,3)
  into v_after
  from public.batches b
  where b.item_id = it.id and b.status <> 'depleted';

  update public.items
    set current_stock = v_after, updated_at = now()
    where id = it.id;

  insert into public.transactions (
    id, type, item_id, sku, item_name, unit, pos_id, lot_number,
    expiry_date, qty, signed_delta, balance_before, balance_after, to_location, pr_id,
    reference_doc, counterparty, reason, notes, actor_name, actor_role, created_at
  )
  values (
    p_key, 'IN', it.id, it.sku, it.name, it.unit, v_pos, v_lot,
    v_exp, round(p_qty, 3), round(p_qty, 3), it.current_stock, v_after, v_loc, nullif(btrim(coalesce(p_pr_id, '')), ''),
    coalesce(nullif(btrim(p_supplier_ref), ''), 'Penerimaan'),
    coalesce(nullif(btrim(p_counterparty), ''), nullif(it.supplier_name, ''), 'Supplier'),
    case when nullif(btrim(coalesce(p_pr_id, '')), '') is null then 'Barang Masuk' else 'Penerimaan dari PR' end,
    btrim(coalesce(p_notes, '')), me.display_name, me.role, clock_timestamp()
  );

  return jsonb_build_object('tx_id', p_key, 'duplicate', false);
end;
$$;

revoke execute on function public.rpc_receive(text, text, numeric, text, text, date, date, text, text, text, text) from public, anon;
grant execute on function public.rpc_receive(text, text, numeric, text, text, date, date, text, text, text, text) to authenticated;

-- 2. BARANG KELUAR (OUT) — FEFO auto-split & quarantine_scrap
create or replace function public.rpc_issue(
  p_key text,
  p_item_id text,
  p_qty numeric,
  p_mode text default 'normal',
  p_specific_pos_id text default null,
  p_reference_doc text default '',
  p_counterparty text default '',
  p_reason text default '',
  p_notes text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  it public.items;
  pos public.batches;
  v_dept text;
  v_today date;
  v_mode text := coalesce(nullif(btrim(p_mode), ''), 'normal');
  v_base_ts timestamptz := clock_timestamp();
  v_running numeric(14,3);
  v_remaining numeric(14,3);
  v_available numeric(14,3);
  v_take numeric(14,3);
  v_next_pos numeric(14,3);
  v_after numeric(14,3);
  v_tx_id text;
  v_tx_ids text[] := array[]::text[];
  v_slice_ids text[] := array[]::text[];
  v_slice_qtys numeric[] := array[]::numeric[];
  v_idx int;
  v_count int;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if coalesce(btrim(p_key), '') = '' then
    raise exception 'Idempotency key wajib diisi.' using errcode = '22023';
  end if;

  -- Kunci baris barang terlebih dahulu sebelum cek duplikat
  select * into it from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.transactions where id = p_key or group_ref = p_key) then
    select coalesce(array_agg(t.id order by t.created_at asc, t.id asc), array[p_key])
    into v_tx_ids
    from public.transactions t
    where t.id = p_key or t.group_ref = p_key;
    return jsonb_build_object('tx_ids', v_tx_ids, 'count', coalesce(array_length(v_tx_ids, 1), 1), 'duplicate', true);
  end if;

  if not it.is_active then
    raise exception 'Barang "%" berstatus nonaktif. Aktifkan kembali sebelum mencatat pengeluaran.', it.sku
      using errcode = '22023';
  end if;

  if p_qty is null or p_qty::text in ('NaN', 'Infinity', '-Infinity') or p_qty < 0.001 then
    raise exception 'Jumlah harus lebih besar dari 0.' using errcode = '22023';
  end if;
  if p_qty <> round(p_qty, 3) then
    raise exception 'Maksimal 3 angka di belakang koma.' using errcode = '22023';
  end if;
  if not it.allow_decimal and p_qty <> trunc(p_qty) then
    raise exception 'Satuan barang ini hanya menerima bilangan bulat.' using errcode = '22023';
  end if;

  v_today := (now() at time zone 'Asia/Jakarta')::date;
  v_running := it.current_stock;
  select coalesce(active_department, 'Logistik & Gudang') into v_dept from public.settings where id = 1;

  if v_mode = 'quarantine_scrap' then
    select * into pos
    from public.batches
    where id = p_specific_pos_id and item_id = it.id
    for update;

    if not found then
      raise exception 'Pilih posisi batch karantina/kedaluwarsa yang valid.' using errcode = '22023';
    end if;
    if pos.status <> 'quarantine' and (pos.expiry_date is null or pos.expiry_date >= v_today) then
      raise exception 'Mode ini khusus untuk batch berstatus Karantina atau Kedaluwarsa.' using errcode = '22023';
    end if;
    if btrim(coalesce(p_reason, '')) = '' then
      raise exception 'Alasan pemusnahan/retur karantina wajib diisi.' using errcode = '22023';
    end if;
    if p_qty > pos.quantity then
      raise exception 'Jumlah melebihi saldo posisi (% %).', pos.quantity, it.unit using errcode = '22023';
    end if;

    v_next_pos := round(pos.quantity - p_qty, 3);
    update public.batches
      set quantity = v_next_pos,
          status = case when v_next_pos = 0 then 'depleted' else status end,
          updated_at = v_base_ts
      where id = pos.id;

    select coalesce(sum(b.quantity), 0)::numeric(14,3)
    into v_after
    from public.batches b
    where b.item_id = it.id and b.status <> 'depleted';

    update public.items set current_stock = v_after, updated_at = v_base_ts where id = it.id;

    insert into public.transactions (
      id, group_ref, type, item_id, sku, item_name, unit, pos_id, lot_number,
      expiry_date, qty, signed_delta, balance_before, balance_after, from_location,
      reference_doc, counterparty, reason, notes, actor_name, actor_role, created_at
    )
    values (
      p_key, p_key, 'OUT', it.id, it.sku, it.name, it.unit, pos.id, pos.lot_number,
      pos.expiry_date, round(p_qty, 3), -round(p_qty, 3), v_running, v_after, pos.location_code,
      coalesce(nullif(btrim(p_reference_doc), ''), 'SCRAP'),
      coalesce(nullif(btrim(p_counterparty), ''), 'Karantina / Retur'),
      btrim(p_reason),
      btrim(coalesce(p_notes, '')), me.display_name, me.role, v_base_ts
    );

    return jsonb_build_object('tx_ids', array[p_key], 'count', 1, 'duplicate', false);
  end if;

  -- Mode normal (FEFO atau posisi spesifik aktif & tidak kedaluwarsa)
  if p_specific_pos_id is not null and btrim(p_specific_pos_id) <> '' then
    select * into pos
    from public.batches
    where id = p_specific_pos_id and item_id = it.id
    for update;

    if not found or pos.status <> 'active' or pos.quantity <= 0 then
      raise exception 'Posisi stok yang dipilih tidak tersedia untuk pengeluaran normal.' using errcode = '22023';
    end if;
    if pos.expiry_date is not null and pos.expiry_date < v_today then
      raise exception 'Lot % sudah kedaluwarsa (%) dan diblokir dari pengeluaran normal.', pos.lot_number, pos.expiry_date
        using errcode = '22023';
    end if;
    if p_qty > pos.quantity then
      raise exception 'Saldo Lot % hanya % %. Gunakan mode FEFO Otomatis untuk membagi lintas batch.', pos.lot_number, pos.quantity, it.unit
        using errcode = '22023';
    end if;

    v_slice_ids := array[pos.id];
    v_slice_qtys := array[round(p_qty, 3)];
  else
    v_remaining := round(p_qty, 3);
    v_available := 0;

    for pos in
      select *
      from public.batches b
      where b.item_id = it.id
        and b.status = 'active'
        and b.quantity > 0
        and (b.expiry_date is null or b.expiry_date >= v_today)
      order by b.expiry_date asc nulls last, b.received_at asc, b.lot_number asc, b.location_code asc
      for update
    loop
      v_available := round(v_available + pos.quantity, 3);
      if v_remaining > 0 then
        v_take := least(v_remaining, pos.quantity);
        if v_take > 0 then
          v_slice_ids := array_append(v_slice_ids, pos.id);
          v_slice_qtys := array_append(v_slice_qtys, round(v_take, 3));
          v_remaining := round(v_remaining - v_take, 3);
        end if;
      end if;
    end loop;

    if v_remaining > 0 then
      raise exception 'Stok aktif siap pakai tidak mencukupi (tersedia % %, diminta % %). Batch kedaluwarsa/karantina otomatis dikecualikan.',
        v_available, it.unit, round(p_qty, 3), it.unit
        using errcode = '22023';
    end if;
  end if;

  v_count := coalesce(array_length(v_slice_ids, 1), 0);
  for v_idx in 1..v_count loop
    select * into pos from public.batches where id = v_slice_ids[v_idx];
    v_take := v_slice_qtys[v_idx];
    v_next_pos := round(pos.quantity - v_take, 3);

    update public.batches
      set quantity = v_next_pos,
          status = case when v_next_pos = 0 then 'depleted' else 'active' end,
          updated_at = v_base_ts
      where id = pos.id;

    v_after := round(v_running - v_take, 3);
    v_tx_id := case when v_count = 1 then p_key else p_key || '-' || v_idx::text end;

    insert into public.transactions (
      id, group_ref, type, item_id, sku, item_name, unit, pos_id, lot_number,
      expiry_date, qty, signed_delta, balance_before, balance_after, from_location,
      reference_doc, counterparty, reason, notes, actor_name, actor_role, created_at
    )
    values (
      v_tx_id, p_key, 'OUT', it.id, it.sku, it.name, it.unit, pos.id, pos.lot_number,
      pos.expiry_date, v_take, -v_take, v_running, v_after, pos.location_code,
      coalesce(nullif(btrim(p_reference_doc), ''), 'Pengeluaran'),
      coalesce(nullif(btrim(p_counterparty), ''), v_dept),
      coalesce(nullif(btrim(p_reason), ''), case when v_count > 1 then 'Pemakaian FEFO (Split)' else 'Pemakaian' end),
      btrim(coalesce(p_notes, '')), me.display_name, me.role,
      v_base_ts + ((v_idx - 1) * interval '1 millisecond')
    );

    v_tx_ids := array_append(v_tx_ids, v_tx_id);
    v_running := v_after;
  end loop;

  select coalesce(sum(b.quantity), 0)::numeric(14,3)
  into v_after
  from public.batches b
  where b.item_id = it.id and b.status <> 'depleted';

  update public.items set current_stock = v_after, updated_at = v_base_ts where id = it.id;

  return jsonb_build_object('tx_ids', v_tx_ids, 'count', v_count, 'duplicate', false);
end;
$$;

revoke execute on function public.rpc_issue(text, text, numeric, text, text, text, text, text, text) from public, anon;
grant execute on function public.rpc_issue(text, text, numeric, text, text, text, text, text, text) to authenticated;

-- 3. TRANSFER BIN
create or replace function public.rpc_transfer(
  p_key text,
  p_pos_id text,
  p_qty numeric,
  p_to_location text,
  p_reference_doc text default '',
  p_notes text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_item_id text;
  it public.items;
  src public.batches;
  dest_id text;
  v_to_loc text := upper(btrim(coalesce(p_to_location, '')));
  v_next_src numeric(14,3);
  v_after numeric(14,3);
  v_now timestamptz := clock_timestamp();
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if coalesce(btrim(p_key), '') = '' then
    raise exception 'Idempotency key wajib diisi.' using errcode = '22023';
  end if;

  select b.item_id into v_item_id from public.batches b where b.id = p_pos_id;
  if v_item_id is null then
    -- Tetap cek duplikat idempotency jika key pernah tercatat
    if exists (select 1 from public.transactions where id = p_key) then
      return jsonb_build_object('tx_id', p_key, 'duplicate', true);
    end if;
    raise exception 'Posisi stok asal tidak ditemukan atau kosong.' using errcode = '22023';
  end if;

  select * into it from public.items where id = v_item_id for update;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.transactions where id = p_key) then
    return jsonb_build_object('tx_id', p_key, 'duplicate', true);
  end if;

  select * into src from public.batches where id = p_pos_id for update;
  if not found or src.status = 'depleted' or src.quantity <= 0 then
    raise exception 'Posisi stok asal tidak ditemukan atau kosong.' using errcode = '22023';
  end if;

  if p_qty is null or p_qty::text in ('NaN', 'Infinity', '-Infinity') or p_qty < 0.001 then
    raise exception 'Jumlah harus lebih besar dari 0.' using errcode = '22023';
  end if;
  if p_qty <> round(p_qty, 3) then
    raise exception 'Maksimal 3 angka di belakang koma.' using errcode = '22023';
  end if;
  if not it.allow_decimal and p_qty <> trunc(p_qty) then
    raise exception 'Satuan barang ini hanya menerima bilangan bulat.' using errcode = '22023';
  end if;
  if p_qty > src.quantity then
    raise exception 'Jumlah transfer melebihi saldo lokasi asal (% %).', src.quantity, it.unit using errcode = '22023';
  end if;

  if not exists (select 1 from public.locations where code = v_to_loc) then
    raise exception 'Lokasi tujuan "%" belum terdaftar.', v_to_loc using errcode = '22023';
  end if;
  if v_to_loc = src.location_code then
    raise exception 'Lokasi tujuan tidak boleh sama dengan lokasi asal.' using errcode = '22023';
  end if;

  v_next_src := round(src.quantity - p_qty, 3);
  update public.batches
    set quantity = v_next_src,
        status = case when v_next_src = 0 then 'depleted' else status end,
        updated_at = v_now
    where id = src.id;

  select b.id into dest_id
  from public.batches b
  where b.item_id = it.id
    and b.lot_number = src.lot_number
    and b.expiry_date is not distinct from src.expiry_date
    and b.location_code = v_to_loc
    and b.status = src.status
  limit 1
  for update;

  if dest_id is not null then
    update public.batches
      set quantity = round(quantity + p_qty, 3),
          updated_at = v_now
      where id = dest_id;
  else
    insert into public.batches (
      item_id, lot_number, location_code, manufacture_date,
      expiry_date, quantity, status, supplier_ref, received_at, updated_at
    )
    values (
      it.id, src.lot_number, v_to_loc, src.manufacture_date,
      src.expiry_date, round(p_qty, 3), src.status, src.supplier_ref, src.received_at, v_now
    )
    returning id into dest_id;
  end if;

  select coalesce(sum(b.quantity), 0)::numeric(14,3)
  into v_after
  from public.batches b
  where b.item_id = it.id and b.status <> 'depleted';

  update public.items set current_stock = v_after, updated_at = v_now where id = it.id;

  insert into public.transactions (
    id, type, item_id, sku, item_name, unit, pos_id, lot_number,
    expiry_date, qty, signed_delta, balance_before, balance_after, from_location, to_location,
    reference_doc, counterparty, reason, notes, actor_name, actor_role, created_at
  )
  values (
    p_key, 'TRANSFER', it.id, it.sku, it.name, it.unit, dest_id, src.lot_number,
    src.expiry_date, round(p_qty, 3), 0, it.current_stock, v_after, src.location_code, v_to_loc,
    coalesce(nullif(btrim(p_reference_doc), ''), 'Transfer Bin'),
    'Internal Gudang',
    'Perpindahan Lokasi Rak',
    btrim(coalesce(p_notes, '')), me.display_name, me.role, v_now
  );

  return jsonb_build_object('tx_id', p_key, 'duplicate', false);
end;
$$;

revoke execute on function public.rpc_transfer(text, text, numeric, text, text, text) from public, anon;
grant execute on function public.rpc_transfer(text, text, numeric, text, text, text) to authenticated;

-- 4. KARANTINA / RILIS QC (dengan idempotency key)
create or replace function public.rpc_quarantine(
  p_key text,
  p_pos_id text,
  p_target text,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_item_id text;
  it public.items;
  pos public.batches;
  v_now timestamptz := clock_timestamp();
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if coalesce(btrim(p_key), '') = '' then
    raise exception 'Idempotency key wajib diisi.' using errcode = '22023';
  end if;

  if p_target not in ('active', 'quarantine') then
    raise exception 'Status target karantina harus "active" atau "quarantine".' using errcode = '22023';
  end if;

  select b.item_id into v_item_id from public.batches b where b.id = p_pos_id;
  if v_item_id is null then
    if exists (select 1 from public.transactions where id = p_key) then
      return jsonb_build_object('tx_id', p_key, 'duplicate', true);
    end if;
    raise exception 'Posisi stok tidak ditemukan atau kosong.' using errcode = '22023';
  end if;

  select * into it from public.items where id = v_item_id for update;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.transactions where id = p_key) then
    return jsonb_build_object('tx_id', p_key, 'duplicate', true);
  end if;

  select * into pos from public.batches where id = p_pos_id for update;
  if not found or pos.status = 'depleted' or pos.quantity <= 0 then
    raise exception 'Posisi stok tidak ditemukan atau kosong.' using errcode = '22023';
  end if;

  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'Alasan perubahan status karantina wajib diisi.' using errcode = '22023';
  end if;

  update public.batches
    set status = p_target, updated_at = v_now
    where id = pos.id;

  insert into public.transactions (
    id, type, item_id, sku, item_name, unit, pos_id, lot_number,
    expiry_date, qty, signed_delta, balance_before, balance_after, from_location, to_location,
    reference_doc, counterparty, reason, notes, actor_name, actor_role, created_at
  )
  values (
    p_key, 'QUARANTINE', it.id, it.sku, it.name, it.unit, pos.id, pos.lot_number,
    pos.expiry_date, pos.quantity, 0, it.current_stock, it.current_stock, pos.location_code, pos.location_code,
    case when p_target = 'quarantine' then 'KARANTINA' else 'RILIS-QC' end,
    'QC / Gudang',
    btrim(p_reason),
    case when p_target = 'quarantine'
      then 'Batch diblokir dari pengeluaran produksi normal.'
      else 'Batch dikembalikan ke status aktif.'
    end,
    me.display_name, me.role, v_now
  );

  return jsonb_build_object('tx_id', p_key, 'duplicate', false);
end;
$$;

revoke execute on function public.rpc_quarantine(text, text, text, text) from public, anon;
grant execute on function public.rpc_quarantine(text, text, text, text) to authenticated;

-- 5. LOKASI RAK (UPSERT & DELETE)
create or replace function public.rpc_upsert_location(
  p_code text,
  p_zone text,
  p_rack text default '',
  p_bin text default '',
  p_description text default '',
  p_is_active boolean default true,
  p_original_code text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_orig text := nullif(upper(btrim(coalesce(p_original_code, ''))), '');
  v_zone text;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if v_code = '' then
    raise exception 'Kode lokasi rak wajib diisi.' using errcode = '22023';
  end if;
  if v_code !~ '^[A-Z0-9][A-Z0-9_-]{1,19}$' then
    raise exception 'Kode lokasi hanya boleh huruf kapital, angka, strip (-), atau garis bawah (_), maks 20 karakter.'
      using errcode = '22023';
  end if;

  if (v_orig is null or v_orig <> v_code) and exists (select 1 from public.locations where code = v_code) then
    raise exception 'Kode lokasi "%" sudah terdaftar.', v_code using errcode = '23505';
  end if;

  v_zone := coalesce(nullif(upper(btrim(coalesce(p_zone, ''))), ''), nullif(split_part(v_code, '-', 1), ''), 'UMUM');

  if v_orig is not null then
    if not exists (select 1 from public.locations where code = v_orig) then
      raise exception 'Lokasi "%" tidak ditemukan.', v_orig using errcode = 'P0002';
    end if;

    update public.locations
      set code = v_code,
          zone = v_zone,
          rack = upper(btrim(coalesce(p_rack, ''))),
          bin = upper(btrim(coalesce(p_bin, ''))),
          description = btrim(coalesce(p_description, '')),
          is_active = coalesce(p_is_active, true)
      where code = v_orig;

    if v_orig <> v_code then
      update public.items
        set default_location_code = v_code, updated_at = now()
        where default_location_code = v_orig;
      update public.stock_count_entries
        set location_code = v_code
        where location_code = v_orig;
    end if;
  else
    insert into public.locations (code, zone, rack, bin, description, is_active)
    values (
      v_code,
      v_zone,
      upper(btrim(coalesce(p_rack, ''))),
      upper(btrim(coalesce(p_bin, ''))),
      btrim(coalesce(p_description, '')),
      coalesce(p_is_active, true)
    );
  end if;

  return jsonb_build_object('code', v_code);
end;
$$;

revoke execute on function public.rpc_upsert_location(text, text, text, text, text, boolean, text) from public, anon;
grant execute on function public.rpc_upsert_location(text, text, text, text, text, boolean, text) to authenticated;

create or replace function public.rpc_delete_location(
  p_code text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_code text := upper(btrim(coalesce(p_code, '')));
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.batches
    where location_code = v_code and status <> 'depleted' and quantity > 0
  ) then
    raise exception 'Lokasi "%" masih menampung stok aktif/karantina dan tidak dapat dihapus.', v_code
      using errcode = '22023';
  end if;

  if exists (select 1 from public.items where default_location_code = v_code) then
    raise exception 'Lokasi "%" masih menjadi rak default pada master barang. Ubah rak default barang tersebut terlebih dahulu.', v_code
      using errcode = '22023';
  end if;

  if exists (select 1 from public.batches where location_code = v_code) then
    raise exception 'Lokasi "%" memiliki riwayat posisi batch lama dan tidak dapat dihapus (nonaktifkan saja bila tidak dipakai).', v_code
      using errcode = '22023';
  end if;

  delete from public.locations where code = v_code;
  return jsonb_build_object('code', v_code, 'deleted', true);
end;
$$;

revoke execute on function public.rpc_delete_location(text) from public, anon;
grant execute on function public.rpc_delete_location(text) to authenticated;

-- 6. MASTER BARANG (UPSERT & SET ACTIVE) — unit_cost HANYA boleh diubah Admin
create or replace function public.rpc_upsert_item(
  p_payload jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  existing public.items;
  v_id text := nullif(btrim(coalesce(p_payload->>'id', '')), '');
  v_sku text := upper(btrim(coalesce(p_payload->>'sku', '')));
  v_name text := btrim(coalesce(p_payload->>'name', ''));
  v_category text := coalesce(p_payload->>'category', 'spare_part');
  v_sub_cat text := btrim(coalesce(p_payload->>'subCategory', ''));
  v_unit text := upper(btrim(coalesce(p_payload->>'unit', '')));
  v_allow_dec boolean := coalesce((p_payload->>'allowDecimal')::boolean, false);
  v_min numeric(14,3) := round(coalesce((p_payload->>'minStock')::numeric, 0), 3);
  v_rop numeric(14,3) := round(coalesce((p_payload->>'reorderPoint')::numeric, 0), 3);
  v_max numeric(14,3) := round(coalesce((p_payload->>'maxStock')::numeric, 0), 3);
  v_loc text := upper(btrim(coalesce(p_payload->>'defaultLocationCode', '')));
  v_cost numeric(16,2) := coalesce((p_payload->>'unitCost')::numeric, 0);
  v_track_batch boolean := coalesce((p_payload->>'trackBatch')::boolean, false);
  v_shelf_life int := case
    when v_track_batch and nullif(btrim(coalesce(p_payload->>'shelfLifeDays', '')), '') is not null
      then (p_payload->>'shelfLifeDays')::int
    else null
  end;
  v_crit text := coalesce(p_payload->>'criticality', 'standard');
  v_machine text := btrim(coalesce(p_payload->>'machineRef', ''));
  v_lead int := greatest(0, round(coalesce((p_payload->>'leadTimeDays')::numeric, 0))::int);
  v_supplier text := btrim(coalesce(p_payload->>'supplierName', ''));
  v_dup_name text;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if v_sku = '' then
    raise exception 'Kode SKU wajib diisi.' using errcode = '22023';
  end if;
  if length(v_sku) < 2 or length(v_sku) > 24 then
    raise exception 'Kode SKU harus terdiri dari 2–24 karakter.' using errcode = '22023';
  end if;
  if v_sku !~ '^[A-Z0-9][A-Z0-9._-]{1,23}$' then
    raise exception 'Kode SKU hanya boleh huruf kapital (A–Z), angka, titik, strip, atau garis bawah (ASCII aman untuk barcode).'
      using errcode = '22023';
  end if;
  if length(v_name) < 2 then
    raise exception 'Nama barang minimal 2 karakter.' using errcode = '22023';
  end if;
  if v_unit = '' then
    raise exception 'Satuan barang wajib diisi.' using errcode = '22023';
  end if;
  if v_category not in ('raw_material', 'spare_part', 'tools_indirect') then
    raise exception 'Kategori barang tidak valid.' using errcode = '22023';
  end if;
  if v_crit not in ('critical', 'essential', 'standard') then
    raise exception 'Tingkat kekritisan tidak valid.' using errcode = '22023';
  end if;

  select name into v_dup_name
  from public.items
  where sku = v_sku and (v_id is null or id <> v_id)
  limit 1;
  if v_dup_name is not null then
    raise exception 'Kode SKU "%" sudah digunakan oleh "%".', v_sku, v_dup_name using errcode = '23505';
  end if;

  if not exists (select 1 from public.locations where code = v_loc) then
    raise exception 'Lokasi rak default "%" belum terdaftar.', v_loc using errcode = '22023';
  end if;

  if v_min < 0 or v_rop < 0 or v_max < 0 then
    raise exception 'Batas stok minimum, ROP, dan maksimum tidak boleh negatif.' using errcode = '22023';
  end if;
  if v_max > 0 and v_rop > v_max then
    raise exception 'Reorder Point (ROP) tidak boleh melebihi Stok Maksimum.' using errcode = '22023';
  end if;
  if v_cost < 0 then
    raise exception 'Harga satuan tidak boleh negatif.' using errcode = '22023';
  end if;

  if v_id is not null then
    select * into existing from public.items where id = v_id for update;
    if not found then
      raise exception 'Data barang tidak ditemukan.' using errcode = 'P0002';
    end if;

    if existing.track_batch and not v_track_batch then
      if exists (
        select 1 from public.batches
        where item_id = existing.id
          and status <> 'depleted'
          and quantity > 0
          and (expiry_date is not null or lot_number <> 'STD')
      ) then
        raise exception 'Tidak dapat menonaktifkan pelacakan Lot/Batch selama masih ada saldo batch aktif. Kosongkan atau habiskan batch terlebih dahulu.'
          using errcode = '22023';
      end if;
    end if;

    if existing.allow_decimal and not v_allow_dec then
      if existing.current_stock <> trunc(existing.current_stock) or exists (
        select 1 from public.batches
        where item_id = existing.id
          and status <> 'depleted'
          and quantity <> trunc(quantity)
      ) then
        raise exception 'Tidak dapat mengubah ke bilangan bulat karena masih ada saldo stok desimal pada barang ini.'
          using errcode = '22023';
      end if;
    end if;

    update public.items
      set sku = v_sku,
          name = v_name,
          category = v_category,
          sub_category = v_sub_cat,
          unit = v_unit,
          allow_decimal = v_allow_dec,
          min_stock = v_min,
          reorder_point = v_rop,
          max_stock = v_max,
          default_location_code = v_loc,
          track_batch = v_track_batch,
          shelf_life_days = v_shelf_life,
          criticality = v_crit,
          machine_ref = v_machine,
          lead_time_days = v_lead,
          supplier_name = v_supplier,
          updated_at = now()
      where id = existing.id;

    -- Hanya Admin yang boleh mengubah harga satuan
    if me.role = 'admin' then
      insert into public.item_prices (item_id, unit_cost)
      values (existing.id, greatest(0, round(v_cost, 2)))
      on conflict (item_id) do update set unit_cost = excluded.unit_cost;
    end if;

    return jsonb_build_object('item_id', existing.id, 'sku', v_sku);
  else
    insert into public.items (
      sku, name, category, sub_category, unit, allow_decimal,
      current_stock, min_stock, reorder_point, max_stock, default_location_code,
      track_batch, shelf_life_days, criticality, machine_ref, lead_time_days,
      supplier_name, is_active
    )
    values (
      v_sku, v_name, v_category, v_sub_cat, v_unit, v_allow_dec,
      0, v_min, v_rop, v_max, v_loc,
      v_track_batch, v_shelf_life, v_crit, v_machine, v_lead,
      v_supplier, true
    )
    returning id into v_id;

    insert into public.item_prices (item_id, unit_cost)
    values (v_id, case when me.role = 'admin' then greatest(0, round(v_cost, 2)) else 0 end)
    on conflict (item_id) do nothing;

    return jsonb_build_object('item_id', v_id, 'sku', v_sku);
  end if;
end;
$$;

revoke execute on function public.rpc_upsert_item(jsonb) from public, anon;
grant execute on function public.rpc_upsert_item(jsonb) to authenticated;

create or replace function public.rpc_set_item_active(
  p_item_id text,
  p_is_active boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  it public.items;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  select * into it from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;

  if not coalesce(p_is_active, true) and it.current_stock > 0 then
    raise exception 'Barang "%" masih memiliki saldo % %. Kosongkan stok terlebih dahulu sebelum menonaktifkan.',
      it.sku, it.current_stock, it.unit
      using errcode = '22023';
  end if;

  update public.items
    set is_active = coalesce(p_is_active, true), updated_at = now()
    where id = it.id;

  return jsonb_build_object('item_id', it.id, 'is_active', coalesce(p_is_active, true));
end;
$$;

revoke execute on function public.rpc_set_item_active(text, boolean) from public, anon;
grant execute on function public.rpc_set_item_active(text, boolean) to authenticated;

-- 7. STOCK OPNAME (CREATE, UPDATE ENTRY, POST, CANCEL)
create or replace function public.rpc_opname_create(
  p_title text,
  p_scope_type text,
  p_scope_value text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_title text := btrim(coalesce(p_title, ''));
  v_scope_val text := case
    when p_scope_type = 'zone' then upper(btrim(coalesce(p_scope_value, '')))
    else btrim(coalesce(p_scope_value, ''))
  end;
  v_session_id text;
  v_code text;
  v_count int := 0;
  v_suffix text;
  v_try int := 0;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if v_title = '' then
    raise exception 'Judul sesi Stock Opname wajib diisi.' using errcode = '22023';
  end if;
  if p_scope_type not in ('all', 'zone', 'category', 'critical') then
    raise exception 'Cakupan stock opname tidak valid.' using errcode = '22023';
  end if;

  -- Buat kode unik SO-YYMM-XXXX
  loop
    v_try := v_try + 1;
    v_suffix := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
    v_code := 'SO-' || to_char(now() at time zone 'Asia/Jakarta', 'YYMM') || '-' || v_suffix;
    exit when not exists (select 1 from public.stock_counts where code = v_code) or v_try > 10;
  end loop;

  insert into public.stock_counts (code, title, scope_type, scope_value, status, created_by_name)
  values (v_code, v_title, p_scope_type, v_scope_val, 'in_progress', me.display_name)
  returning id into v_session_id;

  -- 1) Semua posisi batch non-depleted sesuai cakupan
  insert into public.stock_count_entries (
    session_id, item_id, sku, item_name, unit, allow_decimal,
    pos_id, lot_number, location_code, expiry_date, snapshot_system_qty,
    system_qty_at_count, physical_qty, reason
  )
  select
    v_session_id, i.id, i.sku, i.name, i.unit, i.allow_decimal,
    b.id, b.lot_number, b.location_code, b.expiry_date, b.quantity,
    null, null, ''
  from public.batches b
  join public.items i on i.id = b.item_id
  left join public.locations l on l.code = b.location_code
  where i.is_active = true
    and b.status <> 'depleted'
    and (
      p_scope_type = 'all'
      or (p_scope_type = 'zone' and coalesce(l.zone, split_part(b.location_code, '-', 1)) = v_scope_val)
      or (p_scope_type = 'category' and i.category = v_scope_val)
      or (p_scope_type = 'critical' and i.criticality = 'critical')
    );

  -- 2) Barang aktif yang belum tercakup di atas (pakai fallback posisi dalam zona atau baris 'new-<item_id>')
  insert into public.stock_count_entries (
    session_id, item_id, sku, item_name, unit, allow_decimal,
    pos_id, lot_number, location_code, expiry_date, snapshot_system_qty,
    system_qty_at_count, physical_qty, reason
  )
  select
    v_session_id,
    i.id,
    i.sku,
    i.name,
    i.unit,
    i.allow_decimal,
    coalesce(fb.id, 'new-' || i.id),
    coalesce(fb.lot_number, case when i.track_batch then 'LOT-OPNAME' else 'STD' end),
    coalesce(fb.location_code, i.default_location_code),
    fb.expiry_date,
    0,
    null,
    null,
    ''
  from public.items i
  left join public.locations dl on dl.code = i.default_location_code
  left join lateral (
    select b.id, b.lot_number, b.location_code, b.expiry_date
    from public.batches b
    left join public.locations bl on bl.code = b.location_code
    where b.item_id = i.id
      and (p_scope_type <> 'zone' or coalesce(bl.zone, split_part(b.location_code, '-', 1)) = v_scope_val)
    order by b.updated_at desc
    limit 1
  ) fb on true
  where i.is_active = true
    and not exists (
      select 1 from public.stock_count_entries e
      where e.session_id = v_session_id and e.item_id = i.id
    )
    and (
      p_scope_type = 'all'
      or (p_scope_type = 'category' and i.category = v_scope_val)
      or (p_scope_type = 'critical' and i.criticality = 'critical')
      or (p_scope_type = 'zone' and coalesce(dl.zone, split_part(i.default_location_code, '-', 1)) = v_scope_val)
    );

  select count(*)::int into v_count from public.stock_count_entries where session_id = v_session_id;
  if v_count = 0 then
    raise exception 'Tidak ada item atau posisi stok yang sesuai cakupan opname ini.' using errcode = '22023';
  end if;

  return jsonb_build_object('session_id', v_session_id, 'session_code', v_code);
end;
$$;

revoke execute on function public.rpc_opname_create(text, text, text) from public, anon;
grant execute on function public.rpc_opname_create(text, text, text) to authenticated;

create or replace function public.rpc_opname_update_entry(
  p_session_id text,
  p_entry_id text,
  p_physical_qty numeric,
  p_reason text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  sess public.stock_counts;
  ent public.stock_count_entries;
  pos public.batches;
  v_phys numeric(14,3);
  v_sys_at_count numeric(14,3);
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  select * into sess from public.stock_counts where id = p_session_id for update;
  if not found then
    raise exception 'Sesi opname tidak ditemukan.' using errcode = 'P0002';
  end if;
  if sess.status in ('completed', 'cancelled') then
    raise exception 'Sesi opname sudah dikunci dan tidak dapat diubah.' using errcode = '22023';
  end if;

  select * into ent from public.stock_count_entries where id = p_entry_id and session_id = p_session_id for update;
  if not found then
    raise exception 'Baris opname tidak ditemukan.' using errcode = 'P0002';
  end if;

  if p_physical_qty is not null then
    if p_physical_qty::text in ('NaN', 'Infinity', '-Infinity') or p_physical_qty < 0 then
      raise exception 'Jumlah fisik tidak boleh negatif.' using errcode = '22023';
    end if;
    if p_physical_qty <> round(p_physical_qty, 3) then
      raise exception 'Maksimal 3 angka di belakang koma.' using errcode = '22023';
    end if;
    if not ent.allow_decimal and p_physical_qty <> trunc(p_physical_qty) then
      raise exception 'Satuan barang ini hanya menerima bilangan bulat.' using errcode = '22023';
    end if;
    v_phys := round(p_physical_qty, 3);
  else
    v_phys := null;
  end if;

  -- Rekam system_qty_at_count HANYA saat physical_qty baru diisi atau berubah
  if v_phys is null then
    v_sys_at_count := null;
  elsif ent.physical_qty is null or v_phys <> ent.physical_qty then
    select * into pos from public.batches where id = ent.pos_id;
    if found and pos.status <> 'depleted' then
      v_sys_at_count := round(pos.quantity, 3);
    else
      v_sys_at_count := 0;
    end if;
  else
    v_sys_at_count := ent.system_qty_at_count;
  end if;

  update public.stock_count_entries
    set physical_qty = v_phys,
        system_qty_at_count = v_sys_at_count,
        reason = coalesce(p_reason, '')
    where id = ent.id;

  update public.stock_counts set updated_at = now() where id = sess.id;

  return jsonb_build_object('entry_id', ent.id, 'physical_qty', v_phys, 'system_qty_at_count', v_sys_at_count);
end;
$$;

revoke execute on function public.rpc_opname_update_entry(text, text, numeric, text) from public, anon;
grant execute on function public.rpc_opname_update_entry(text, text, numeric, text) to authenticated;

create or replace function public.rpc_opname_post(
  p_session_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  sess public.stock_counts;
  ent public.stock_count_entries;
  it public.items;
  pos public.batches;
  v_uncounted int;
  v_missing_ref int;
  v_pos_zone text;
  v_ent_zone text;
  v_pos_loc text;
  v_pos_id text;
  v_live_qty numeric(14,3);
  v_variance numeric(14,3);
  v_next_pos numeric(14,3);
  v_after numeric(14,3);
  v_had_conflict boolean;
  v_tx_id text;
  v_tx_seq int := 0;
  v_adjusted int := 0;
  v_conflicts int := 0;
  v_base_ts timestamptz := clock_timestamp();
  v_tx_ts timestamptz;
  v_posted_at timestamptz;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  select * into sess from public.stock_counts where id = p_session_id for update;
  if not found then
    raise exception 'Sesi opname tidak ditemukan.' using errcode = 'P0002';
  end if;
  if sess.status in ('completed', 'cancelled') then
    raise exception 'Sesi opname ini sudah selesai atau dibatalkan.' using errcode = '22023';
  end if;

  select count(*)::int into v_uncounted
  from public.stock_count_entries
  where session_id = sess.id and physical_qty is null;
  if v_uncounted > 0 then
    raise exception 'Masih ada % posisi yang belum diisi hasil hitung fisiknya.', v_uncounted
      using errcode = '22023';
  end if;

  select count(*)::int into v_missing_ref
  from public.stock_count_entries
  where session_id = sess.id and not adjusted and system_qty_at_count is null;
  if v_missing_ref > 0 then
    raise exception 'Ada % baris yang belum memiliki acuan saldo saat dihitung (systemQtyAtCount). Kosongkan angka fisik lalu isi kembali sebelum posting.', v_missing_ref
      using errcode = '22023';
  end if;

  -- Kunci semua barang yang terlibat dalam urutan deterministik
  perform 1
  from public.items
  where id in (select distinct item_id from public.stock_count_entries where session_id = sess.id)
  order by id
  for update;

  -- Validasi isolasi zona
  if sess.scope_type = 'zone' then
    for ent in select * from public.stock_count_entries where session_id = sess.id loop
      select * into pos from public.batches where id = ent.pos_id;
      v_pos_loc := case when found then pos.location_code else ent.location_code end;

      select coalesce(zone, split_part(v_pos_loc, '-', 1)) into v_pos_zone
      from public.locations where code = v_pos_loc;
      v_pos_zone := coalesce(v_pos_zone, split_part(v_pos_loc, '-', 1));

      select coalesce(zone, split_part(ent.location_code, '-', 1)) into v_ent_zone
      from public.locations where code = ent.location_code;
      v_ent_zone := coalesce(v_ent_zone, split_part(ent.location_code, '-', 1));

      if v_pos_zone <> sess.scope_value or v_ent_zone <> sess.scope_value then
        raise exception 'Baris % (%) berada di luar zona opname "%". Posting ditolak agar stok zona lain tidak berubah.',
          ent.sku, v_pos_loc, sess.scope_value
          using errcode = '22023';
      end if;
    end loop;
  end if;

  for ent in
    select * from public.stock_count_entries
    where session_id = sess.id and not adjusted
    order by id
  loop
    select * into it from public.items where id = ent.item_id;
    if not found then continue; end if;

    v_pos_id := null;
    if ent.pos_id not like 'new-%' then
      select * into pos from public.batches where id = ent.pos_id for update;
      if found then
        v_pos_id := pos.id;
        v_live_qty := case when pos.status <> 'depleted' then pos.quantity else 0 end;
      else
        v_live_qty := 0;
      end if;
    else
      v_live_qty := 0;
    end if;

    v_variance := round(ent.physical_qty - ent.system_qty_at_count, 3);
    v_next_pos := round(v_live_qty + v_variance, 3);

    if v_next_pos < 0 then
      raise exception 'Posting ditolak untuk % (%): stok live (% %) + selisih (%) menghasilkan stok negatif (% %). Kosongkan lalu hitung ulang posisi ini.',
        ent.sku, ent.location_code, v_live_qty, it.unit,
        case when v_variance > 0 then '+' || v_variance::text else v_variance::text end,
        v_next_pos, it.unit
        using errcode = '22023';
    end if;

    v_had_conflict := (v_live_qty <> ent.system_qty_at_count);
    if v_had_conflict then
      v_conflicts := v_conflicts + 1;
    end if;

    v_tx_id := null;
    if v_variance <> 0 then
      v_adjusted := v_adjusted + 1;
      v_tx_ts := v_base_ts + (v_tx_seq * interval '1 millisecond');
      v_tx_seq := v_tx_seq + 1;

      if v_pos_id is not null then
        update public.batches
          set quantity = v_next_pos,
              status = case
                when v_next_pos = 0 then 'depleted'
                when status = 'depleted' then 'active'
                else status
              end,
              updated_at = v_tx_ts
          where id = v_pos_id;
      else
        insert into public.batches (
          item_id, lot_number, location_code, manufacture_date,
          expiry_date, quantity, status, supplier_ref, received_at, updated_at
        )
        values (
          it.id, ent.lot_number, ent.location_code, null,
          ent.expiry_date, v_next_pos, case when v_next_pos = 0 then 'depleted' else 'active' end,
          sess.code, v_tx_ts, v_tx_ts
        )
        returning id into v_pos_id;
      end if;

      select coalesce(sum(b.quantity), 0)::numeric(14,3)
      into v_after
      from public.batches b
      where b.item_id = it.id and b.status <> 'depleted';

      update public.items
        set current_stock = v_after, updated_at = v_tx_ts
        where id = it.id;

      v_tx_id := 'ADJ-' || upper(to_char(v_tx_ts, 'YYMMDDHH24MISSMS')) || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

      insert into public.transactions (
        id, group_ref, type, item_id, sku, item_name, unit, pos_id, lot_number,
        expiry_date, qty, signed_delta, balance_before, balance_after,
        from_location, to_location, reference_doc, counterparty, reason, notes,
        actor_name, actor_role, created_at
      )
      values (
        v_tx_id, sess.code, 'ADJUST', it.id, it.sku, it.name, it.unit, v_pos_id, ent.lot_number,
        ent.expiry_date, abs(v_variance), v_variance, it.current_stock, v_after,
        case when v_variance < 0 then ent.location_code else null end,
        case when v_variance > 0 then ent.location_code else null end,
        sess.code,
        'Stock Opname',
        coalesce(nullif(btrim(ent.reason), ''), case when v_had_conflict then 'Penyesuaian Opname (Konflik Live)' else 'Penyesuaian Stock Opname' end),
        case when v_had_conflict then
          'Stok live berubah dari acuan hitung ' || ent.system_qty_at_count::text || ' menjadi ' || v_live_qty::text
          || ' sebelum posting. Selisih ' || case when v_variance > 0 then '+' || v_variance::text else v_variance::text end
          || ' diterapkan sehingga saldo menjadi ' || v_next_pos::text || ' ' || it.unit || '.'
        else
          'Hasil hitung fisik: ' || ent.physical_qty::text || ' ' || it.unit || '.'
        end,
        me.display_name, me.role, v_tx_ts
      );
    end if;

    update public.stock_count_entries
      set live_stock_at_post = v_live_qty,
          variance_at_post = v_variance,
          had_conflict = v_had_conflict,
          adjusted = true,
          adjustment_tx_id = v_tx_id
      where id = ent.id;
  end loop;

  v_posted_at := v_base_ts + (greatest(0, v_tx_seq - 1) * interval '1 millisecond');
  update public.stock_counts
    set status = 'completed',
        posted_at = v_posted_at,
        updated_at = v_posted_at
    where id = sess.id;

  return jsonb_build_object('adjusted_count', v_adjusted, 'conflict_count', v_conflicts);
end;
$$;

revoke execute on function public.rpc_opname_post(text) from public, anon;
grant execute on function public.rpc_opname_post(text) to authenticated;

create or replace function public.rpc_opname_cancel(
  p_session_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  sess public.stock_counts;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  select * into sess from public.stock_counts where id = p_session_id for update;
  if not found then
    raise exception 'Sesi opname tidak ditemukan.' using errcode = 'P0002';
  end if;
  if sess.status = 'completed' then
    raise exception 'Sesi opname yang sudah selesai tidak dapat dibatalkan.' using errcode = '22023';
  end if;

  update public.stock_counts
    set status = 'cancelled', updated_at = now()
    where id = sess.id;

  return jsonb_build_object('session_id', sess.id, 'status', 'cancelled');
end;
$$;

revoke execute on function public.rpc_opname_cancel(text) from public, anon;
grant execute on function public.rpc_opname_cancel(text) to authenticated;

-- 8. PURCHASE REQUEST (CREATE & UPDATE STATUS)
create or replace function public.rpc_pr_create(
  p_item_id text,
  p_requested_qty numeric,
  p_notes text default '',
  p_supplier_name text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  it public.items;
  v_unit_cost numeric(16,2) := 0;
  v_pr_id text;
  v_pr_number text;
  v_suffix text;
  v_try int := 0;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  select * into it from public.items where id = p_item_id;
  if not found then
    raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
  end if;
  if not it.is_active then
    raise exception 'Barang "%" berstatus nonaktif. Aktifkan kembali sebelum membuat Permintaan Beli (PR).', it.sku
      using errcode = '22023';
  end if;

  if p_requested_qty is null or p_requested_qty::text in ('NaN', 'Infinity', '-Infinity') or p_requested_qty < 0.001 then
    raise exception 'Jumlah harus lebih besar dari 0.' using errcode = '22023';
  end if;
  if p_requested_qty <> round(p_requested_qty, 3) then
    raise exception 'Maksimal 3 angka di belakang koma.' using errcode = '22023';
  end if;
  if not it.allow_decimal and p_requested_qty <> trunc(p_requested_qty) then
    raise exception 'Satuan barang ini hanya menerima bilangan bulat.' using errcode = '22023';
  end if;

  select coalesce(unit_cost, 0) into v_unit_cost from public.item_prices where item_id = it.id;

  loop
    v_try := v_try + 1;
    v_suffix := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
    v_pr_number := 'PR-' || to_char(now() at time zone 'Asia/Jakarta', 'YYMM') || '-' || v_suffix;
    exit when not exists (select 1 from public.purchase_requests where pr_number = v_pr_number) or v_try > 10;
  end loop;

  insert into public.purchase_requests (
    pr_number, item_id, sku, item_name, unit, criticality,
    current_stock_at_create, reorder_point, requested_qty, received_qty,
    supplier_name, status, notes, requested_by_name
  )
  values (
    v_pr_number, it.id, it.sku, it.name, it.unit, it.criticality,
    it.current_stock, it.reorder_point, round(p_requested_qty, 3), 0,
    btrim(coalesce(nullif(p_supplier_name, ''), it.supplier_name, '')),
    'draft', btrim(coalesce(p_notes, '')), me.display_name
  )
  returning id into v_pr_id;

  insert into public.pr_prices (pr_id, estimated_cost)
  values (v_pr_id, round(round(p_requested_qty, 3) * coalesce(v_unit_cost, 0), 2));

  return jsonb_build_object('pr_id', v_pr_id, 'pr_number', v_pr_number);
end;
$$;

revoke execute on function public.rpc_pr_create(text, numeric, text, text) from public, anon;
grant execute on function public.rpc_pr_create(text, numeric, text, text) to authenticated;

create or replace function public.rpc_pr_status(
  p_pr_id text,
  p_next_status text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  pr public.purchase_requests;
  v_ok boolean := false;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  select * into pr from public.purchase_requests where id = p_pr_id for update;
  if not found then
    raise exception 'Permintaan Beli tidak ditemukan.' using errcode = 'P0002';
  end if;

  -- ALLOWED_PR_TRANSITIONS identik dengan src/domain/validation.ts
  v_ok := (
    (pr.status = 'draft' and p_next_status in ('submitted', 'cancelled'))
    or (pr.status = 'submitted' and p_next_status in ('approved', 'draft', 'cancelled'))
    or (pr.status = 'approved' and p_next_status in ('partial', 'received', 'cancelled'))
    or (pr.status = 'partial' and p_next_status in ('partial', 'received', 'cancelled'))
  );

  if not v_ok then
    raise exception 'Transisi status PR dari "%" ke "%" tidak diizinkan.', pr.status, p_next_status
      using errcode = '22023';
  end if;

  update public.purchase_requests
    set status = p_next_status, updated_at = now()
    where id = pr.id;

  return jsonb_build_object('pr_id', pr.id, 'status', p_next_status);
end;
$$;

revoke execute on function public.rpc_pr_status(text, text) from public, anon;
grant execute on function public.rpc_pr_status(text, text) to authenticated;

-- 9. PENGATURAN GUDANG (Admin saja)
create or replace function public.rpc_update_settings(
  p_company_name text default null,
  p_expiry_warn_days int default null,
  p_expiry_caution_days int default null,
  p_active_department text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  cur public.settings;
  v_warn int;
  v_caution int;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') <> 'admin' then
    raise exception 'Aksi ini hanya dapat dilakukan oleh peran Admin.' using errcode = '42501';
  end if;

  select * into cur from public.settings where id = 1 for update;
  v_warn := coalesce(p_expiry_warn_days, cur.expiry_warn_days);
  v_caution := coalesce(p_expiry_caution_days, cur.expiry_caution_days);

  if v_warn < 1 or v_warn > 365 or v_caution < v_warn or v_caution > 730 then
    raise exception 'Ambang peringatan kedaluwarsa tidak valid (pastikan Hari Peringatan ≤ Hari Waspada).'
      using errcode = '22023';
  end if;

  update public.settings
    set company_name = coalesce(nullif(btrim(coalesce(p_company_name, '')), ''), cur.company_name),
        expiry_warn_days = v_warn,
        expiry_caution_days = v_caution,
        active_department = coalesce(nullif(btrim(coalesce(p_active_department, '')), ''), cur.active_department),
        updated_at = now()
    where id = 1;

  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.rpc_update_settings(text, int, int, text) from public, anon;
grant execute on function public.rpc_update_settings(text, int, int, text) to authenticated;

-- 10. METADATA MEDIA (siap dipakai Fase 5 Storage)
create or replace function public.rpc_attach_media(
  p_entity_type text,
  p_entity_id text,
  p_storage_path text,
  p_mime_type text,
  p_size_bytes int
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_path text := btrim(coalesce(p_storage_path, ''));
  v_media_id uuid;
  v_prev_path text;
  v_prev_id uuid;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  if p_entity_type not in ('item', 'receipt') then
    raise exception 'Tipe entitas media tidak valid.' using errcode = '22023';
  end if;
  if p_mime_type not in ('image/webp', 'image/jpeg', 'image/png') then
    raise exception 'Format gambar harus WebP, JPEG, atau PNG.' using errcode = '22023';
  end if;
  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 2097152 then
    raise exception 'Ukuran file gambar harus antara 1 byte dan 2 MB.' using errcode = '22023';
  end if;
  if v_path = '' or position('..' in v_path) > 0 or (
    p_entity_type = 'item' and v_path not like 'items/%'
  ) or (
    p_entity_type = 'receipt' and v_path not like 'receipts/%'
  ) then
    raise exception 'Path penyimpanan media tidak valid.' using errcode = '22023';
  end if;

  if p_entity_type = 'item' then
    select photo_id into v_prev_id from public.items where id = p_entity_id for update;
    if not found then
      raise exception 'Barang tidak ditemukan.' using errcode = 'P0002';
    end if;
    if v_prev_id is not null then
      select storage_path into v_prev_path from public.media where id = v_prev_id;
    end if;
  else
    if not exists (select 1 from public.transactions where id = p_entity_id) then
      raise exception 'Transaksi tidak ditemukan.' using errcode = 'P0002';
    end if;
  end if;

  insert into public.media (
    entity_type, entity_id, storage_path, mime_type, size_bytes, uploaded_by, uploaded_by_name
  )
  values (
    p_entity_type, p_entity_id, v_path, p_mime_type, p_size_bytes, me.id, me.display_name
  )
  returning id into v_media_id;

  if p_entity_type = 'item' then
    update public.items set photo_id = v_media_id, updated_at = now() where id = p_entity_id;
  end if;

  return jsonb_build_object(
    'id', v_media_id,
    'storage_path', v_path,
    'previous_photo_id', v_prev_id,
    'previous_photo_path', v_prev_path
  );
end;
$$;

revoke execute on function public.rpc_attach_media(text, text, text, text, int) from public, anon;
grant execute on function public.rpc_attach_media(text, text, text, text, int) to authenticated;

create or replace function public.rpc_delete_media(
  p_media_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  m public.media;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') not in ('admin', 'editor') then
    raise exception 'Peran Viewer hanya memiliki akses baca. Ubah peran ke Editor atau Admin untuk menyimpan perubahan.'
      using errcode = '42501';
  end if;

  select * into m from public.media where id = p_media_id for update;
  if not found then
    raise exception 'Data media tidak ditemukan.' using errcode = 'P0002';
  end if;

  if m.entity_type = 'item' then
    update public.items
      set photo_id = null, updated_at = now()
      where id = m.entity_id and photo_id = m.id;
  end if;

  delete from public.media where id = m.id;
  return jsonb_build_object('id', m.id, 'storage_path', m.storage_path);
end;
$$;

revoke execute on function public.rpc_delete_media(uuid) from public, anon;
grant execute on function public.rpc_delete_media(uuid) to authenticated;
