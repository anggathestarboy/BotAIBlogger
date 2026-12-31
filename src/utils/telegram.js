import { getEnv, getAllowedUserId } from '../config/env.js';

export async function notifyAllowedUser(text, env = getEnv()) {
  const allowedId = getAllowedUserId(env);
  const res = await fetch(`https://api.telegram.org/bot${env.telegramBotToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: allowedId,
      text: String(text).slice(0, 4000),
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(`Gagal mengirim notifikasi Telegram (HTTP ${res.status}).`);
  }
  return data.result;
}
