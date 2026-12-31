# Telegram Blogger AI Bot

Bot Telegram berbasis Node.js untuk **membuat artikel dengan Groq AI** lalu **langsung menerbitkan ke Blogger** melalui webhook Vercel.

Cukup kirim prompt ke Telegram, bot akan menghasilkan artikel (judul, deskripsi SEO, konten HTML, label), mempublikasikannya ke Blogger, lalu mengirim balik URL artikel.

## Fitur Utama

- Menerima prompt artikel dari Telegram (pesan biasa atau `/generate`).
- Generate artikel otomatis dengan Groq API (output JSON terstruktur).
- Sanitasi HTML sebelum dipublikasikan (blokir script/iframe/form/event handler).
- Publikasi otomatis ke Blogger API v3 (langsung terbit, bukan draft).
- Autentikasi Google OAuth 2.0 dengan Refresh Token (akses token diperbarui otomatis).
- Keamanan: akses dibatasi ke Telegram User ID tertentu + verifikasi secret webhook Telegram.
- Penanganan duplikat update Telegram (best-effort) untuk mengurangi risiko publish ganda.
- Siap deploy ke Vercel Functions (webhook, bukan long polling).

## Teknologi

- Node.js (ES Modules)
- Telegraf.js (Telegram Bot)
- Groq API (REST Chat Completions, OpenAI-compatible)
- Blogger API v3 (REST)
- Google OAuth 2.0 (refresh token)
- Vercel Functions (serverless webhook)

## Struktur Project

```text
.
â”œâ”€â”€ api/
â”‚   â””â”€â”€ webhook.js              # Endpoint webhook Vercel (POST dari Telegram)
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ config/
â”‚   â”‚   â””â”€â”€ env.js              # Baca & validasi environment variable
â”‚   â”œâ”€â”€ services/
â”‚   â”‚   â”œâ”€â”€ auth.js             # Refresh access token Google OAuth
â”‚   â”‚   â”œâ”€â”€ blogger.js          # Publish artikel & cek info blog
â”‚   â”‚   â”œâ”€â”€ groq.js            # Generate artikel via Groq
â”‚   â”œâ”€â”€ telegram/
â”‚   â”‚   â””â”€â”€ bot.js              # Handler command & pesan Telegram
â”‚   â””â”€â”€ utils/
â”‚       â”œâ”€â”€ dedupe.js           # Deduplikasi update Telegram (best-effort)
â”‚       â”œâ”€â”€ html.js             # Sanitasi HTML artikel
â”‚       â””â”€â”€ logger.js           # Logger sederhana
â”œâ”€â”€ scripts/
â”‚   â”œâ”€â”€ get-refresh-token.js    # Helper ambil GOOGLE_REFRESH_TOKEN (lokal)
â”‚   â”œâ”€â”€ local-dev.js            # Server lokal untuk testing webhook
â”‚   â””â”€â”€ set-webhook.js          # Set webhook Telegram ke URL Vercel
â”œâ”€â”€ .env.example
â”œâ”€â”€ .gitignore
â”œâ”€â”€ package.json
â”œâ”€â”€ vercel.json
â””â”€â”€ README.md
```

## Prasyarat

- Node.js 18+ (disarankan Node.js 20)
- Akun Telegram
- Akun Google (pemilik blog Blogger)
- Groq API Key
- Project di Google Cloud (untuk OAuth + Blogger API)
- Akun Vercel (untuk deployment)

## 1. Instalasi

```bash
npm install
```

Salin file environment:

```bash
cp .env.example .env
```

Di Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Lalu isi semua nilai di `.env`.

## 2. Cara Mendapatkan Kredensial

### A. Telegram Bot Token

1. Buka Telegram dan chat ke **@BotFather**.
2. Kirim `/newbot`.
3. Ikuti instruksi (nama bot dan username bot).
4. BotFather akan memberikan **Bot Token**.
5. Simpan ke `TELEGRAM_BOT_TOKEN`.

Untuk mendapatkan User ID Telegram Anda:
- Jalankan bot sementara, lalu kirim `/id` ke bot, atau
- Chat ke bot seperti **@userinfobot** (opsional).

Simpan User ID Anda ke `TELEGRAM_ALLOWED_USER_ID`.

### B. Telegram Webhook Secret

`TELEGRAM_WEBHOOK_SECRET` adalah string rahasia bebas (buat sendiri), contoh:

```text
my-super-secret-webhook-token-123
```

String ini akan dikirim saat `setWebhook` dan diverifikasi oleh server pada header `x-telegram-bot-api-secret-token`.

### C. Groq API Key

1. Buka Groq Console: https://console.groq.com/keys
2. Login dengan akun Google.
3. Buat API key baru di Groq.
4. Simpan ke `GROQ_API_KEY`.

Untuk model, default project ini memakai:

```text
GROQ_MODEL=openai/gpt-oss-120b
```

Anda bisa menggantinya dengan model Groq lain yang tersedia di akun Anda.

### D. Mengaktifkan Blogger API di Google Cloud

1. Buka Google Cloud Console: https://console.cloud.google.com/
2. Buat project baru (atau pilih project yang sudah ada).
3. Masuk ke **APIs & Services** > **Library**.
4. Cari **Blogger API v3** lalu klik **Enable**.

### E. Membuat OAuth Client dan Mendapatkan Refresh Token

Bot ini mempublikasikan artikel ke Blogger atas nama akun Google Anda, jadi butuh OAuth 2.0 (Refresh Token).

#### 1) Konfigurasi OAuth Consent Screen
1. Di Google Cloud Console, buka **APIs & Services** > **OAuth consent screen**.
2. Pilih tipe **External** (umumnya) atau **Internal** (untuk Workspace).
3. Isi data dasar aplikasi (nama app, email).
4. Tambahkan scope:
   - `https://www.googleapis.com/auth/blogger`
5. Simpan.
6. Jika mode Testing, tambahkan email akun Google Anda ke **Test users**.

#### 2) Buat OAuth Client ID
1. Buka **APIs & Services** > **Credentials**.
2. Klik **Create Credentials** > **OAuth client ID**.
3. Pilih **Web application**.
4. Tambahkan Authorized redirect URI:
   - `http://localhost:3005/oauth2callback`
5. Simpan, lalu copy:
   - `Client ID` -> `GOOGLE_CLIENT_ID`
   - `Client Secret` -> `GOOGLE_CLIENT_SECRET`

#### 3) Ambil Refresh Token (pakai script lokal)
1. Pastikan `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` sudah diisi di `.env`.
2. Jalankan:

```bash
npm run get-refresh-token
```

3. Buka URL yang ditampilkan di terminal, login dengan akun pemilik blog Blogger, lalu izinkan akses.
4. Setelah callback diterima, script akan menampilkan `GOOGLE_REFRESH_TOKEN`.
5. Salin token tersebut ke `.env` / Vercel env.

> Catatan: Jika refresh token tidak muncul, cabut akses aplikasi di https://myaccount.google.com/permissions lalu jalankan script lagi.

### F. Mendapatkan Blogger Blog ID

Beberapa cara:

1. Buka Blogger dashboard, pilih blog Anda, lalu lihat URL. Biasanya ada angka ID blog.
2. Atau gunakan Blogger API `blogs.listByUser("self")` (lebih teknis).
3. Setelah bot terhubung, Anda bisa uji dengan `/blog` (bot akan memakai `BLOGGER_BLOG_ID` yang Anda isi).

Simpan ke `BLOGGER_BLOG_ID`.

## 3. Konfigurasi Environment Variables

Isi file `.env` (untuk lokal) atau Environment Variables di Vercel:

```env
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=
TELEGRAM_ALLOWED_USER_ID=

GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-120b

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REFRESH_TOKEN=

BLOGGER_BLOG_ID=

WEBHOOK_URL=
```

### Penjelasan Variabel

- `TELEGRAM_BOT_TOKEN`: token dari BotFather.
- `TELEGRAM_WEBHOOK_SECRET`: secret untuk verifikasi request webhook Telegram.
- `TELEGRAM_ALLOWED_USER_ID`: User ID Telegram yang boleh memakai bot.
- `GROQ_API_KEY`: API key Groq.
- `GROQ_MODEL`: model Groq (default `openai/gpt-oss-120b`).
- `GOOGLE_CLIENT_ID`: OAuth Client ID Google.
- `GOOGLE_CLIENT_SECRET`: OAuth Client Secret Google.
- `GOOGLE_REFRESH_TOKEN`: refresh token akun Google pemilik Blogger.
- `BLOGGER_BLOG_ID`: ID blog tujuan publikasi.
- `WEBHOOK_URL`: URL deployment Vercel (contoh `https://nama-project.vercel.app`).

## 4. Menjalankan Secara Lokal (Webhook Mode)

Karena project ini dirancang untuk webhook, cara lokal yang paling aman adalah menjalankan server lokal lalu expose dengan tunnel.

### Jalankan server lokal

```bash
npm run dev
```

Server akan berjalan di `http://localhost:3000` dengan endpoint:

- `POST /api/webhook`
- `GET /api/webhook` (health check)

### Expose ke internet (contoh dengan cloudflared / ngrok)

Contoh konsep:
- Jalankan tunnel ke `http://localhost:3000`
- Dapatkan URL publik HTTPS (mis. `https://xxxx.trycloudflare.com`)
- Set `WEBHOOK_URL` sementara ke URL tersebut
- Jalankan:

```bash
npm run set-webhook
```

> Untuk testing lokal, pastikan `.env` lokal sudah lengkap.

## 5. Deployment ke Vercel

### Opsi A: Deploy via GitHub (disarankan)

1. Push project ini ke repository GitHub.
2. Buka https://vercel.com/new
3. Import repository GitHub.
4. Pada bagian **Environment Variables**, masukkan semua variabel dari `.env.example`.
5. Deploy.

### Opsi B: Deploy via Vercel CLI

```bash
npm i -g vercel
vercel
```

Lalu set environment variables di dashboard Vercel.

### Catatan Penting Vercel

- Project ini menggunakan endpoint serverless `api/webhook.js`.
- `vercel.json` sudah mengatur `maxDuration` 60 detik untuk fungsi webhook.
- Pada paket Vercel Hobby, batas durasi fungsi bisa lebih rendah. Jika proses generate + publish melebihi batas, pertimbangkan paket Pro atau optimasi prompt/model.
- Aplikasi tidak menggunakan long polling.

## 6. Mengatur Telegram Webhook

Setelah deploy ke Vercel dan `WEBHOOK_URL` terisi:

1. Pastikan `WEBHOOK_URL` berisi domain Vercel, contoh:
   - `https://nama-project.vercel.app`
2. Jalankan perintah:

```bash
npm run set-webhook
```

Script akan memanggil Telegram `setWebhook` ke:

```text
https://nama-project.vercel.app/api/webhook
```

dan mengirim `secret_token` agar request diverifikasi.

### Cek webhook (opsional)

Anda bisa cek manual dengan:

```bash
curl "https://api.telegram.org/bot<YOUR_TOKEN>/getWebhookInfo"
```

(Ganti `<YOUR_TOKEN>` dengan token bot Anda. Jangan bagikan token ke siapa pun.)

## 7. Cara Menggunakan Bot

### Perintah yang tersedia

- `/start` - Mulai bot dan lihat ringkasan fungsi
- `/help` - Panduan penggunaan
- `/id` - Tampilkan Telegram User ID dan Chat ID
- `/generate <prompt>` - Buat artikel lalu publish ke Blogger
- `/blog` - Cek koneksi ke Blogger

### Contoh penggunaan

Kirim prompt langsung:

```text
Buatkan artikel tentang apakah programmer masih relevan di zaman AI
```

Atau pakai command:

```text
/generate Buat artikel tentang perkembangan teknologi AI untuk UMKM di Indonesia
```

### Alur proses bot

1. Bot menerima prompt
2. Bot mengirim status "sedang membuat artikel"
3. Groq menghasilkan artikel terstruktur (JSON)
4. Sistem memvalidasi dan menyanitasi HTML
5. Artikel dipublish ke Blogger
6. Bot mengirim judul + status + URL artikel

## 8. Keamanan yang Diterapkan

- Akses bot dibatasi ke `TELEGRAM_ALLOWED_USER_ID`.
- Webhook Telegram diverifikasi dengan `TELEGRAM_WEBHOOK_SECRET`.
- Semua kredensial dibaca dari environment variables (tidak di-hardcode).
- HTML artikel disanitasi (menolak tag berbahaya seperti script/iframe/form dan atribut event handler).
- Error ke user dibuat aman (tidak membocorkan token/credential).
- Deduplikasi update Telegram (best-effort, in-memory) untuk mengurangi publish ganda saat retry.

## 9. Troubleshooting (Error Umum)

### Bot tidak merespons
- Pastikan webhook sudah diset (`npm run set-webhook`).
- Cek `WEBHOOK_URL` sudah benar dan memakai HTTPS.
- Cek environment variables di Vercel sudah lengkap.
- Cek log function di Vercel dashboard.

### "Invalid webhook secret"
- `TELEGRAM_WEBHOOK_SECRET` di Vercel tidak sama dengan yang dipakai saat `setWebhook`.
- Jalankan ulang `npm run set-webhook` setelah env benar.

### "Konfigurasi server belum lengkap"
- Ada env yang kosong. Cek semua variabel wajib dari `.env.example`.

### Groq gagal generate / respons tidak valid
- Cek `GROQ_API_KEY` valid.
- Cek `GROQ_MODEL` tersedia untuk akun Anda.
- Coba prompt yang lebih jelas/spesifik.
- Coba ulang (kadang respons model gagal sesaat).

### OAuth Google gagal / token refresh gagal
- Cek `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`.
- Pastikan Blogger API sudah di-enable di project Google Cloud yang sama.
- Pastikan refresh token dibuat dengan scope `https://www.googleapis.com/auth/blogger`.
- Jika refresh token dicabut/invalid, generate ulang dengan `npm run get-refresh-token`.

### Blogger API gagal publish
- Cek `BLOGGER_BLOG_ID` benar.
- Pastikan akun Google pemilik refresh token memang punya akses ke blog tersebut.
- Pastikan Blogger API v3 aktif.
- Cek apakah blog masih aktif.

### Artikel terpublish dua kali
- Ini bisa terjadi jika request webhook timeout lalu Telegram retry (terutama pada batas durasi serverless).
- Project ini sudah memakai deduplikasi update in-memory (best-effort).
- Untuk hasil paling stabil, gunakan durasi fungsi yang cukup (Vercel Pro) dan hindari prompt yang terlalu berat.

### Timeout di Vercel
- Proses Groq + Blogger bisa memakan waktu >10 detik.
- `vercel.json` sudah set `maxDuration: 60`, tetapi berlaku sesuai paket/limit akun Vercel.
- Jika memakai Hobby dan sering timeout, pertimbangkan upgrade paket atau sederhanakan prompt/model.

## 10. Catatan Pengembangan

- Project ini sengaja dibuat tanpa database agar sederhana.
- Deduplikasi update bersifat best-effort (in-memory). Untuk skala produksi tinggi, gunakan storage persisten (KV/Redis/DB).
- Sanitasi HTML bersifat defensif (whitelist tag/atribut dasar).

## Lisensi

Gunakan bebas untuk kebutuhan pribadi/internal Anda.

## 11. Autonomous AI Blogger (Artikel Otomatis Harian)

Fitur ini membuat bot **bekerja mandiri** tanpa perintah Telegram: setiap hari antara **12.00–15.00 WIB**, sistem memilih topik dari banyak sumber publik, riset + fact-check, menulis artikel, menerbitkannya ke Blogger, lalu mengirim notifikasi ke `TELEGRAM_ALLOWED_USER_ID`.

### Penjadwal (GitHub Actions, tanpa Vercel Cron)
Vercel Cron tidak dipakai agar kompatibel dengan semua paket Vercel. Penjadwal memakai `.github/workflows/autoblog.yml` yang sudah disertakan:

- Berjalan setiap hari pukul **05:00 UTC = 12:00 WIB**.
- Menunggu acak **0–120 menit** (`sleep $((RANDOM % 7200))`) sehingga eksekusi nyata jatuh antara **12.00–14.30 WIB**.
- Memanggil `https://anggarabloggerbot.vercel.app/api/cron` dengan header `Authorization: Bearer <CRON_SECRET>`.
- Bisa juga dipicu manual lewat tab **Actions → Autonomous AI Blogger → Run workflow**.

### Cara mengaktifkan
1. Pastikan repo sudah terhubung ke GitHub (project sudah di-deploy ke Vercel dari GitHub).
2. Di **GitHub Repository → Settings → Secrets and variables → Actions**, tambahkan:
   - **Secret**: `CRON_SECRET` = nilai yang **sama** dengan `CRON_SECRET` di Vercel.
   - *(Opsional)* **Variable**: `AUTOBLOG_CRON_URL` = `https://anggarabloggerbot.vercel.app/api/cron` (default sudah diisi ke domain tersebut, ubah kalau domain berbeda).
3. Pastikan `CRON_SECRET` juga terisi di **Vercel → Settings → Environment Variables**, lalu redeploy.
4. Cek otomatisasi berjalan di tab **Actions** mulai besok pukul 12.00 WIB, atau tes manual dengan **Run workflow**.

> Catatan: GitHub Actions scheduled workflow bisa terlambat beberapa menit saat jam sibuk. Karena itu jeda acak dibatasi maks. 120 menit agar eksekusi tetap di bawah 15.00 WIB.

### Alur kerja
1. Scheduler memanggil `GET /api/cron` → verifikasi `CRON_SECRET`.
2. Cek harian: jika sudah ada artikel terbit hari ini → berhenti (**maks. 1 artikel/hari**).
3. Riset multi-sumber: Google News RSS (proxy tren/publik), Hacker News, Reddit, RSS media (The Verge, Ars Technica, Detik, Kompas).
4. AI memilih hingga 3 kandidat topik lintas kategori, menghindari judul yang sudah pernah dibahas.
5. Tiap kandidat: kumpulkan sumber tambahan (Google News RSS, Wikipedia, Hacker News Algolia) → fact-check minimal **3 URL terverifikasi** → tulis artikel editorial.
6. Validasi: HTML disanitasi, H2/H3 ada, panjang minimal, ≥3 URL sumber harus berasal dari daftar hasil riset (URL karangan ditolak), judul tidak mirip riwayat.
7. Cek ulang tepat sebelum publish untuk mencegah posting ganda, lalu publish langsung via Blogger API v3.
8. Riwayat + status aktif/nonaktif disimpan di **draft internal Blogger** (label `autoblog-internal-state`) — tanpa database tambahan. Jangan hapus/publikasikan draft ini.
9. Notifikasi Telegram dikirim hanya ke `TELEGRAM_ALLOWED_USER_ID`.

### Command Telegram tambahan
- `/autoblog` — status, perkiraan slot hari ini, dan run terakhir
- `/autoblog_now` — jalankan proses sekarang (tetap mematuhi batas 1 artikel/hari)
- `/autoblog_history` — 8 artikel otomatis terakhir
- `/autoblog_stop` — nonaktifkan publikasi otomatis
- `/autoblog_start` — aktifkan kembali

### Tes manual dari lokal
```powershell
Invoke-RestMethod -Headers @{ Authorization = "Bearer <CRON_SECRET>" } "https://anggarabloggerbot.vercel.app/api/cron"
```

### Pengujian kode
```bash
node scripts/test-autoblog.js
node scripts/test-autoblog-flow.js   # simulasi alur penuh dengan fetch mock, tanpa API nyata
```
