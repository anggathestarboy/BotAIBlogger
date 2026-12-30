import 'dotenv/config';

const token = process.env.TELEGRAM_BOT_TOKEN;
const webhookUrl = process.env.WEBHOOK_URL;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

if (!token) {
  console.error('TELEGRAM_BOT_TOKEN belum diisi di .env');
  process.exit(1);
}
if (!webhookUrl) {
  console.error('WEBHOOK_URL belum diisi di .env (contoh: https://your-app.vercel.app)');
  process.exit(1);
}
if (!secret) {
  console.error('TELEGRAM_WEBHOOK_SECRET belum diisi di .env');
  process.exit(1);
}

const base = webhookUrl.replace(/\/$/, '');
const url = `${base}/api/webhook`;

const endpoint = `https://api.telegram.org/bot${token}/setWebhook`;
const body = {
  url,
  secret_token: secret,
  allowed_updates: ['message'],
  drop_pending_updates: false,
};

const res = await fetch(endpoint, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const data = await res.json().catch(() => ({}));
console.log('Status HTTP:', res.status);
console.log(JSON.stringify(data, null, 2));

if (!res.ok || !data.ok) {
  process.exit(1);
}

console.log(`\nWebhook berhasil diset ke: ${url}`);
