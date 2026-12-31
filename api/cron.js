import { getEnv, validateEnv } from '../src/config/env.js';
import { runAutonomousBlog } from '../src/services/autoblog.js';
import { logger } from '../src/utils/logger.js';

export const config = {
  maxDuration: 60,
};

function readHeader(req, name) {
  const v = req.headers?.[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

function isAuthorized(req, env) {
  const secret = env.cronSecret;
  if (!secret) return false;
  const auth = readHeader(req, 'authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const headerSecret = readHeader(req, 'x-cron-secret') || '';
  const provided = bearer || headerSecret;
  if (!provided || provided.length !== secret.length) return false;
  // Constant-time-ish comparison
  let diff = 0;
  for (let i = 0; i < provided.length; i++) diff |= provided.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0;
}

export default async function handler(req, res) {
  const env = getEnv();
  const { ok, missing } = validateEnv(env);

  if (!ok) {
    logger.error('[cron] Env tidak lengkap', { missing });
    return res.status(500).json({ ok: false, error: 'Server configuration incomplete', missing });
  }

  if (!env.cronSecret) {
    return res.status(500).json({ ok: false, error: 'CRON_SECRET belum dikonfigurasi' });
  }

  if (!isAuthorized(req, env)) {
    logger.warn('[cron] Akses tidak sah');
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const result = await runAutonomousBlog({ env });
  return res.status(result.ok ? 200 : 500).json(result);
}
