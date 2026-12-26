-- StokCek — Migration 005: Guardrail Duplicate PR di Server (Temuan Audit F-08)
-- Idempoten: aman dijalankan ulang di Supabase SQL Editor setelah 001–004.
-- Menambahkan:
--   1. Row lock FOR UPDATE pada public.items untuk mencegah race condition pembuatan PR paralel.
--   2. Pemblokiran pembuatan PR ganda jika item masih memiliki PR aktif
--      (draft, submitted, approved, partial), kecuali p_notes diawali
--      "[PR Tambahan dikonfirmasi] " diikuti alasan minimal 5 karakter.
-- Signature fungsi dipertahankan identik agar kompatibel penuh dengan frontend.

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
  v_active_prs text;
  v_notes text := btrim(coalesce(p_notes, ''));
  v_confirm_prefix constant text := '[PR Tambahan dikonfirmasi]';
  v_override_reason text;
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

  -- Kunci baris barang terlebih dahulu untuk mencegah race condition PR ganda paralel
  select * into it from public.items where id = p_item_id for update;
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

  -- Cek PR aktif untuk item yang sama
  select string_agg(pr.pr_number, ', ' order by pr.created_at desc)
  into v_active_prs
  from public.purchase_requests pr
  where pr.item_id = it.id
    and pr.status in ('draft', 'submitted', 'approved', 'partial');

  if v_active_prs is not null then
    if left(v_notes, length(v_confirm_prefix)) <> v_confirm_prefix then
      raise exception 'Item "%" sudah memiliki PR aktif (%). Konfirmasi PR tambahan dan sertakan alasan kebutuhan minimal 5 karakter.',
        it.sku, v_active_prs
        using errcode = '22023';
    end if;
    v_override_reason := btrim(substr(v_notes, length(v_confirm_prefix) + 1));
    if length(v_override_reason) < 5 then
      raise exception 'Alasan pembuatan PR tambahan untuk "%" wajib minimal 5 karakter (PR aktif: %).',
        it.sku, v_active_prs
        using errcode = '22023';
    end if;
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
    'draft', v_notes, me.display_name
  )
  returning id into v_pr_id;

  insert into public.pr_prices (pr_id, estimated_cost)
  values (v_pr_id, round(round(p_requested_qty, 3) * coalesce(v_unit_cost, 0), 2));

  return jsonb_build_object('pr_id', v_pr_id, 'pr_number', v_pr_number);
end;
$$;

revoke execute on function public.rpc_pr_create(text, numeric, text, text) from public, anon;
grant execute on function public.rpc_pr_create(text, numeric, text, text) to authenticated;
