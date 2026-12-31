const REQUIRED_ENV_VARS = [
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_WEBHOOK_SECRET',
  'TELEGRAM_ALLOWED_USER_ID',
  'GROQ_API_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REFRESH_TOKEN',
  'BLOGGER_BLOG_ID',
];

function readEnv(name) {
  const value = process.env[name];
  if (typeof value !== 'string') return '';
  return value.trim();
}

export function getEnv() {
  return {
    telegramBotToken: readEnv('TELEGRAM_BOT_TOKEN'),
    telegramWebhookSecret: readEnv('TELEGRAM_WEBHOOK_SECRET'),
    telegramAllowedUserId: readEnv('TELEGRAM_ALLOWED_USER_ID'),
    groqApiKey: readEnv('GROQ_API_KEY'),
    groqModel: readEnv('GROQ_MODEL') || 'openai/gpt-oss-120b',
    googleClientId: readEnv('GOOGLE_CLIENT_ID'),
    googleClientSecret: readEnv('GOOGLE_CLIENT_SECRET'),
    googleRefreshToken: readEnv('GOOGLE_REFRESH_TOKEN'),
    bloggerBlogId: readEnv('BLOGGER_BLOG_ID'),
    webhookUrl: readEnv('WEBHOOK_URL'),
    cronSecret: readEnv('CRON_SECRET'),
    autoblogEnabled: readEnv('AUTOBLOG_ENABLED') || 'true',
  };
}

export function validateEnv(env = getEnv()) {
  const map = {
    TELEGRAM_BOT_TOKEN: env.telegramBotToken,
    TELEGRAM_WEBHOOK_SECRET: env.telegramWebhookSecret,
    TELEGRAM_ALLOWED_USER_ID: env.telegramAllowedUserId,
    GROQ_API_KEY: env.groqApiKey,
    GOOGLE_CLIENT_ID: env.googleClientId,
    GOOGLE_CLIENT_SECRET: env.googleClientSecret,
    GOOGLE_REFRESH_TOKEN: env.googleRefreshToken,
    BLOGGER_BLOG_ID: env.bloggerBlogId,
  };
  const missing = Object.entries(map)
    .filter(([, value]) => !value)
    .map(([name]) => name);
  return {
    ok: missing.length === 0,
    missing,
  };
}

export function assertEnv(env = getEnv()) {
  const { ok, missing } = validateEnv(env);
  if (!ok) {
    const err = new Error(`Environment variable belum lengkap: ${missing.join(', ')}`);
    err.code = 'ENV_MISSING';
    err.missing = missing;
    throw err;
  }
  return env;
}

export function getAllowedUserId(env = getEnv()) {
  const raw = env.telegramAllowedUserId;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    const err = new Error('TELEGRAM_ALLOWED_USER_ID harus berupa angka Telegram User ID yang valid.');
    err.code = 'ENV_INVALID';
    throw err;
  }
  return parsed;
}
