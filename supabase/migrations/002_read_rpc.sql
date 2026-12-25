-- StokCek — Fase 3: RPC Baca Data (Dashboard Summary & Kartu Stok)
-- Idempoten: aman dijalankan ulang di Supabase SQL Editor.
-- Semua fungsi menggunakan security definer + search_path kosong + validasi peran aktif (public.my_role()).

create or replace function public.rpc_dashboard_summary(
  p_warn_days int default 30,
  p_caution_days int default 60
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_today date;
  v_warn int;
  v_caution int;
  v_total_skus int;
  v_low_or_out int;
  v_critical_alert int;
  v_expiring_count int;
  v_open_prs int;
  v_total_stock_value numeric(18,2);
  v_chart_days jsonb;
  v_recent_txs jsonb;
  v_fefo_alerts jsonb;
  v_priority_stock jsonb;
begin
  v_role := public.my_role();
  if v_role is null then
    raise exception 'Akses ditolak: akun belum login atau tidak aktif.' using errcode = '42501';
  end if;

  v_warn := greatest(1, least(coalesce(p_warn_days, 30), 365));
  v_caution := greatest(v_warn, least(coalesce(p_caution_days, 60), 730));
  v_today := (now() at time zone 'Asia/Jakarta')::date;

  select
    count(*)::int,
    count(*) filter (where current_stock <= reorder_point)::int,
    count(*) filter (where criticality = 'critical' and current_stock <= reorder_point)::int
  into v_total_skus, v_low_or_out, v_critical_alert
  from public.items
  where is_active = true;

  select count(*)::int
  into v_expiring_count
  from public.batches b
  where b.status <> 'depleted'
    and b.quantity > 0
    and b.expiry_date is not null
    and b.expiry_date <= (v_today + v_caution);

  select count(*)::int
  into v_open_prs
  from public.purchase_requests pr
  where pr.status in ('draft', 'submitted', 'approved', 'partial');

  -- Nilai stok hanya dihitung & dikembalikan untuk peran admin
  if v_role = 'admin' then
    select coalesce(sum(i.current_stock * coalesce(ip.unit_cost, 0)), 0)::numeric(18,2)
    into v_total_stock_value
    from public.items i
    left join public.item_prices ip on ip.item_id = i.id
    where i.is_active = true;
  else
    v_total_stock_value := 0;
  end if;

  -- Pergerakan 7 hari terakhir (zona waktu Asia/Jakarta)
  with days as (
    select generate_series(v_today - 6, v_today, interval '1 day')::date as d
  ),
  agg as (
    select
      (t.created_at at time zone 'Asia/Jakarta')::date as d,
      count(*) filter (where t.type = 'IN')::int as in_count,
      count(*) filter (where t.type = 'OUT')::int as out_count
    from public.transactions t
    where t.created_at >= ((v_today - 6)::timestamp at time zone 'Asia/Jakarta')
      and t.created_at < ((v_today + 1)::timestamp at time zone 'Asia/Jakarta')
      and t.type in ('IN', 'OUT')
    group by 1
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'key', to_char(days.d, 'YYYY-MM-DD'),
        'in_count', coalesce(agg.in_count, 0),
        'out_count', coalesce(agg.out_count, 0)
      )
      order by days.d asc
    ),
    '[]'::jsonb
  )
  into v_chart_days
  from days
  left join agg on agg.d = days.d;

  -- 6 transaksi terbaru
  select coalesce(
    jsonb_agg(row_json order by created_at desc, id desc),
    '[]'::jsonb
  )
  into v_recent_txs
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
    limit 6
  ) r;

  -- Top 6 antrean FEFO / karantina
  select coalesce(
    jsonb_agg(alert_json),
    '[]'::jsonb
  )
  into v_fefo_alerts
  from (
    select
      jsonb_build_object(
        'batch', jsonb_build_object(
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
        ),
        'item_id', i.id,
        'item_name', i.name,
        'item_unit', i.unit,
        'days_left', case when b.expiry_date is not null then (b.expiry_date - v_today) else null end
      ) as alert_json
    from public.batches b
    join public.items i on i.id = b.item_id
    where b.status <> 'depleted'
      and b.quantity > 0
      and (
        b.status = 'quarantine'
        or (b.expiry_date is not null and b.expiry_date <= (v_today + v_caution))
      )
    order by coalesce((b.expiry_date - v_today), 999) asc, b.received_at asc, b.id asc
    limit 6
  ) a;

  -- Top 5 prioritas reorder (stok <= reorder_point)
  select coalesce(
    jsonb_agg(prio_json),
    '[]'::jsonb
  )
  into v_priority_stock
  from (
    select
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
      ) as prio_json
    from public.items i
    where i.is_active = true
      and i.current_stock <= i.reorder_point
    order by
      (case when i.current_stock <= 0 then 0 else 10 end)
      + (case i.criticality when 'critical' then 0 when 'essential' then 2 else 4 end) asc,
      i.current_stock asc,
      i.sku asc
    limit 5
  ) p;

  return jsonb_build_object(
    'total_skus', v_total_skus,
    'low_or_out', v_low_or_out,
    'critical_alert', v_critical_alert,
    'expiring_count', v_expiring_count,
    'open_prs', v_open_prs,
    'total_stock_value', v_total_stock_value,
    'chart_days', v_chart_days,
    'recent_transactions', v_recent_txs,
    'fefo_alerts', v_fefo_alerts,
    'priority_stock', v_priority_stock
  );
end;
$$;

revoke execute on function public.rpc_dashboard_summary(int, int) from public, anon;
grant execute on function public.rpc_dashboard_summary(int, int) to authenticated;

create or replace function public.rpc_stock_card(
  p_item_id text,
  p_start_date date,
  p_end_date date
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_start_ts timestamptz;
  v_end_excl_ts timestamptz;
  v_prev_ts timestamptz;
  v_opening numeric(14,3);
  v_total_in numeric(14,3);
  v_total_out numeric(14,3);
  v_total_adjust_net numeric(14,3);
  v_closing numeric(14,3);
  v_rows jsonb;
begin
  v_role := public.my_role();
  if v_role is null then
    raise exception 'Akses ditolak: akun belum login atau tidak aktif.' using errcode = '42501';
  end if;

  if p_item_id is null or btrim(p_item_id) = '' then
    raise exception 'ID barang wajib diisi.' using errcode = '22023';
  end if;

  if p_start_date is null or p_end_date is null then
    raise exception 'Rentang tanggal kartu stok wajib diisi.' using errcode = '22023';
  end if;

  if p_start_date > p_end_date then
    raise exception 'Rentang tanggal tidak valid: tanggal mulai lebih besar dari tanggal akhir.' using errcode = '22023';
  end if;

  v_start_ts := (p_start_date::timestamp at time zone 'Asia/Jakarta');
  v_end_excl_ts := ((p_end_date + 1)::timestamp at time zone 'Asia/Jakarta');

  -- Cari saldo akhir tepat sebelum periode (Asia/Jakarta).
  -- Bila beberapa baris punya timestamp sama persis, pilih simpul ujung rantai (balance_after tidak menjadi balance_before baris lain).
  select max(t.created_at)
  into v_prev_ts
  from public.transactions t
  where t.item_id = p_item_id
    and t.created_at < v_start_ts;

  if v_prev_ts is null then
    v_opening := 0;
  else
    with last_grp as (
      select id, balance_before, balance_after, signed_delta
      from public.transactions
      where item_id = p_item_id
        and created_at = v_prev_ts
    )
    select g.balance_after
    into v_opening
    from last_grp g
    where not exists (
      select 1
      from last_grp other
      where other.id <> g.id
        and other.balance_before = g.balance_after
        and other.signed_delta <> 0
    )
    order by abs(g.signed_delta) desc, g.id desc
    limit 1;

    if v_opening is null then
      select t.balance_after
      into v_opening
      from public.transactions t
      where t.item_id = p_item_id
        and t.created_at = v_prev_ts
      order by t.id desc
      limit 1;
    end if;
  end if;

  v_opening := coalesce(v_opening, 0);

  select
    coalesce(sum(t.qty) filter (where t.type = 'IN'), 0)::numeric(14,3),
    coalesce(sum(t.qty) filter (where t.type = 'OUT'), 0)::numeric(14,3),
    coalesce(sum(t.signed_delta) filter (where t.type = 'ADJUST'), 0)::numeric(14,3),
    coalesce(
      jsonb_agg(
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
        )
        order by t.created_at asc, t.id asc
      ),
      '[]'::jsonb
    )
  into v_total_in, v_total_out, v_total_adjust_net, v_rows
  from public.transactions t
  where t.item_id = p_item_id
    and t.created_at >= v_start_ts
    and t.created_at < v_end_excl_ts;

  -- Saldo akhir fallback jika ada baris dalam periode
  select t.balance_after
  into v_closing
  from public.transactions t
  where t.item_id = p_item_id
    and t.created_at >= v_start_ts
    and t.created_at < v_end_excl_ts
  order by t.created_at desc, t.id desc
  limit 1;

  return jsonb_build_object(
    'opening_balance', v_opening,
    'total_in', coalesce(v_total_in, 0),
    'total_out', coalesce(v_total_out, 0),
    'total_adjust_net', coalesce(v_total_adjust_net, 0),
    'closing_balance', coalesce(v_closing, v_opening),
    'rows', v_rows
  );
end;
$$;

revoke execute on function public.rpc_stock_card(text, date, date) from public, anon;
grant execute on function public.rpc_stock_card(text, date, date) to authenticated;
