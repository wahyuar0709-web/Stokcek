-- StokCek — Fase 9 (Tahap 2): Dukungan specification, notes, & edit SKU pada RPC
-- Idempoten: aman dijalankan ulang di Supabase SQL Editor.
-- Prasyarat: 001_schema.sql s.d. 007_items_spec_notes.sql sudah dijalankan.

-- 1. Update rpc_upsert_item:
--    - Menyimpan specification & notes pada INSERT maupun UPDATE
--    - Validasi anti-duplikat SKU ketat (sudah termasuk edit SKU kapan saja)
--    - Saat SKU diubah, menyinkronkan sku pada purchase_requests & stock_count_entries
--      (transactions tetap imutabel sesuai invarian audit; tetap terhubung via item_id)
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
  v_spec text := btrim(coalesce(p_payload->>'specification', ''));
  v_notes text := btrim(coalesce(p_payload->>'notes', ''));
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
  where upper(sku) = v_sku and (v_id is null or id <> v_id)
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
          specification = v_spec,
          notes = v_notes,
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

    -- Sinkronkan label SKU pada dokumen aktif (bukan tabel imutabel transactions)
    if existing.sku <> v_sku then
      update public.purchase_requests
        set sku = v_sku, item_name = v_name, updated_at = now()
        where item_id = existing.id
          and status in ('draft', 'submitted', 'approved', 'partial');

      update public.stock_count_entries
        set sku = v_sku, item_name = v_name
        where item_id = existing.id
          and session_id in (
            select id from public.stock_counts where status in ('draft', 'in_progress')
          );
    end if;

    -- Hanya Admin yang boleh mengubah harga satuan
    if me.role = 'admin' then
      insert into public.item_prices (item_id, unit_cost)
      values (existing.id, greatest(0, round(v_cost, 2)))
      on conflict (item_id) do update set unit_cost = excluded.unit_cost;
    end if;

    return jsonb_build_object('item_id', existing.id, 'sku', v_sku);
  else
    insert into public.items (
      sku, name, specification, notes, category, sub_category, unit, allow_decimal,
      current_stock, min_stock, reorder_point, max_stock, default_location_code,
      track_batch, shelf_life_days, criticality, machine_ref, lead_time_days,
      supplier_name, is_active
    )
    values (
      v_sku, v_name, v_spec, v_notes, v_category, v_sub_cat, v_unit, v_allow_dec,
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

create index if not exists idx_transactions_item_in_created
  on public.transactions (item_id, created_at desc)
  where type = 'IN';

-- 2. Update rpc_bootstrap_warehouse agar menyertakan specification, notes, & last_in_at pada items
create or replace function public.rpc_bootstrap_warehouse(
  p_tx_page_size int default 50
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_limit int;
  v_settings jsonb;
  v_warn int := 30;
  v_caution int := 60;
  v_locations jsonb;
  v_items jsonb;
  v_batches jsonb;
  v_prs jsonb;
  v_stock_counts jsonb;
  v_stock_count_entries jsonb;
  v_item_media jsonb;
  v_transactions jsonb;
  v_tx_total_count int;
  v_tx_ids text[];
  v_receipt_media jsonb := '[]'::jsonb;
  v_item_prices jsonb := '[]'::jsonb;
  v_pr_prices jsonb := '[]'::jsonb;
  v_dashboard_summary jsonb := null;
begin
  v_role := public.my_role();
  if v_role is null then
    raise exception 'Akses ditolak: akun belum login atau tidak aktif.' using errcode = '42501';
  end if;

  v_limit := greatest(1, least(coalesce(p_tx_page_size, 50), 100));

  select
    jsonb_build_object(
      'id', s.id,
      'company_name', s.company_name,
      'expiry_warn_days', s.expiry_warn_days,
      'expiry_caution_days', s.expiry_caution_days,
      'active_department', s.active_department
    ),
    s.expiry_warn_days,
    s.expiry_caution_days
  into v_settings, v_warn, v_caution
  from public.settings s
  where s.id = 1;

  v_warn := coalesce(v_warn, 30);
  v_caution := coalesce(v_caution, 60);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'code', l.code,
        'zone', l.zone,
        'rack', l.rack,
        'bin', l.bin,
        'description', l.description,
        'is_active', l.is_active
      )
      order by l.code asc
    ),
    '[]'::jsonb
  )
  into v_locations
  from public.locations l;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', i.id,
        'sku', i.sku,
        'name', i.name,
        'specification', i.specification,
        'notes', i.notes,
        'category', i.category,
        'sub_category', i.sub_category,
        'unit', i.unit,
        'allow_decimal', i.allow_decimal,
        'current_stock', i.current_stock,
        'min_stock', i.min_stock,
        'reorder_point', i.reorder_point,
        'max_stock', i.max_stock,
        'default_location_code', i.default_location_code,
        'photo_id', i.photo_id,
        'track_batch', i.track_batch,
        'shelf_life_days', i.shelf_life_days,
        'criticality', i.criticality,
        'machine_ref', i.machine_ref,
        'lead_time_days', i.lead_time_days,
        'supplier_name', i.supplier_name,
        'is_active', i.is_active,
        'last_in_at', li.last_in_at,
        'created_at', i.created_at,
        'updated_at', i.updated_at
      )
      order by i.sku asc
    ),
    '[]'::jsonb
  )
  into v_items
  from public.items i
  left join (
    select t.item_id, max(t.created_at) as last_in_at
    from public.transactions t
    where t.type = 'IN'
    group by t.item_id
  ) li on li.item_id = i.id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'item_id', b.item_id,
        'lot_number', b.lot_number,
        'location_code', b.location_code,
        'manufacture_date', b.manufacture_date,
        'expiry_date', b.expiry_date,
        'quantity', b.quantity,
        'status', b.status,
        'supplier_ref', b.supplier_ref,
        'received_at', b.received_at,
        'updated_at', b.updated_at
      )
      order by b.id asc
    ),
    '[]'::jsonb
  )
  into v_batches
  from public.batches b
  where b.status <> 'depleted'
    and b.quantity > 0;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', pr.id,
        'pr_number', pr.pr_number,
        'item_id', pr.item_id,
        'sku', pr.sku,
        'item_name', pr.item_name,
        'unit', pr.unit,
        'criticality', pr.criticality,
        'current_stock_at_create', pr.current_stock_at_create,
        'reorder_point', pr.reorder_point,
        'requested_qty', pr.requested_qty,
        'received_qty', pr.received_qty,
        'supplier_name', pr.supplier_name,
        'status', pr.status,
        'notes', pr.notes,
        'requested_by_name', pr.requested_by_name,
        'created_at', pr.created_at,
        'updated_at', pr.updated_at
      )
      order by pr.created_at desc, pr.id desc
    ),
    '[]'::jsonb
  )
  into v_prs
  from public.purchase_requests pr;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', sc.id,
        'code', sc.code,
        'title', sc.title,
        'scope_type', sc.scope_type,
        'scope_value', sc.scope_value,
        'status', sc.status,
        'created_by_name', sc.created_by_name,
        'posted_at', sc.posted_at,
        'created_at', sc.created_at,
        'updated_at', sc.updated_at
      )
      order by sc.created_at desc, sc.id desc
    ),
    '[]'::jsonb
  )
  into v_stock_counts
  from public.stock_counts sc;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', e.id,
        'session_id', e.session_id,
        'item_id', e.item_id,
        'sku', e.sku,
        'item_name', e.item_name,
        'unit', e.unit,
        'allow_decimal', e.allow_decimal,
        'pos_id', e.pos_id,
        'lot_number', e.lot_number,
        'location_code', e.location_code,
        'expiry_date', e.expiry_date,
        'snapshot_system_qty', e.snapshot_system_qty,
        'system_qty_at_count', e.system_qty_at_count,
        'physical_qty', e.physical_qty,
        'live_stock_at_post', e.live_stock_at_post,
        'variance_at_post', e.variance_at_post,
        'had_conflict', e.had_conflict,
        'adjusted', e.adjusted,
        'adjustment_tx_id', e.adjustment_tx_id,
        'reason', e.reason
      )
      order by e.id asc
    ),
    '[]'::jsonb
  )
  into v_stock_count_entries
  from public.stock_count_entries e;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'entity_type', m.entity_type,
        'entity_id', m.entity_id,
        'storage_path', m.storage_path,
        'mime_type', m.mime_type,
        'size_bytes', m.size_bytes,
        'uploaded_by_name', m.uploaded_by_name,
        'created_at', m.created_at
      )
      order by m.created_at desc
    ),
    '[]'::jsonb
  )
  into v_item_media
  from public.media m
  where m.entity_type = 'item';

  select count(*)::int
  into v_tx_total_count
  from public.transactions;

  select
    coalesce(jsonb_agg(r.row_json order by r.created_at desc, r.id desc), '[]'::jsonb),
    array_agg(r.id)
  into v_transactions, v_tx_ids
  from (
    select
      t.created_at,
      t.id,
      jsonb_build_object(
        'id', t.id,
        'group_ref', t.group_ref,
        'type', t.type,
        'item_id', t.item_id,
        'sku', t.sku,
        'item_name', t.item_name,
        'unit', t.unit,
        'pos_id', t.pos_id,
        'lot_number', t.lot_number,
        'expiry_date', t.expiry_date,
        'qty', t.qty,
        'signed_delta', t.signed_delta,
        'balance_before', t.balance_before,
        'balance_after', t.balance_after,
        'from_location', t.from_location,
        'to_location', t.to_location,
        'pr_id', t.pr_id,
        'reference_doc', t.reference_doc,
        'counterparty', t.counterparty,
        'reason', t.reason,
        'notes', t.notes,
        'actor_name', t.actor_name,
        'actor_role', t.actor_role,
        'created_at', t.created_at
      ) as row_json
    from public.transactions t
    order by t.created_at desc, t.id desc
    limit v_limit
  ) r;

  if coalesce(array_length(v_tx_ids, 1), 0) > 0 then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'entity_id', m.entity_id
        )
      ),
      '[]'::jsonb
    )
    into v_receipt_media
    from public.media m
    where m.entity_type = 'receipt'
      and m.entity_id = any(v_tx_ids);
  end if;

  if v_role = 'admin' then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'item_id', ip.item_id,
          'unit_cost', ip.unit_cost
        )
        order by ip.item_id asc
      ),
      '[]'::jsonb
    )
    into v_item_prices
    from public.item_prices ip;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'pr_id', pp.pr_id,
          'estimated_cost', pp.estimated_cost
        )
        order by pp.pr_id asc
      ),
      '[]'::jsonb
    )
    into v_pr_prices
    from public.pr_prices pp;
  end if;

  begin
    v_dashboard_summary := public.rpc_dashboard_summary(v_warn, v_caution);
  exception
    when undefined_function then
      v_dashboard_summary := null;
  end;

  return jsonb_build_object(
    'settings', v_settings,
    'locations', v_locations,
    'items', v_items,
    'batches', v_batches,
    'purchase_requests', v_prs,
    'stock_counts', v_stock_counts,
    'stock_count_entries', v_stock_count_entries,
    'item_media', v_item_media,
    'transactions', v_transactions,
    'tx_total_count', coalesce(v_tx_total_count, 0),
    'receipt_media', v_receipt_media,
    'item_prices', v_item_prices,
    'pr_prices', v_pr_prices,
    'dashboard_summary', v_dashboard_summary
  );
end;
$$;

revoke execute on function public.rpc_bootstrap_warehouse(int) from public, anon;
grant execute on function public.rpc_bootstrap_warehouse(int) to authenticated;
