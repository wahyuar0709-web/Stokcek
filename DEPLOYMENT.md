# Panduan Deploy StokCek di VPS Pribadi (Rp 0)

Panduan ini menyiapkan **StokCek** (Express + SQLite bawaan Node 22 + folder foto lokal `uploads/`) agar berjalan permanen di VPS pribadi dengan biaya Rp 0.

## 1. Prasyarat
- **Node.js v22 LTS** (wajib untuk modul bawaan `node:sqlite`, tanpa perlu kompilasi native C++)
- **Git** & (opsional) **PM2** untuk menjaga proses tetap hidup
- **HTTPS** (wajib agar **kamera HP untuk scan barcode** dan **PWA offline** dapat bekerja di browser)

Cek versi Node:
```bash
node -v
# Pastikan v22.x atau lebih baru
```

## 2. Instalasi & Build
```bash
git clone <url-repo-anda> stokcek
cd stokcek
npm ci
cp .env.example .env
```

Edit file `.env` sesuai kebutuhan (jangan pernah commit `.env` ke Git):
```env
PORT=3000
NODE_ENV=production
DB_PATH=./data/stokcek.db
UPLOAD_DIR=./uploads
# Opsional: kosongkan jika ingin membuat akun Admin pertama langsung dari layar browser
ADMIN_INITIAL_USERNAME=
ADMIN_INITIAL_PASSWORD=
```

Build frontend & server:
```bash
npm run build
```

## 3. Jalankan Permanen dengan PM2
```bash
npm install -g pm2
pm2 start "npm run start" --name stokcek
pm2 save
pm2 startup
```

## 4. Alternatif: Docker Compose (dengan volume persisten)
```yaml
services:
  stokcek:
    image: node:22-slim
    working_dir: /app
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000"
    env_file: .env
    volumes:
      - .:/app
      - ./data:/app/data
      - ./uploads:/app/uploads
    command: ["node", "dist-server/server.mjs"]
```

## 5. Aktifkan HTTPS (Wajib untuk Kamera Scan & PWA)
Pilih salah satu:
- **Cloudflare Tunnel (Gratis, tanpa buka port firewall):** arahkan tunnel ke `http://127.0.0.1:3000`.
- **Caddy (SSL Let's Encrypt otomatis):**
  ```caddy
  stokcek.domainanda.com {
    reverse_proxy 127.0.0.1:3000
  }
  ```

## 6. Setup Akun Pertama & Privasi Harga
1. Buka aplikasi melalui HTTPS.
2. Pada layar **Setup Akun Admin Pertama**, buat username & password Admin (min. 8 karakter). Setelah dibuat, halaman setup **terkunci permanen**.
3. Masuk ke **Pengaturan → Kelola Akun Pengguna** untuk membuat akun **Editor** (operator gudang) dan **Viewer** (hanya lihat & cetak).
4. Data harga satuan (`unitCost`) dan estimasi nilai (`estimatedCost`) otomatis **dihapus di sisi server** untuk Editor & Viewer.

## 7. Backup Harian Otomatis (SQLite + Foto)
Jalankan backup aman menggunakan `VACUUM INTO` agar tidak merusak database saat aplikasi sedang aktif (contoh cron jam 02:00 setiap hari):
```bash
mkdir -p ~/stokcek-backups
crontab -e
```
Tambahkan baris berikut:
```cron
0 2 * * * node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('/path/ke/stokcek/data/stokcek.db'); db.exec(\"VACUUM INTO '/root/stokcek-backups/stokcek-\" + new Date().toISOString().slice(0,10) + \".db'\");" && tar -czf /root/stokcek-backups/uploads-$(date +\%F).tar.gz -C /path/ke/stokcek uploads && find /root/stokcek-backups -type f -mtime +14 -delete
```
Disarankan menyalin folder `~/stokcek-backups` secara berkala ke penyimpanan eksternal (mis. Google Drive pribadi).

## 8. Auto-Deploy Otomatis dari GitHub Actions
Workflow tersedia di `.github/workflows/ci-deploy.yml` dan berjalan otomatis saat ada `push`/`pull_request` ke branch `main` (atau manual lewat tombol **Run workflow** di tab **Actions**):
- Job **CI (`Lint, Build & Smoke Check`)** menjalankan `npm ci`, `npm run lint`, `npm run build`, dan uji startup produksi (`/api/health` & `allowDemoReset: false`) di **Node.js 22**.
- Job **Deploy (`Deploy to VPS (SSH)`)** berjalan setelah CI lulus (khusus `push` atau `workflow_dispatch` di `main`). Jika GitHub Secrets belum lengkap, deploy akan dilewati sementara dengan catatan *notice* sehingga status CI tetap terlihat jelas.

### GitHub Secrets yang Perlu Diisi
Buka repo GitHub → **Settings → Secrets and variables → Actions → New repository secret**:

| Nama Secret | Wajib | Keterangan |
| :--- | :---: | :--- |
| `VPS_HOST` | Ya | Alamat IP atau domain VPS |
| `VPS_USER` | Ya | Username SSH VPS (mis. `ubuntu` atau `deploy`) |
| `VPS_SSH_KEY` | Ya | Private key SSH (OpenSSH) yang public key-nya sudah ada di `~/.ssh/authorized_keys` VPS |
| `VPS_APP_DIR` | Ya | Path folder repo StokCek di VPS (mis. `/var/www/stokcek`) |
| `VPS_PORT` | Opsional | Port SSH jika bukan `22` |
| `VPS_KNOWN_HOSTS` | Opsional | Output `ssh-keyscan -p <port> <VPS_HOST>` untuk verifikasi host key ketat |
| `APP_PORT` | Opsional | Port health check aplikasi di VPS jika bukan `3000` |

> Pastikan folder `.env`, `data/`, dan `uploads/` tetap diabaikan oleh `.gitignore` sehingga `git pull --ff-only origin main` tidak pernah menimpa konfigurasi atau data produksi.

