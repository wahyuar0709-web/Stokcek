-- StokCek — Fase 6: RPC Impor Backup JSON Atomik (Khusus Admin)
-- Idempoten: aman dijalankan ulang di Supabase SQL Editor.
-- Semua penulisan berjalan dalam SATU transaksi Postgres dengan validasi peran admin.
-- Catatan: Foto di Supabase Storage tidak termasuk dalam backup JSON; referensi photo_id
-- dipertahankan hanya bila metadata media terkait masih ada di tabel public.media.

create or replace function public.rpc_import_backup(
  p_backup jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.profiles;
  v_schema int;
  v_settings jsonb;
  v_locations jsonb;
  v_items jsonb;
  v_batches jsonb;
  v_prs jsonb;
  v_transactions jsonb;
  v_stock_counts jsonb;
  v_session jsonb;
  v_entry jsonb;
  v_loc jsonb;
  v_item jsonb;
  v_batch jsonb;
  v_pr jsonb;
  v_tx jsonb;
  v_warn int;
  v_caution int;
  v_photo_uuid uuid;
  v_item_count int := 0;
  v_loc_count int := 0;
  v_batch_count int := 0;
  v_pr_count int := 0;
  v_tx_count int := 0;
  v_sc_count int := 0;
  v_entry_count int := 0;
begin
  select * into me from public.profiles where id = auth.uid() and is_active;
  if coalesce(me.role, '') <> 'admin' then
    raise exception 'Akses ditolak: impor backup JSON hanya diizinkan untuk peran Admin.'
      using errcode = '42501';
  end if;

  if p_backup is null or jsonb_typeof(p_backup) <> 'object' then
    raise exception 'Format backup JSON tidak valid.' using errcode = '22023';
  end if;

  v_schema := nullif(p_backup->>'schemaVersion', '')::int;
  if v_schema is distinct from 1 then
    raise exception 'Versi skema backup tidak didukung (harus schemaVersion: 1).' using errcode = '22023';
  end if;

  v_settings := coalesce(p_backup->'settings', '{}'::jsonb);
  v_locations := p_backup->'locations';
  v_items := p_backup->'items';
  v_batches := p_backup->'batches';
  v_prs := p_backup->'purchaseRequests';
  v_transactions := p_backup->'transactions';
  v_stock_counts := p_backup->'stockCounts';

  if jsonb_typeof(v_locations) <> 'array'
     or jsonb_typeof(v_items) <> 'array'
     or jsonb_typeof(v_batches) <> 'array'
     or jsonb_typeof(v_prs) <> 'array'
     or jsonb_typeof(v_transactions) <> 'array'
     or jsonb_typeof(v_stock_counts) <> 'array' then
    raise exception 'Struktur array backup tidak lengkap (locations, items, batches, purchaseRequests, transactions, stockCounts wajib berupa array).'
      using errcode = '22023';
  end if;

  -- Hapus data lama dalam urutan FK ketat (satu transaksi; rollback otomatis jika ada error)
  delete from public.stock_count_entries;
  delete from public.stock_counts;
  delete from public.pr_prices;
  delete from public.purchase_requests;
  delete from public.transactions;
  delete from public.batches;
  delete from public.item_prices;
  delete from public.items;
  delete from public.locations;

  -- 1. Settings
  v_warn := greatest(1, least(coalesce(nullif(v_settings->>'expiryWarnDays', '')::int, 30), 365));
  v_caution := greatest(v_warn, least(coalesce(nullif(v_settings->>'expiryCautionDays', '')::int, 60), 730));

  insert into public.settings (
    id, company_name, expiry_warn_days, expiry_caution_days, active_department, updated_at
  )
  values (
    1,
    coalesce(nullif(btrim(v_settings->>'companyName'), ''), 'PT Rayard Deli Indonesia'),
    v_warn,
    v_caution,
    coalesce(nullif(btrim(v_settings->>'activeDepartment'), ''), 'Logistik & Gudang'),
    now()
  )
  on conflict (id) do update set
    company_name = excluded.company_name,
    expiry_warn_days = excluded.expiry_warn_days,
    expiry_caution_days = excluded.expiry_caution_days,
    active_department = excluded.active_department,
    updated_at = now();

  -- 2. Locations
  for v_loc in select value from jsonb_array_elements(v_locations)
  loop
    insert into public.locations (code, zone, rack, bin, description, is_active)
    values (
      upper(btrim(v_loc->>'code')),
      upper(btrim(coalesce(v_loc->>'zone', 'GEN'))),
      coalesce(v_loc->>'rack', ''),
      coalesce(v_loc->>'bin', ''),
      coalesce(v_loc->>'description', ''),
      coalesce((v_loc->>'isActive')::boolean, true)
    );
    v_loc_count := v_loc_count + 1;
  end loop;

  -- 3. Items & Item Prices
  for v_item in select value from jsonb_array_elements(v_items)
  loop
    v_photo_uuid := null;
    if coalesce(v_item->>'photoId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select m.id into v_photo_uuid
      from public.media m
      where m.id = (v_item->>'photoId')::uuid;
    end if;

    insert into public.items (
      id, sku, name, category, sub_category, unit, allow_decimal,
      current_stock, min_stock, reorder_point, max_stock,
      default_location_code, photo_id, track_batch, shelf_life_days,
      criticality, machine_ref, lead_time_days, supplier_name, is_active,
      created_at, updated_at
    )
    values (
      btrim(v_item->>'id'),
      upper(btrim(v_item->>'sku')),
      btrim(v_item->>'name'),
      v_item->>'category',
      coalesce(v_item->>'subCategory', ''),
      btrim(v_item->>'unit'),
      coalesce((v_item->>'allowDecimal')::boolean, false),
      coalesce((v_item->>'currentStock')::numeric(14,3), 0),
      coalesce((v_item->>'minStock')::numeric(14,3), 0),
      coalesce((v_item->>'reorderPoint')::numeric(14,3), 0),
      coalesce((v_item->>'maxStock')::numeric(14,3), 0),
      upper(btrim(coalesce(v_item->>'defaultLocationCode', ''))),
      v_photo_uuid,
      coalesce((v_item->>'trackBatch')::boolean, false),
      nullif(v_item->>'shelfLifeDays', '')::int,
      coalesce(nullif(v_item->>'criticality', ''), 'standard'),
      coalesce(v_item->>'machineRef', ''),
      coalesce(nullif(v_item->>'leadTimeDays', '')::int, 0),
      coalesce(v_item->>'supplierName', ''),
      coalesce((v_item->>'isActive')::boolean, true),
      coalesce(nullif(v_item->>'createdAt', '')::timestamptz, now()),
      coalesce(nullif(v_item->>'updatedAt', '')::timestamptz, now())
    );

    insert into public.item_prices (item_id, unit_cost)
    values (
      btrim(v_item->>'id'),
      greatest(0, coalesce((v_item->>'unitCost')::numeric(16,2), 0))
    );

    v_item_count := v_item_count + 1;
  end loop;

  -- 4. Batches
  for v_batch in select value from jsonb_array_elements(v_batches)
  loop
    insert into public.batches (
      id, item_id, lot_number, location_code, manufacture_date, expiry_date,
      quantity, status, supplier_ref, received_at, updated_at
    )
    values (
      btrim(v_batch->>'id'),
      btrim(v_batch->>'itemId'),
      upper(btrim(coalesce(v_batch->>'lotNumber', 'STD'))),
      upper(btrim(v_batch->>'locationCode')),
      nullif(v_batch->>'manufactureDate', '')::date,
      nullif(v_batch->>'expiryDate', '')::date,
      coalesce((v_batch->>'quantity')::numeric(14,3), 0),
      coalesce(nullif(v_batch->>'status', ''), 'active'),
      coalesce(v_batch->>'supplierRef', ''),
      coalesce(nullif(v_batch->>'receivedAt', '')::timestamptz, now()),
      coalesce(nullif(v_batch->>'updatedAt', '')::timestamptz, now())
    );
    v_batch_count := v_batch_count + 1;
  end loop;

  -- Sinkronkan current_stock agar selalu = jumlah batch active + quarantine
  update public.items i
  set current_stock = coalesce(s.total_qty, 0)
  from (
    select item_id, sum(quantity)::numeric(14,3) as total_qty
    from public.batches
    where status in ('active', 'quarantine')
    group by item_id
  ) s
  where i.id = s.item_id;

  update public.items i
  set current_stock = 0
  where not exists (
    select 1 from public.batches b
    where b.item_id = i.id and b.status in ('active', 'quarantine')
  );

  -- 5. Purchase Requests & PR Prices
  for v_pr in select value from jsonb_array_elements(v_prs)
  loop
    insert into public.purchase_requests (
      id, pr_number, item_id, sku, item_name, unit, criticality,
      current_stock_at_create, reorder_point, requested_qty, received_qty,
      supplier_name, status, notes, requested_by_name, created_at, updated_at
    )
    values (
      btrim(v_pr->>'id'),
      btrim(v_pr->>'prNumber'),
      btrim(v_pr->>'itemId'),
      upper(btrim(v_pr->>'sku')),
      btrim(v_pr->>'itemName'),
      btrim(v_pr->>'unit'),
      coalesce(nullif(v_pr->>'criticality', ''), 'standard'),
      coalesce((v_pr->>'currentStockAtCreate')::numeric(14,3), 0),
      coalesce((v_pr->>'reorderPoint')::numeric(14,3), 0),
      (v_pr->>'requestedQty')::numeric(14,3),
      coalesce((v_pr->>'receivedQty')::numeric(14,3), 0),
      coalesce(v_pr->>'supplierName', ''),
      coalesce(nullif(v_pr->>'status', ''), 'draft'),
      coalesce(v_pr->>'notes', ''),
      coalesce(nullif(v_pr->>'requestedByName', ''), me.display_name),
      coalesce(nullif(v_pr->>'createdAt', '')::timestamptz, now()),
      coalesce(nullif(v_pr->>'updatedAt', '')::timestamptz, now())
    );

    insert into public.pr_prices (pr_id, estimated_cost)
    values (
      btrim(v_pr->>'id'),
      greatest(0, coalesce((v_pr->>'estimatedCost')::numeric(16,2), 0))
    );

    v_pr_count := v_pr_count + 1;
  end loop;

  -- 6. Transactions (ledger)
  for v_tx in select value from jsonb_array_elements(v_transactions)
  loop
    insert into public.transactions (
      id, group_ref, type, item_id, sku, item_name, unit, pos_id, lot_number,
      expiry_date, qty, signed_delta, balance_before, balance_after,
      from_location, to_location, pr_id, reference_doc, counterparty, reason,
      notes, actor_name, actor_role, created_at
    )
    values (
      btrim(v_tx->>'id'),
      nullif(v_tx->>'groupRef', ''),
      v_tx->>'type',
      btrim(v_tx->>'itemId'),
      upper(btrim(v_tx->>'sku')),
      btrim(v_tx->>'itemName'),
      btrim(v_tx->>'unit'),
      btrim(coalesce(v_tx->>'posId', '')),
      upper(btrim(coalesce(v_tx->>'lotNumber', 'STD'))),
      nullif(v_tx->>'expiryDate', '')::date,
      coalesce((v_tx->>'qty')::numeric(14,3), 0),
      coalesce((v_tx->>'signedDelta')::numeric(14,3), 0),
      coalesce((v_tx->>'balanceBefore')::numeric(14,3), 0),
      coalesce((v_tx->>'balanceAfter')::numeric(14,3), 0),
      nullif(v_tx->>'fromLocation', ''),
      nullif(v_tx->>'toLocation', ''),
      nullif(v_tx->>'prId', ''),
      coalesce(v_tx->>'referenceDoc', ''),
      coalesce(v_tx->>'counterparty', ''),
      coalesce(v_tx->>'reason', ''),
      coalesce(v_tx->>'notes', ''),
      coalesce(nullif(v_tx->>'actorName', ''), me.display_name),
      coalesce(nullif(v_tx->>'actorRole', ''), me.role),
      coalesce(nullif(v_tx->>'createdAt', '')::timestamptz, now())
    );
    v_tx_count := v_tx_count + 1;
  end loop;

  -- 7. Stock Counts & Entries
  for v_session in select value from jsonb_array_elements(v_stock_counts)
  loop
    insert into public.stock_counts (
      id, code, title, scope_type, scope_value, status,
      created_by_name, posted_at, created_at, updated_at
    )
    values (
      btrim(v_session->>'id'),
      btrim(v_session->>'code'),
      btrim(v_session->>'title'),
      v_session->>'scopeType',
      coalesce(v_session->>'scopeValue', ''),
      coalesce(nullif(v_session->>'status', ''), 'draft'),
      coalesce(nullif(v_session->>'createdByName', ''), me.display_name),
      nullif(v_session->>'postedAt', '')::timestamptz,
      coalesce(nullif(v_session->>'createdAt', '')::timestamptz, now()),
      coalesce(nullif(v_session->>'updatedAt', '')::timestamptz, now())
    );
    v_sc_count := v_sc_count + 1;

    if jsonb_typeof(v_session->'entries') = 'array' then
      for v_entry in select value from jsonb_array_elements(v_session->'entries')
      loop
        insert into public.stock_count_entries (
          id, session_id, item_id, sku, item_name, unit, allow_decimal,
          pos_id, lot_number, location_code, expiry_date,
          snapshot_system_qty, system_qty_at_count, physical_qty,
          live_stock_at_post, variance_at_post, had_conflict, adjusted,
          adjustment_tx_id, reason
        )
        values (
          btrim(v_entry->>'id'),
          btrim(v_session->>'id'),
          btrim(v_entry->>'itemId'),
          upper(btrim(v_entry->>'sku')),
          btrim(v_entry->>'itemName'),
          btrim(v_entry->>'unit'),
          coalesce((v_entry->>'allowDecimal')::boolean, false),
          btrim(v_entry->>'posId'),
          upper(btrim(coalesce(v_entry->>'lotNumber', 'STD'))),
          upper(btrim(v_entry->>'locationCode')),
          nullif(v_entry->>'expiryDate', '')::date,
          coalesce((v_entry->>'snapshotSystemQty')::numeric(14,3), 0),
          nullif(v_entry->>'systemQtyAtCount', '')::numeric(14,3),
          nullif(v_entry->>'physicalQty', '')::numeric(14,3),
          nullif(v_entry->>'liveStockAtPost', '')::numeric(14,3),
          nullif(v_entry->>'varianceAtPost', '')::numeric(14,3),
          coalesce((v_entry->>'hadConflict')::boolean, false),
          coalesce((v_entry->>'adjusted')::boolean, false),
          nullif(v_entry->>'adjustmentTxId', ''),
          coalesce(v_entry->>'reason', '')
        );
        v_entry_count := v_entry_count + 1;
      end loop;
    end if;
  end loop;

  return jsonb_build_object(
    'locations', v_loc_count,
    'items', v_item_count,
    'batches', v_batch_count,
    'purchase_requests', v_pr_count,
    'transactions', v_tx_count,
    'stock_counts', v_sc_count,
    'stock_count_entries', v_entry_count
  );
end;
$$;

revoke execute on function public.rpc_import_backup(jsonb) from public, anon;
grant execute on function public.rpc_import_backup(jsonb) to authenticated;
