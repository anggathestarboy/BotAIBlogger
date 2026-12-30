import { getEnv } from '../config/env.js';

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

// Small in-memory cache (best-effort on serverless warm instances)
let cached = {
  accessToken: null,
  expiresAt: 0,
};

export async function getGoogleAccessToken(env = getEnv()) {
  const now = Date.now();
  if (cached.accessToken && cached.expiresAt - now > 60_000) {
    return cached.accessToken;
  }

  const body = new URLSearchParams({
    client_id: env.googleClientId,
    client_secret: env.googleClientSecret,
    refresh_token: env.googleRefreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const msg = data?.error_description || data?.error || `OAuth token refresh gagal (HTTP ${res.status}).`;
    const err = new Error(`Gagal memperbarui akses Google: ${msg}`);
    err.code = 'GOOGLE_OAUTH_ERROR';
    err.status = res.status;
    err.detail = data;
    throw err;
  }

  if (!data.access_token) {
    const err = new Error('Respons OAuth tidak berisi access_token.');
    err.code = 'GOOGLE_OAUTH_ERROR';
    err.detail = data;
    throw err;
  }

  const expiresInSec = Number(data.expires_in || 3600);
  cached = {
    accessToken: data.access_token,
    expiresAt: now + expiresInSec * 1000,
  };

  return cached.accessToken;
}

export function clearCachedGoogleToken() {
  cached = { accessToken: null, expiresAt: 0 };
}
