import { Telegraf } from 'telegraf';
import { message } from 'telegraf/filters';
import { getEnv, getAllowedUserId } from '../config/env.js';
import { generateArticle } from '../services/groq.js';
import { publishArticleToBlogger, getBlogInfo } from '../services/blogger.js';
import { runAutonomousBlog, getAutoblogStatus, setAutoblogEnabled, getAutoblogHistory } from '../services/autoblog.js';
import { logger } from '../utils/logger.js';

const inFlightMessages = new Set(); // best-effort dedupe by chatId:messageId

function getMessageKey(ctx) {
  const chatId = ctx.chat?.id;
  const msgId = ctx.message?.message_id;
  if (!chatId || !msgId) return null;
  return `${chatId}:${msgId}`;
}

function isAllowed(ctx, env) {
  const allowed = getAllowedUserId(env);
  const fromId = ctx.from?.id;
  return Number(fromId) === Number(allowed);
}

function escapeTg(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatError(err) {
  const code = err?.code;
  const map = {
    ENV_MISSING: 'Konfigurasi server belum lengkap. Periksa environment variable di Vercel.',
    ENV_INVALID: 'Konfigurasi TELEGRAM_ALLOWED_USER_ID tidak valid.',
    GROQ_REQUEST_ERROR: 'Gagal menghubungi layanan Groq.',
    GROQ_PARSE_ERROR: 'Respons Groq tidak bisa diproses.',
    GEMINI_REQUEST_ERROR: 'Gagal menghubungi layanan AI.',
    GEMINI_PARSE_ERROR: 'Respons AI tidak bisa diproses.',
    GOOGLE_OAUTH_ERROR: 'Autentikasi Google gagal. Periksa konfigurasi OAuth/Refresh Token.',
    BLOGGER_API_ERROR: 'Gagal berkomunikasi dengan Blogger API.',
  };

  const raw = String(err?.message || 'Terjadi kesalahan yang tidak diketahui.');
  // Redact obvious secret-like patterns
  const safe = raw
    .replace(/gsk_[A-Za-z0-9]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/ya29\.[0-9A-Za-z\-_]+/g, '[REDACTED_TOKEN]')
    .replace(/1\/\/[0-9A-Za-z\-_]+/g, '[REDACTED_TOKEN]')
    .replace(/"refresh_token"\s*:\s*"[^"]+"/gi, '"refresh_token":"[REDACTED]"')
    .replace(/"access_token"\s*:\s*"[^"]+"/gi, '"access_token":"[REDACTED]"')
    .slice(0, 500);

  if (code && map[code]) {
    // Include safe detail for debugging without leaking secrets
    return `${map[code]} Detail: ${safe}`;
  }

  return safe.slice(0, 300);
}

async function sendStatus(ctx, text) {
  return ctx.reply(text, { disable_web_page_preview: true });
}

async function handleGenerate(ctx, promptText, env) {
  const key = getMessageKey(ctx);
  if (key) {
    if (inFlightMessages.has(key)) {
      logger.warn('Duplicate message ignored', { key });
      return;
    }
    inFlightMessages.add(key);
  }

  const prompt = String(promptText || '').trim();
  if (!prompt) {
    await ctx.reply(
      'Kirim prompt setelah perintah.\n\nContoh:\n/generate Buat artikel tentang perkembangan teknologi AI di Indonesia.',
      { disable_web_page_preview: true }
    );
    if (key) inFlightMessages.delete(key);
    return;
  }

  let statusMsg;
  try {
    statusMsg = await sendStatus(ctx, '1/5 Prompt diterima. Menyiapkan proses...');
  } catch (e) {
    logger.error('Failed to send initial status', { error: e.message });
  }

  const updateStatus = async (text) => {
    try {
      if (statusMsg?.chat?.id && statusMsg?.message_id) {
        await ctx.telegram.editMessageText(statusMsg.chat.id, statusMsg.message_id, undefined, text, {
          disable_web_page_preview: true,
        });
      } else {
        statusMsg = await sendStatus(ctx, text);
      }
    } catch (e) {
      // If edit fails (e.g. same content / too old), send a new message
      try {
        statusMsg = await sendStatus(ctx, text);
      } catch {
        // ignore secondary failure
      }
    }
  };

  try {
    await updateStatus('2/5 Prompt diterima. Sedang membuat artikel dengan Groq AI...');
    const article = await generateArticle(prompt, env);

    const wordCount = article.wordCount ? ` (${article.wordCount} kata)` : '';
    await updateStatus(`3/5 Artikel berhasil dibuat${wordCount}: "${article.title}". Sedang menerbitkan ke Blogger...`);

    const published = await publishArticleToBlogger(article, env);

    await updateStatus('4/5 Artikel berhasil dikirim ke Blogger. Menyiapkan konfirmasi...');

    const urlLine = published.url
      ? `\nURL: ${published.url}`
      : '\nURL: (tidak tersedia dari respons Blogger)';

    const labelLine = article.labels?.length
      ? `\nLabel: ${article.labels.join(', ')}`
      : '';

    const descPreview = article.description
      ? `\nDeskripsi: ${article.description}`
      : '';

    const finalText =
      `[BERHASIL] Artikel berhasil diterbitkan.\n\n` +
      `Judul: ${article.title}` +
      `${descPreview}` +
      `${labelLine}` +
      `\nStatus: Terbit` +
      `${urlLine}`;

    await updateStatus(finalText);
    logger.info('Article published via Telegram', {
      chatId: ctx.chat?.id,
      userId: ctx.from?.id,
      title: article.title,
      url: published.url || null,
    });
  } catch (err) {
    logger.error('Generate/publish failed', {
      code: err?.code,
      message: err?.message,
      status: err?.status,
    });
    const safeMessage = formatError(err);
    const failText =
      `[GAGAL] Proses gagal.\n\n` +
      `Alasan: ${safeMessage}\n\n` +
      `Silakan coba lagi. Jika masalah berlanjut, periksa konfigurasi bot di Vercel.`;
    try {
      await updateStatus(failText);
    } catch {
      await ctx.reply(failText, { disable_web_page_preview: true });
    }
  } finally {
    if (key) inFlightMessages.delete(key);
  }
}

export function createBot(env = getEnv()) {
  const bot = new Telegraf(env.telegramBotToken, {
    handlerTimeout: 120_000,
  });

  // Global error handler
  bot.catch((err, ctx) => {
    logger.error('Telegraf error', {
      error: err?.message,
      updateType: ctx?.updateType,
      userId: ctx?.from?.id,
    });
  });

  // /id is always available (helps setup)
  bot.command('id', async (ctx) => {
    const id = ctx.from?.id;
    const chatId = ctx.chat?.id;
    const name = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || '-';
    await ctx.reply(
      `Informasi akun Anda:\n- Nama: ${name}\n- User ID: ${id}\n- Chat ID: ${chatId}\n\nGunakan User ID ini untuk mengisi TELEGRAM_ALLOWED_USER_ID.`,
      { disable_web_page_preview: true }
    );
  });

  // Access control middleware for the rest
  bot.use(async (ctx, next) => {
    // Allow only private chats
    if (ctx.chat && ctx.chat.type !== 'private') {
      return;
    }

    let allowed = false;
    try {
      allowed = isAllowed(ctx, env);
    } catch (err) {
      logger.error('Access control config error', { message: err?.message });
      if (ctx.message) {
        await ctx.reply('Konfigurasi bot belum benar (TELEGRAM_ALLOWED_USER_ID). Hubungi pemilik bot.', {
          disable_web_page_preview: true,
        });
      }
      return;
    }

    if (!allowed) {
      logger.warn('Unauthorized access attempt', {
        userId: ctx.from?.id,
        username: ctx.from?.username,
        chatId: ctx.chat?.id,
      });
      // Respond politely but clearly
      if (ctx.message) {
        await ctx.reply('Maaf, bot ini bersifat pribadi dan tidak dapat digunakan oleh akun ini.', {
          disable_web_page_preview: true,
        });
      }
      return;
    }
    return next();
  });

  bot.start(async (ctx) => {
    const name = ctx.from?.first_name || 'teman';
    await ctx.reply(
      `Halo, ${name}!\n\n` +
        `Saya bot untuk membuat dan menerbitkan artikel Blogger secara otomatis dengan bantuan Groq AI.\n\n` +
        `Cara pakai cepat:\n` +
        `- Kirim prompt langsung, contoh: "Buatkan artikel tentang manfaat tidur cukup"\n` +
        `- Atau gunakan /generate <prompt>\n\n` +
        `Perintah tersedia:\n` +
        `/generate <prompt> - Buat dan terbitkan artikel\n` +
        `/blog - Cek koneksi Blogger\n` +
        `/autoblog - Status artikel otomatis\n` +
        `/id - Lihat User ID Telegram Anda\n` +
        `/help - Panduan lengkap`,
      { disable_web_page_preview: true }
    );
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(
      `Panduan Bot Blogger AI\n\n` +
        `1) Buat artikel dari prompt:\n` +
        `/generate Buat artikel tentang tren AI untuk UMKM di Indonesia\n\n` +
        `2) Atau kirim prompt langsung tanpa perintah.\n\n` +
        `3) Cek koneksi blog:\n` +
        `/blog\n\n` +
        `4) Lihat ID Telegram Anda:\n` +
        `/id\n\n` +
        `Fitur Autonomous Blogger:\n` +
        `/autoblog - Status & jadwal acak hari ini\n` +
        `/autoblog_now - Jalankan artikel otomatis sekarang\n` +
        `/autoblog_history - Riwayat artikel otomatis\n` +
        `/autoblog_stop - Nonaktifkan publikasi otomatis\n` +
        `/autoblog_start - Aktifkan kembali publikasi otomatis\n\n` +
        `Catatan:\n` +
        `- Bot hanya merespons User ID yang diizinkan.\n` +
        `- Artikel akan langsung diterbitkan ke Blogger (bukan draft).\n` +
        `- Proses biasanya memakan waktu beberapa puluh detik.`,
      { disable_web_page_preview: true }
    );
  });

  bot.command('blog', async (ctx) => {
    try {
      await ctx.reply('Memeriksa koneksi ke Blogger...', { disable_web_page_preview: true });
      const info = await getBlogInfo(env);
      const lines = [
        '[OK] Koneksi Blogger berhasil.',
        '',
        `Nama blog: ${info.name}`,
        `ID blog: ${info.id}`,
        info.url ? `URL: ${info.url}` : null,
        typeof info.postsTotal === 'number' ? `Total post: ${info.postsTotal}` : null,
      ].filter(Boolean);
      await ctx.reply(lines.join('\n'), { disable_web_page_preview: true });
    } catch (err) {
      logger.error('Blog check failed', { message: err?.message, code: err?.code });
      await ctx.reply(`[GAGAL] Gagal memeriksa Blogger.\nAlasan: ${formatError(err)}`, {
        disable_web_page_preview: true,
      });
    }
  });

  bot.command('generate', async (ctx) => {
    const text = ctx.message?.text || '';
    const prompt = text.replace(/^\/generate(@\S+)?\s*/i, '').trim();
    await handleGenerate(ctx, prompt, env);
  });

  bot.command('autoblog', async (ctx) => {
    try {
      const s = await getAutoblogStatus(env);
      await ctx.reply(
        `Status Autonomous Blogger\n\n` +
        `Status: ${s.enabled ? 'AKTIF' : 'NONAKTIF'}\n` +
        `Jadwal acak hari ini: ${s.todaySlot}\n` +
        `Jendela: 12.00-15.00 WIB (maks. 1 artikel/hari)\n` +
        `Terbit otomatis terakhir: ${s.lastSuccessDate || 'belum pernah'}\n` +
        `Jumlah riwayat: ${s.historyCount}\n` +
        `Konfigurasi: ${s.ready ? 'siap' : 'tidak lengkap'}\n` +
        (s.lastRun ? `Run terakhir: ${s.lastRun.status} (${s.lastRun.stage})` : ''),
        { disable_web_page_preview: true }
      );
    } catch (err) {
      logger.error('Autoblog status failed', { message: err?.message });
      await ctx.reply(`[GAGAL] Gagal membaca status autoblog.\nAlasan: ${formatError(err)}`, {
        disable_web_page_preview: true,
      });
    }
  });

  bot.command('autoblog_now', async (ctx) => {
    const statusMsg = await ctx.reply('Menjalankan proses artikel otomatis sekarang...', {
      disable_web_page_preview: true,
    });
    try {
      const result = await runAutonomousBlog({ force: true, env });
      const text = result.ok
        ? result.skipped
          ? `[SKIP] ${result.reason}`
          : `[BERHASIL] Artikel otomatis terbit.\nJudul: ${result.title}\nSumber: ${result.sources}\nURL: ${result.url || '-'}`
        : `[GAGAL] Tahap ${result.stage}: ${result.error}`;
      await ctx.telegram.editMessageText(statusMsg.chat.id, statusMsg.message_id, undefined, text, {
        disable_web_page_preview: true,
      }).catch(() => ctx.reply(text, { disable_web_page_preview: true }));
    } catch (err) {
      logger.error('Autoblog now failed', { message: err?.message });
      await ctx.reply(`[GAGAL] ${formatError(err)}`, { disable_web_page_preview: true });
    }
  });

  bot.command('autoblog_history', async (ctx) => {
    try {
      const items = await getAutoblogHistory(8, env);
      if (!items.length) {
        await ctx.reply('Belum ada riwayat artikel otomatis.', { disable_web_page_preview: true });
        return;
      }
      const lines = items.map((it, i) =>
        `${i + 1}. [${it.date}] ${it.title}\n   ${it.url || ''}`
      );
      await ctx.reply(`Riwayat Artikel Otomatis\n\n${lines.join('\n\n')}`, {
        disable_web_page_preview: true,
      });
    } catch (err) {
      logger.error('Autoblog history failed', { message: err?.message });
      await ctx.reply(`[GAGAL] Gagal membaca riwayat.\nAlasan: ${formatError(err)}`, {
        disable_web_page_preview: true,
      });
    }
  });

  bot.command('autoblog_stop', async (ctx) => {
    try {
      await setAutoblogEnabled(false, env);
      await ctx.reply('Publikasi otomatis dinonaktifkan.', { disable_web_page_preview: true });
    } catch (err) {
      logger.error('Autoblog stop failed', { message: err?.message });
      await ctx.reply(`[GAGAL] ${formatError(err)}`, { disable_web_page_preview: true });
    }
  });

  bot.command('autoblog_start', async (ctx) => {
    try {
      await setAutoblogEnabled(true, env);
      await ctx.reply('Publikasi otomatis diaktifkan kembali.', { disable_web_page_preview: true });
    } catch (err) {
      logger.error('Autoblog start failed', { message: err?.message });
      await ctx.reply(`[GAGAL] ${formatError(err)}`, { disable_web_page_preview: true });
    }
  });

  // Plain text message as prompt
  bot.on(message('text'), async (ctx) => {
    const text = ctx.message?.text || '';
    // Ignore commands handled elsewhere (safety)
    if (text.startsWith('/')) return;
    await handleGenerate(ctx, text.trim(), env);
  });

  // Fallback for non-text messages
  bot.on('message', async (ctx) => {
    if (!ctx.message || 'text' in ctx.message) return;
    await ctx.reply('Kirim prompt artikel dalam bentuk teks ya. Contoh: "Buatkan artikel tentang produktivitas kerja remote."', {
      disable_web_page_preview: true,
    });
  });

  return bot;
}
