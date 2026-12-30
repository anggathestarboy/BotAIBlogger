function ts() {
  return new Date().toISOString();
}

function safeMeta(meta) {
  if (!meta || typeof meta !== 'object') return undefined;
  const clone = { ...meta };
  const secretKeys = ['token', 'secret', 'password', 'authorization', 'apiKey', 'refresh_token', 'access_token', 'client_secret'];
  for (const key of Object.keys(clone)) {
    if (secretKeys.some((s) => key.toLowerCase().includes(s.toLowerCase()))) {
      clone[key] = '[REDACTED]';
    }
  }
  return clone;
}

export const logger = {
  info(message, meta) {
    const m = safeMeta(meta);
    console.log(`[${ts()}] INFO ${message}`, m ? m : '');
  },
  warn(message, meta) {
    const m = safeMeta(meta);
    console.warn(`[${ts()}] WARN ${message}`, m ? m : '');
  },
  error(message, meta) {
    const m = safeMeta(meta);
    console.error(`[${ts()}] ERROR ${message}`, m ? m : '');
  },
};
