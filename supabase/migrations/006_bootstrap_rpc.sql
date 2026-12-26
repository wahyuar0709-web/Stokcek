-- StokCek — Fase 6: RPC Bootstrap Tunggal (F-02: Kurangi 15 request awal -> ~3 request)
-- Idempoten: aman dijalankan ulang di Supabase SQL Editor.
-- Menggabungkan pembacaan awal gudang dalam 1 panggilan RPC read-only security definer
-- dengan validasi peran aktif (public.my_role()) dan proteksi harga khusus Admin.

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
        'created_at', i.created_at,
        'updated_at', i.updated_at
      )
      order by i.sku asc
    ),
    '[]'::jsonb
  )
  into v_items
  from public.items i;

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

  -- Tabel harga hanya dibaca & dikembalikan untuk peran admin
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
