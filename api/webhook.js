import { createBot } from '../src/telegram/bot.js';
import { getEnv, validateEnv } from '../src/config/env.js';
import { isDuplicateUpdate } from '../src/utils/dedupe.js';
import { logger } from '../src/utils/logger.js';

export const config = {
  maxDuration: 60,
};

let botInstance = null;
let botTokenUsed = null;

function getBot() {
  const env = getEnv();
  const token = env.telegramBotToken;
  if (!botInstance || botTokenUsed !== token) {
    botInstance = createBot(env);
    botTokenUsed = token;
    // Initialize bot info lazily (telegraf does this on launch; for webhook we can set manually)
    botInstance.botInfo = botInstance.botInfo || undefined;
  }
  return { bot: botInstance, env };
}

function readHeader(req, name) {
  const v = req.headers?.[name.toLowerCase()];
  if (Array.isArray(v)) return v[0];
  return v;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body);
    } catch {
      return null;
    }
  }
  // Fallback: read raw stream
  if (req.body === undefined || req.body === null || (typeof req.body === 'object' && Object.keys(req.body).length === 0)) {
    try {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return req.body && Object.keys(req.body).length === 0 ? {} : null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return null;
}

function unauthorized(res, message = 'Unauthorized') {
  return res.status(401).json({ ok: false, error: message });
}

export default async function handler(req, res) {
  const env = getEnv();
  const { ok, missing } = validateEnv(env);

  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      service: 'telegram-blogger-ai-bot',
      mode: 'webhook',
      envReady: ok,
      missing: ok ? [] : missing,
      time: new Date().toISOString(),
    });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  if (!ok) {
    logger.error('Webhook called but env is incomplete', { missing });
    // Return 200 to avoid Telegram endless retries, but log the issue
    return res.status(200).json({ ok: false, error: 'Server configuration incomplete', missing });
  }

  // Verify Telegram secret token
  const secretHeader = readHeader(req, 'x-telegram-bot-api-secret-token');
  if (!secretHeader || secretHeader !== env.telegramWebhookSecret) {
    logger.warn('Webhook secret mismatch');
    return unauthorized(res, 'Invalid webhook secret');
  }

  const update = await readBody(req);
  if (!update || typeof update !== 'object') {
    return res.status(400).json({ ok: false, error: 'Invalid update payload' });
  }

  const updateId = update.update_id;
  if (isDuplicateUpdate(updateId)) {
    logger.info('Duplicate Telegram update skipped', { updateId });
    return res.status(200).json({ ok: true, duplicate: true });
  }

  try {
    const { bot } = getBot();
    // Ensure botInfo is available (required by telegraf for some operations)
    if (!bot.botInfo) {
      try {
        bot.botInfo = await bot.telegram.getMe();
      } catch (e) {
        logger.warn('Failed to fetch botInfo, continuing', { message: e?.message });
      }
    }

    await bot.handleUpdate(update);
    return res.status(200).json({ ok: true });
  } catch (err) {
    logger.error('Webhook handler error', {
      message: err?.message,
      code: err?.code,
      updateId,
    });
    // Return 200 to prevent Telegram from retrying the same failing update endlessly.
    // The bot already attempts to report errors to the user.
    return res.status(200).json({ ok: false, error: 'Internal processing error' });
  }
}
