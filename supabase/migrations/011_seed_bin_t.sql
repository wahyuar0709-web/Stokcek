-- StokCek — Tambah Master Bin T (1T sampai 9T) untuk melengkapi grid 5 kolom × 4 tingkat (A–T)
-- Idempoten: ON CONFLICT (code) DO NOTHING agar seluruh data lokasi yang sudah ada tetap aman.

begin;

insert into public.locations (code, zone, rack, bin, description, is_active) values
  ('1T', 'Rak 1', '1', 'T', 'Rak 1 Bin T', true),
  ('2T', 'Rak 2', '2', 'T', 'Rak 2 Bin T', true),
  ('3T', 'Rak 3', '3', 'T', 'Rak 3 Bin T', true),
  ('4T', 'Rak 4', '4', 'T', 'Rak 4 Bin T', true),
  ('5T', 'Rak 5', '5', 'T', 'Rak 5 Bin T', true),
  ('6T', 'Rak 6', '6', 'T', 'Rak 6 Bin T', true),
  ('7T', 'Rak 7', '7', 'T', 'Rak 7 Bin T', true),
  ('8T', 'Rak 8', '8', 'T', 'Rak 8 Bin T', true),
  ('9T', 'Rak 9', '9', 'T', 'Rak 9 Bin T', true)
on conflict (code) do nothing;

commit;
