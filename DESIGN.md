---
name: StokCek Design System
version: 1.2.0
organization: PT Rayard Deli Indonesia
platform: Progressive Web App (PWA) — Desktop, Tablet & Mobile
spec: google-labs-code/design.md & VoltAgent/awesome-design-md
tokens:
  colors:
    light:
      bg-canvas: "#F8FAFC"
      bg-surface: "#FFFFFF"
      bg-subtle: "#F1F5F9"
      border-default: "#E2E8F0"
      border-strong: "#CBD5E1"
      text-primary: "#0F172A"
      text-secondary: "#475569"
      text-muted: "#64748B"
      primary: "#0F4C81"
      primary-hover: "#0B3B65"
      primary-soft: "#E0EEFA"
      success: "#15803D"
      success-soft: "#DCFCE7"
      warning: "#B45309"
      warning-soft: "#FEF3C7"
      danger: "#B91C1C"
      danger-soft: "#FEE2E2"
      info: "#0369A1"
      info-soft: "#E0F2FE"
    dark:
      bg-canvas: "#0B1120"
      bg-surface: "#111827"
      bg-subtle: "#1E293B"
      border-default: "#334155"
      border-strong: "#475569"
      text-primary: "#F8FAFC"
      text-secondary: "#CBD5E1"
      text-muted: "#94A3B8"
      primary: "#60A5FA"
      primary-hover: "#93C5FD"
      primary-soft: "rgba(96, 165, 250, 0.16)"
      success: "#4ADE80"
      success-soft: "rgba(74, 222, 128, 0.15)"
      warning: "#FBBF24"
      warning-soft: "rgba(251, 191, 36, 0.15)"
      danger: "#F87171"
      danger-soft: "rgba(248, 113, 113, 0.15)"
      info: "#38BDF8"
      info-soft: "rgba(56, 189, 248, 0.15)"
  typography:
    font-sans: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif"
    font-mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace"
    numeric-variant: "tabular-nums"
    mobile-input-min: "16px"
  spacing:
    base: "4px"
    scale: ["4px", "8px", "12px", "16px", "20px", "24px", "32px", "40px", "48px"]
  radius:
    sm: "6px"
    md: "8px"
    lg: "12px"
    full: "9999px"
  touch-target:
    desktop-min: "40px"
    mobile-min: "48px"
  breakpoints:
    mobile-max: "767px"
    tablet: "768px - 1023px"
    desktop-min: "1024px"
    container-max: "1440px"
  elevation:
    level-0: "none"
    level-1: "1px solid var(--color-border-default)"
    level-2: "0 4px 12px rgba(15, 23, 42, 0.08)"
    level-3: "0 12px 32px rgba(15, 23, 42, 0.14)"
---

# DESIGN.md — Panduan Desain Sistem StokCek

> **Referensi Standar:** Mengikuti pola dual-layer **`google-labs-code/design.md`** (Google Stitch — token YAML di atas + rasional desain di bawah) dan **`VoltAgent/awesome-design-md`**.
> **Produk:** StokCek — Sistem Inventaris Gudang Industri (Raw Material, Spare Part / MRO, & Tools / Indirect)
> **Organisasi:** PT Rayard Deli Indonesia
> **Versi:** 1.2.0 (Diperluas dari v1.1.0 ke seluruh item gudang, *Zero-Pill metadata*, Tailwind v4 dual-theme, & print isolation)

---

## 1. Visual Theme & Atmosphere

StokCek mengusung estetika **Industrial Utility Precision** — antarmuka kerja yang tenang, kontras tinggi, padat informasi namun tetap mudah dipindai (*scannable*) di lantai gudang maupun meja administrasi.

- **Karakter Visual:** Profesional, teknis, tegas, bebas dekorasi berlebih.
- **Icon-Driven Navigation:** Setiap modul utama (Ringkasan, Inventaris, Transaksi, Stock Opname, Reorder/PR, Kartu Stok, Label Barcode, Pengaturan) menggunakan satu keluarga ikon garis yang konsisten (**Lucide**, `stroke-width: 1.75px`).
- **Keterbacaan di Lapangan:** Rasio kontras minimal **WCAG 2.2 AA (4.5:1 teks normal, 3:1 teks besar/ikon aktif/border kontrol)** baik di **Light Mode** (pencahayaan gudang terang) maupun **Dark Mode** (area redup & hemat daya).
- **Hierarki Informasi Utama:** Kode SKU, nama barang, lokasi bin/rak, nomor lot/FEFO, dan status ketersediaan selalu menjadi prioritas visual pertama.

---

## 2. Color Palette & Roles

Menerapkan disiplin **60-30-10**: 60% kanvas netral (`bg-canvas`), 30% permukaan struktural & garis halus (`bg-surface`, `bg-subtle`, `border-default`), 10% aksen biru industri (`primary`) dan warna semantik data.

### Tailwind v4 Dual-Theme Rule (Wajib)
Untuk mencegah *split-brain contrast* saat pengguna mengganti tema manual, deklarasikan baris berikut tepat di bawah `@import "tailwindcss";`:

```css
@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *));
```

Toggle tema mengubah class `.dark` sekaligus atribut `data-theme="dark"` pada `<html>`. **Dilarang** memakai override `!important` untuk membalik warna mode gelap/terang.

### Peran Warna Semantik (Wajib Disertai Ikon + Label Teks)
| Status | Token | Peran |
| :--- | :--- | :--- |
| **Aman / IN / Tersinkron** | `success` + `success-soft` | Stok di atas ROP, transaksi masuk, status PR selesai |
| **Menipis / Hampir Expired / Pending** | `warning` + `warning-soft` | `0 < stok <= ROP`, batch mendekati kedaluwarsa (`<= warnDays`), PR menunggu |
| **Habis / Kritis / Kedaluwarsa** | `danger` + `danger-soft` | `stok === 0`, spare part `critical` menipis, batch kedaluwarsa, error validasi |
| **Info / Viewer / Transfer / Karantina** | `info` + `info-soft` | Mode *read-only* (`Viewer`), perpindahan bin (`TRANSFER`), batch karantina |

> **Prinsip Non-Warna:** Jangan pernah membedakan status stok atau batch dengan warna semata — selalu padukan dengan teks eksplisit dan ikon yang jelas (mis. ikon peringatan + `"Menipis"`).

---

## 3. Typography Rules

- **UI, Judul & Navigasi:** `Plus Jakarta Sans` (tajam, modern, sangat terbaca untuk bahasa Indonesia padat informasi pada 12px–16px).
- **Kode Teknis & Angka Stok:** `JetBrains Mono` dengan **`font-variant-numeric: tabular-nums;`** wajib untuk:
  - Kode SKU (`BRG-6205-SKF`)
  - Nomor Lot/Batch (`LOT-2612-A1`)
  - Kode Lokasi Bin (`A-01-B2`)
  - ID Transaksi / PR / Opname
  - Seluruh kolom angka stok (Awal, Masuk, Keluar, Saldo, Min, ROP, Max, Selisih) agar sejajar vertikal.
- **Input Mobile (`< 768px`):** Minimal **`16px (1rem)`** untuk mencegah *auto-zoom* iOS Safari.
- **Keseimbangan Judul:** Gunakan `text-wrap: balance` pada judul utama agar tidak muncul satu kata yatim (*orphan word*).
- **Kompensasi Dark Mode:** Teks tipis di atas latar gelap sedikit ditingkatkan kontras dan keterbacaannya (`font-medium` bila perlu).

### Skala Tipografi
| Peran | Ukuran | Berat | Line-Height | Tracking |
| :--- | :--- | :--- | :--- | :--- |
| Angka KPI Utama | `28px (1.75rem)` | 700 | `1.2` | `-0.02em` |
| Page Title (H1) | `22px (1.375rem)` | 700 | `1.3` | `-0.015em` |
| Section Title (H2) | `16px (1rem)` | 600 | `1.4` | `-0.01em` |
| Mobile Input / Scan | `16px (1rem)` | 400 | `1.5` | `0` |
| Body / Card Title | `14px (0.875rem)` | 400 / 600 | `1.45` | `0` |
| Table Cell | `13px (0.8125rem)` | 400 / 500 | `1.4` | `0` |
| Table Header / Micro Label | `11px (0.6875rem)` | 600 | `1.2` | `0.02em` |

---

## 4. Component Stylings

### 4.1 Buttons
- **Primary:** Latar `primary`, teks kontras tinggi (putih di Light Mode, `#0B1120` di Dark Mode), radius `8px`, tinggi `40px` (desktop) / **`48px`** (mobile).
- **Secondary / Outline:** Latar `bg-surface`, border `1px solid border-strong`, teks `text-primary`.
- **Ghost / Icon Button:** Transparan, hover `bg-subtle`, area klik minimal `40×40px` (desktop) / **`48×48px`** (mobile), wajib memiliki `aria-label` Bahasa Indonesia.
- **Destructive:** Latar `danger`, teks putih, wajib disertai modal konfirmasi sebelum aksi kritis.
- **Disabled / Read-Only (`Viewer`):** Opacity `0.5`, `cursor-not-allowed`, atau disembunyikan untuk menjaga kebersihan layar.

### 4.2 Cards & KPI Summary
- Latar `bg-surface`, border `1px solid border-default`, radius `12px`, padding `16px` (mobile) atau `20px` (desktop).
- **Single-Elevation Depth:** Hindari kartu bersarang di dalam kartu (*nested card sandwiches*). Pisahkan sub-bagian dengan *whitespace* atau garis pemisah tipis `1px`.
- **No Thick Left Accent Stripes:** Jangan menggunakan `border-l-4` atau garis vertikal tebal warna-warni pada kartu atau callout.

### 4.3 Metadata & Status Discipline (*Zero-Pill Rule*)
- **Metadata Statis (TANPA PILL):** Kategori barang, lokasi bin, nomor lot, tanggal, nama supplier, dan nama mesin dirender sebagai teks bersih dengan pemisah tipografis `·` atau `/` (bukan kotak pill berwarna).
- **Status Kritis & Semantik:** Ringkas, berbasis teks tegas + ikon kecil bila diperlukan untuk *scanning* cepat (Aman, Menipis, Habis, Kedaluwarsa, Karantina, Kritis).
- **Kontrol Filter Interaktif:** Gunakan *segmented buttons* / tab horizontal (`<button>`) satu baris (`whitespace-nowrap shrink-0`).

### 4.4 Inputs, Search & Quick Scan
- Tinggi `40px` (desktop) / **`48px`** (mobile), font minimal `16px` di mobile, border `1px solid border-strong`, radius `8px`.
- Focus ring wajib jelas (`:focus-visible`) dengan warna `primary` + ring lembut agar tidak tertutup elemen sticky.
- Input kuantitas pada **Stock Opname** menyediakan tombol `−` dan `+` (`48×48px` di mobile) untuk kenyamanan operator bersarung tangan.

### 4.5 Data Tables
- Header sticky berlatar `bg-subtle`, teks `11px` semibold.
- Tinggi baris `44px` (nyaman) atau `38px` (padat desktop).
- Kolom teks rata kiri; kolom numerik rata kanan dengan `tabular-nums`.
- Pada mobile (`< 768px`), tabel otomatis berubah menjadi **kartu ringkas** agar tidak memaksa scroll horizontal sempit.
- **No Row Dot Scatter:** Jangan menaruh titik warna kecil di setiap baris tabel; gunakan label teks yang jelas.

### 4.6 Navigation Shell
- **Desktop (`>= 1024px`):** Sidebar kiri `240px` (dapat diciutkan ke mode ikon `72px`) + Topbar `56px` (judul/breadcrumb halaman, pencarian cepat, **Role Switcher**, toggle tema Light/Dark, tombol Install PWA bila tersedia).
- **Mobile (`< 768px`):** Topbar ringkas + Bottom Navigation Bar `64px` (5 item: *Beranda*, *Inventaris*, *Transaksi*, *Opname*, *Lainnya*) dengan target sentuh **`48×48px`**. Total elemen sticky ≤ 15% tinggi viewport.

---

## 5. Layout Principles & Motion

- **Spacing Scale:** Kelipatan `4px` (`4, 8, 12, 16, 20, 24, 32, 40, 48px`). Outer padding container ≥ jarak antar anak (minimal `16px`).
- **Grid Desktop:** Kontainer maksimal `1440px`, grid KPI 4 kolom di desktop / 2 kolom di tablet / 1–2 ringkas di mobile.
- **Radius Scale:** `sm: 6px`, `md: 8px`, `lg: 12px`, `full: 9999px` (hanya avatar/tombol bulat).
- **Motion Budget:** Transisi hover/tab/toast ≤ `200ms`, hanya properti *compositor* (`transform`, `opacity`). Wajib menghormati `@media (prefers-reduced-motion: reduce)`.
- **Tanpa Titik Berkedip Dekoratif:** Jangan memasang `animate-pulse` pada dot status statis atau logo.

---

## 6. Print & PDF Export Styles (`@media print`)

Untuk **Kartu Stok PDF (A4 Portrait)**, **Ringkasan PR (A4 Portrait)**, dan **Label Rak Barcode Code-128B**:
- **Wajib Paksa Light Mode:** Latar `#FFFFFF`, teks `#000000`, garis `1px solid #000000` meskipun pengguna sedang membuka Dark Mode.
- **Reset Scroll Container (Anti Terpotong Halaman 1):** Pada `@media print`, ubah `html`, `body`, dan root layout menjadi `height: auto !important; overflow: visible !important; position: static !important;`.
- **Sembunyikan Chrome UI:** Sidebar, topbar, bottom navigation, filter, banner offline, dan seluruh tombol aksi wajib `display: none !important;`.
- **Dedicated Print Root:** Render dokumen cetak langsung di level atas agar *page break* alami browser berfungsi mulus lintas banyak halaman.
- **Header Resmi Kartu Stok:** Logo/Nama perusahaan (*PT Rayard Deli Indonesia*), judul **Kartu Stok Barang**, SKU, nama barang, kategori, satuan, rentang tanggal, waktu cetak, dan blok tanda tangan (Petugas Gudang & Supervisor).
- **Format Barcode Label Rak:** Grid cetak dengan `break-inside: avoid;`, mendukung *A4 24 stiker*, *A4 12 stiker*, dan *Label Rak 100×50mm*; barcode berupa **SVG Code-128B** tajam dengan *quiet zone* putih di kiri dan kanan agar terbaca scanner laser/kamera.

---

## 7. Accessibility (WCAG 2.2 AA) & States

- **Target Sentuh Minimum:** `48×48px` untuk tombol utama, kontrol kuantitas, dan navigasi mobile.
- **Skip Link:** Tautan tersembunyi `"Lewati ke konten utama"` tampil saat `:focus-visible`.
- **ARIA & Live Region:** Semua tombol ikon wajib memiliki `aria-label` Bahasa Indonesia; banner status jaringan dan feedback penting memakai `role="status"` / `aria-live="polite"`.
- **State Wajib di Setiap Modul Data:**
  - *Loading:* Skeleton placeholder sesuai geometri baris/kartu.
  - *Empty:* Ikon relevan + pesan singkat + tombol aksi primer (khusus `Editor`/`Admin`).
  - *Error:* Pesan validasi spesifik berbahasa Indonesia + opsi perbaiki/coba lagi.
  - *Offline:* Banner halus `role="status"` bila browser tidak terhubung jaringan.

---

## 8. Do's and Don'ts

### Do's
- Gunakan `tabular-nums` dan `JetBrains Mono` untuk SKU, Lot, Bin, ID, dan angka stok.
- Gunakan ukuran font minimal `16px` pada input mobile.
- Pastikan tombol utama & navigasi mobile minimal `48×48px`.
- Selalu padukan warna semantik dengan ikon + teks.
- Sediakan tombol cetak Kartu Stok PDF ≤ 1 klik dari detail barang.
- Tampilkan peran aktif (**Admin / Editor / Viewer**) secara jelas di header.

### Don'ts
- Jangan mencampur lebih dari 3 warna aksen dalam satu layar.
- Jangan membungkus metadata tabel (SKU, tanggal, kategori, lokasi) dengan *pill badge* penuh warna.
- Jangan menggunakan `border-l-4` atau kartu bersarang (*nested card sandwiches*).
- Jangan memakai `animate-pulse` dekoratif atau status telemetry palsu.
- Jangan membiarkan input angka desimal bebas pada satuan diskrit (`PCS`/`SET`).
- Jangan membiarkan Dark Mode bocor ke hasil cetak PDF atau stiker barcode.
