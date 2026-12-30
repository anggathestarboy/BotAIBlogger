import 'dotenv/config';
import http from 'node:http';
import { URL } from 'node:url';
import readline from 'node:readline';

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const PORT = Number(process.env.OAUTH_PORT || 3005);
const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || `http://localhost:${PORT}/oauth2callback`;
const SCOPE = 'https://www.googleapis.com/auth/blogger';

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Isi GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET di .env terlebih dahulu.');
  process.exit(1);
}

const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
authUrl.searchParams.set('client_id', CLIENT_ID);
authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
authUrl.searchParams.set('response_type', 'code');
authUrl.searchParams.set('scope', SCOPE);
authUrl.searchParams.set('access_type', 'offline');
authUrl.searchParams.set('prompt', 'consent');
authUrl.searchParams.set('include_granted_scopes', 'true');

console.log('=== Cara mendapatkan GOOGLE_REFRESH_TOKEN ===\n');
console.log('1. Pastikan Redirect URI ini sudah didaftarkan di Google Cloud OAuth Client:');
console.log(`   ${REDIRECT_URI}\n`);
console.log('2. Buka URL berikut di browser, lalu login dengan akun pemilik Blogger:');
console.log(`\n${authUrl.toString()}\n`);
console.log('3. Setelah izin diberikan, Anda akan diarahkan kembali ke localhost.');
console.log('   Script ini akan menangkap kode authorization secara otomatis.\n');

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (ans) => { rl.close(); resolve(ans.trim()); }));
}

async function exchangeCode(code) {
  const body = new URLSearchParams({
    code,
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    redirect_uri: REDIRECT_URI,
    grant_type: 'authorization_code',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Gagal menukar code menjadi token:');
    console.error(JSON.stringify(data, null, 2));
    process.exit(1);
  }

  console.log('\n=== HASIL TOKEN ===');
  if (data.refresh_token) {
    console.log('\nGOOGLE_REFRESH_TOKEN (simpan ini di .env / Vercel):');
    console.log(data.refresh_token);
  } else {
    console.log('\nTidak ada refresh_token di respons.');
    console.log('Ini biasanya terjadi jika Anda sudah pernah memberi izin sebelumnya.');
    console.log('Solusi: cabut akses aplikasi di https://myaccount.google.com/permissions lalu jalankan script ini lagi,');
    console.log('atau pastikan parameter prompt=consent tetap ada (script ini sudah mengaturnya).');
  }

  if (data.access_token) {
    console.log('\nAccess token berhasil diperoleh (hanya untuk verifikasi).');
  }
  console.log('\nRespons lengkap (untuk debug, jangan dibagikan):');
  const safe = { ...data };
  if (safe.access_token) safe.access_token = '[DITERIMA]';
  if (safe.refresh_token) safe.refresh_token = '[DITERIMA]';
  console.log(JSON.stringify(safe, null, 2));
}

const server = http.createServer(async (req, res) => {
  if (!req.url?.startsWith('/oauth2callback')) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  const reqUrl = new URL(req.url, `http://localhost:${PORT}`);
  const code = reqUrl.searchParams.get('code');
  const error = reqUrl.searchParams.get('error');

  if (error) {
    res.statusCode = 400;
    res.end(`Authorization gagal: ${error}`);
    console.error('Authorization error:', error);
    server.close();
    return;
  }

  if (!code) {
    res.statusCode = 400;
    res.end('Kode authorization tidak ditemukan.');
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<h2>Berhasil!</h2><p>Kode authorization diterima. Anda bisa kembali ke terminal.</p>');

  try {
    await exchangeCode(code);
  } finally {
    server.close();
  }
});

server.listen(PORT, async () => {
  console.log(`Menunggu callback di ${REDIRECT_URI} ...\n`);
  console.log('Jika callback tidak masuk otomatis, Anda bisa paste code manual.');
  const manual = await ask('Paste authorization code (atau tekan Enter untuk menunggu callback): ');
  if (manual) {
    try {
      await exchangeCode(manual);
    } finally {
      server.close();
    }
  }
});
