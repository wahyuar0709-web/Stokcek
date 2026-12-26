-- StokCek — Fase 7: Tambah kolom specification & notes pada public.items
-- Idempoten: aman dijalankan ulang di Supabase SQL Editor.
-- Jalankan migrasi ini SEBELUM 008_legacy_migration.sql.

alter table public.items
  add column if not exists specification text not null default '';

alter table public.items
  add column if not exists notes text not null default '';

comment on column public.items.specification is 'Spesifikasi teknis / ukuran barang (terpisah dari nama barang)';
comment on column public.items.notes is 'Catatan audit, kode lama/BC, no daftar BC, invoice, vendor, dan referensi STO';
