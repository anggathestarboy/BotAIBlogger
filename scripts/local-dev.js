import 'dotenv/config';
import http from 'node:http';
import handler from '../api/webhook.js';

const PORT = Number(process.env.PORT || 3000);

const server = http.createServer(async (req, res) => {
  // Collect body for POST
  if (req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    try {
      req.body = raw ? JSON.parse(raw) : {};
    } catch {
      req.body = {};
    }
  }

  // Adapt Express/Vercel-like response helpers
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    if (!res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(payload));
    return res;
  };

  try {
    await handler(req, res);
  } catch (err) {
    console.error('Local server error:', err);
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  }
});

server.listen(PORT, () => {
  console.log(`Local webhook server listening on http://localhost:${PORT}`);
  console.log('Endpoint webhook: POST /api/webhook');
  console.log('Gunakan tunnel (ngrok/cloudflared) untuk menghubungkan ke Telegram webhook.');
});
