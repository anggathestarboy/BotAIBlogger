# Telegram Blogger AI Bot

Bot Telegram berbasis Node.js untuk **membuat artikel dengan Gemini AI** lalu **langsung menerbitkan ke Blogger** melalui webhook Vercel.

Cukup kirim prompt ke Telegram, bot akan menghasilkan artikel (judul, deskripsi SEO, konten HTML, label), mempublikasikannya ke Blogger, lalu mengirim balik URL artikel.

## Fitur Utama

- Menerima prompt artikel dari Telegram (pesan biasa atau `/generate`).
- Generate artikel otomatis dengan Google Gemini API (output JSON terstruktur).
- Sanitasi HTML sebelum dipublikasikan (blokir script/iframe/form/event handler).
- Publikasi otomatis ke Blogger API v3 (langsung terbit, bukan draft).
- Autentikasi Google OAuth 2.0 dengan Refresh Token (akses token diperbarui otomatis).
- Keamanan: akses dibatasi ke Telegram User ID tertentu + verifikasi secret webhook Telegram.
- Penanganan duplikat update Telegram (best-effort) untuk mengurangi risiko publish ganda.
- Siap deploy ke Vercel Functions (webhook, bukan long polling).

## Teknologi

- Node.js (ES Modules)
- Telegraf.js (Telegram Bot)
- Google Gemini API (`@google/generative-ai`)
- Blogger API v3 (REST)
- Google OAuth 2.0 (refresh token)
- Vercel Functions (serverless webhook)

## Struktur Project

```text
.
├── api/
│   └── webhook.js              # Endpoint webhook Vercel (POST dari Telegram)
├── src/
│   ├── config/
│   │   └── env.js              # Baca & validasi environment variable
│   ├── services/
│   │   ├── auth.js             # Refresh access token Google OAuth
│   │   ├── blogger.js          # Publish artikel & cek info blog
│   │   └── gemini.js           # Generate artikel via Gemini
│   ├── telegram/
│   │   └── bot.js              # Handler command & pesan Telegram
│   └── utils/
│       ├── dedupe.js           # Deduplikasi update Telegram (best-effort)
│       ├── html.js             # Sanitasi HTML artikel
│       └── logger.js           # Logger sederhana
├── scripts/
│   ├── get-refresh-token.js    # Helper ambil GOOGLE_REFRESH_TOKEN (lokal)
│   ├── local-dev.js            # Server lokal untuk testing webhook
│   └── set-webhook.js          # Set webhook Telegram ke URL Vercel
├── .env.example
├── .gitignore
├── package.json
├── vercel.json
└── README.md
```

## Prasyarat

- Node.js 18+ (disarankan Node.js 20)
- Akun Telegram
- Akun Google (pemilik blog Blogger)
- Google Gemini API Key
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

### C. Gemini API Key

1. Buka Google AI Studio: https://aistudio.google.com/apikey
2. Login dengan akun Google.
3. Buat API key baru.
4. Simpan ke `GEMINI_API_KEY`.

Untuk model, default project ini memakai:

```text
GEMINI_MODEL=gemini-2.0-flash
```

Anda bisa menggantinya dengan model Gemini lain yang tersedia di akun Anda.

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

GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.0-flash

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
- `GEMINI_API_KEY`: API key Gemini.
- `GEMINI_MODEL`: model Gemini (default `gemini-2.0-flash`).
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
3. Gemini menghasilkan artikel terstruktur (JSON)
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

### Gemini gagal generate / respons tidak valid
- Cek `GEMINI_API_KEY` valid.
- Cek `GEMINI_MODEL` tersedia untuk akun Anda.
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
- Proses Gemini + Blogger bisa memakan waktu >10 detik.
- `vercel.json` sudah set `maxDuration: 60`, tetapi berlaku sesuai paket/limit akun Vercel.
- Jika memakai Hobby dan sering timeout, pertimbangkan upgrade paket atau sederhanakan prompt/model.

## 10. Catatan Pengembangan

- Project ini sengaja dibuat tanpa database agar sederhana.
- Deduplikasi update bersifat best-effort (in-memory). Untuk skala produksi tinggi, gunakan storage persisten (KV/Redis/DB).
- Sanitasi HTML bersifat defensif (whitelist tag/atribut dasar).

## Lisensi

Gunakan bebas untuk kebutuhan pribadi/internal Anda.
