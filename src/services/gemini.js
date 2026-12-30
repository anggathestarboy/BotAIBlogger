import { GoogleGenerativeAI } from '@google/generative-ai';
import { getEnv } from '../config/env.js';
import { sanitizeArticleHtml, htmlToPlainText } from '../utils/html.js';

const ARTICLE_SCHEMA_HINT = `{
  "title": "Judul artikel",
  "description": "Meta description 120-160 karakter",
  "content": "<h2>...</h2><p>...</p>",
  "labels": ["label-1", "label-2"]
}`;

const FALLBACK_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-1.5-flash',
  'gemini-1.5-flash-latest',
  'gemini-1.5-pro',
];

let cachedWorkingModel = null;

function buildPrompt(userPrompt) {
  return `Kamu adalah penulis blog profesional berbahasa Indonesia.
Tugasmu: menulis artikel blog berkualitas berdasarkan permintaan pengguna.

PERMINTAAN PENGGUNA:
"""
${userPrompt}
"""

KETENTUAN WAJIB:
- Tulis dalam bahasa Indonesia yang natural, jelas, dan enak dibaca.
- Judul menarik, spesifik, dan relevan dengan topik.
- Buat meta description (description) yang ringkas dan SEO-friendly (sekitar 120-160 karakter).
- Isi artikel harus dalam format HTML yang kompatibel dengan Blogger.
- Gunakan struktur heading <h2> dan <h3> (jangan gunakan <h1> karena judul sudah terpisah).
- Gunakan paragraf <p>, daftar <ul>/<ol><li> bila sesuai.
- Pembukaan langsung masuk ke topik (tidak bertele-tele).
- Pembahasan mendalam, praktis, dan relevan.
- Sertakan kesimpulan yang jelas.
- SEO-friendly secara alami, tanpa keyword stuffing.
- Jangan mengarang statistik, data riset, kutipan tokoh, atau referensi fiktif.
- Jangan gunakan Markdown di dalam field content.
- Jangan gunakan tag script, iframe, form, style, atau event handler apa pun.
- Jangan menghasilkan artikel yang terlalu pendek; buat artikel yang utuh dan bernilai.
- Hindari gaya bahasa AI yang repetitif, generik, atau berisi kalimat pengisi.

FORMAT OUTPUT:
- Kembalikan HANYA JSON valid (tanpa teks lain, tanpa code fence).
- Struktur JSON harus persis seperti ini:
${ARTICLE_SCHEMA_HINT}

Catatan untuk "content":
- Hanya berisi body HTML artikel (tanpa <html>, <head>, <body>).
- Pastikan HTML rapi dan valid.`;
}

function extractJson(text) {
  if (typeof text !== 'string') throw new Error('Respons Gemini kosong.');
  let cleaned = text.trim();
  // Strip code fences if present
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  // Try direct parse
  try {
    return JSON.parse(cleaned);
  } catch {
    // Try to find the first JSON object
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end !== -1 && end > start) {
      const slice = cleaned.slice(start, end + 1);
      return JSON.parse(slice);
    }
    throw new Error('Respons Gemini bukan JSON yang valid.');
  }
}

function normalizeLabels(labels) {
  if (!Array.isArray(labels)) return [];
  const cleaned = labels
    .map((l) => String(l || '').trim())
    .filter((l) => l.length > 0 && l.length <= 40);
  // unique, preserve order
  return [...new Set(cleaned)].slice(0, 8);
}

function validateArticle(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Respons Gemini tidak memiliki struktur yang benar.');
  }
  const title = String(raw.title || '').trim();
  const description = String(raw.description || '').trim();
  const contentRaw = String(raw.content || '').trim();
  const labels = normalizeLabels(raw.labels);

  if (!title) throw new Error('Gemini tidak menghasilkan judul artikel.');
  if (!contentRaw) throw new Error('Gemini tidak menghasilkan isi artikel.');

  const content = sanitizeArticleHtml(contentRaw);
  const plain = htmlToPlainText(content);
  const wordCount = plain ? plain.split(/\s+/).length : 0;

  if (!content) throw new Error('Isi artikel kosong setelah proses sanitasi.');
  if (wordCount < 250) {
    throw new Error('Artikel yang dihasilkan terlalu pendek. Silakan coba prompt yang lebih spesifik.');
  }

  // Ensure there's at least one heading for structure
  const hasHeading = /<h[23]\b/i.test(content);
  const finalContent = hasHeading
    ? content
    : `<h2>Pembahasan</h2>\n${content}`;

  return {
    title: title.slice(0, 140),
    description: (description || plain.slice(0, 155)).slice(0, 160),
    content: finalContent,
    labels,
    wordCount,
  };
}

function isModelNotSupportedError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('not found') ||
    msg.includes('not supported') ||
    msg.includes('no longer') ||
    msg.includes('404') ||
    (msg.includes('model') && msg.includes('invalid'))
  );
}

async function listAvailableModels(apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gagal mengambil daftar model Gemini: ${msg}`);
  }
  const models = Array.isArray(data?.models) ? data.models : [];
  return models
    .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter(Boolean);
}

function pickBestModel(models) {
  const preferred = [
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-2.0-flash-lite',
    'gemini-1.5-flash-latest',
    'gemini-1.5-flash',
    'gemini-1.5-pro',
  ];
  for (const p of preferred) {
    const found = models.find((m) => m === p);
    if (found) return found;
  }
  // any flash model
  const flash = models.find((m) => m.includes('flash'));
  if (flash) return flash;
  // any gemini model
  const gemini = models.find((m) => m.startsWith('gemini'));
  return gemini || models[0] || null;
}

async function resolveModelName(env) {
  const configured = String(env.geminiModel || '').trim();
  if (configured) return configured;
  if (cachedWorkingModel) return cachedWorkingModel;

  // Auto-detect from API
  try {
    const models = await listAvailableModels(env.geminiApiKey);
    const picked = pickBestModel(models);
    if (picked) {
      cachedWorkingModel = picked;
      return picked;
    }
  } catch {
    // fall back to static list
  }

  return FALLBACK_MODELS[0];
}

async function generateWithModel({ genAI, modelName, prompt }) {
  const generationConfig = {
    temperature: 0.7,
    topP: 0.95,
    maxOutputTokens: 8192,
    responseMimeType: 'application/json',
  };
  const model = genAI.getGenerativeModel({ model: modelName, generationConfig });
  try {
    return await model.generateContent(buildPrompt(prompt));
  } catch (err) {
    const msg = err?.message || '';
    const shouldRetryWithoutMime = /responseMimeType|mime|json|unsupported/i.test(msg) && !isModelNotSupportedError(err);
    if (shouldRetryWithoutMime) {
      const fallbackModel = genAI.getGenerativeModel({
        model: modelName,
        generationConfig: { temperature: 0.7, topP: 0.95, maxOutputTokens: 8192 },
      });
      return await fallbackModel.generateContent(buildPrompt(prompt));
    }
    throw err;
  }
}

export async function generateArticle(userPrompt, env = getEnv()) {
  if (!userPrompt || !String(userPrompt).trim()) {
    throw new Error('Prompt artikel tidak boleh kosong.');
  }

  const prompt = String(userPrompt).trim();
  if (prompt.length < 10) {
    throw new Error('Prompt terlalu pendek. Jelaskan topik artikel dengan lebih jelas.');
  }
  if (prompt.length > 4000) {
    throw new Error('Prompt terlalu panjang. Mohon ringkas permintaan Anda (maks. 4000 karakter).');
  }

  const genAI = new GoogleGenerativeAI(env.geminiApiKey);
  const configured = String(env.geminiModel || '').trim();

  // Build candidate list (auto mode when GEMINI_MODEL is empty/"auto")
  let candidates = [];
  if (configured && configured.toLowerCase() !== 'auto') {
    candidates.push(configured);
  } else {
    const auto = await resolveModelName({ ...env, geminiModel: '' });
    if (auto) candidates.push(auto);
  }

  // Add fallback models
  for (const m of FALLBACK_MODELS) {
    if (!candidates.includes(m)) candidates.push(m);
  }

  // If configured model fails as unsupported, also try dynamic list from API
  let dynamicAdded = false;
  let lastErr = null;
  let result = null;
  let usedModel = null;

  for (let i = 0; i < candidates.length; i++) {
    const modelName = candidates[i];
    try {
      result = await generateWithModel({ genAI, modelName, prompt });
      usedModel = modelName;
      cachedWorkingModel = modelName;
      break;
    } catch (err) {
      lastErr = err;
      const notSupported = isModelNotSupportedError(err);
      if (notSupported) {
        // On first not-supported error, try to discover available models from API
        if (!dynamicAdded) {
          dynamicAdded = true;
          try {
            const available = await listAvailableModels(env.geminiApiKey);
            const preferred = [];
            for (const p of FALLBACK_MODELS) if (available.includes(p) && !candidates.includes(p)) preferred.push(p);
            for (const m of available) if (m.includes('flash') && !candidates.includes(m) && !preferred.includes(m)) preferred.push(m);
            for (const m of available) if (!candidates.includes(m) && !preferred.includes(m)) preferred.push(m);
            // Insert discovered models after current index
            candidates.splice(i + 1, 0, ...preferred);
          } catch {
            // ignore listModels failure, continue with static fallbacks
          }
        }
        continue; // try next candidate
      }

      // Non-model error (auth/quota/network). Don't keep trying random models.
      const msg = err?.message || 'Gagal menghubungi Gemini API.';
      const wrapped = new Error(`Gagal membuat artikel dengan Gemini (${modelName}): ${msg}`);
      wrapped.code = 'GEMINI_REQUEST_ERROR';
      wrapped.cause = err;
      throw wrapped;
    }
  }

  if (!result) {
    const msg = lastErr?.message || 'Tidak ada model Gemini yang tersedia.';
    const wrapped = new Error(`Gagal membuat artikel dengan Gemini. Tidak ada model yang kompatibel. Detail: ${msg}`);
    wrapped.code = 'GEMINI_REQUEST_ERROR';
    wrapped.cause = lastErr;
    throw wrapped;
  }

  const text = result?.response?.text?.();
  if (!text) {
    throw new Error(`Gemini (${usedModel}) tidak mengembalikan respons. Coba lagi sebentar.`);
  }

  let parsed;
  try {
    parsed = extractJson(text);
  } catch (err) {
    const wrapped = new Error(`Gagal membaca respons Gemini (${usedModel}): ${err.message}`);
    wrapped.code = 'GEMINI_PARSE_ERROR';
    wrapped.cause = err;
    throw wrapped;
  }

  return validateArticle(parsed);
}
