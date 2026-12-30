import { GoogleGenerativeAI } from '@google/generative-ai';
import { getEnv } from '../config/env.js';
import { sanitizeArticleHtml, htmlToPlainText } from '../utils/html.js';

const ARTICLE_SCHEMA_HINT = `{
  "title": "Judul artikel",
  "description": "Meta description 120-160 karakter",
  "content": "<h2>...</h2><p>...</p>",
  "labels": ["label-1", "label-2"]
}`;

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
  const modelName = env.geminiModel || 'gemini-2.0-flash';
  const generationConfig = {
    temperature: 0.7,
    topP: 0.95,
    maxOutputTokens: 8192,
    responseMimeType: 'application/json',
  };

  const model = genAI.getGenerativeModel({ model: modelName, generationConfig });

  let result;
  try {
    result = await model.generateContent(buildPrompt(prompt));
  } catch (err) {
    const msg = err?.message || 'Gagal menghubungi Gemini API.';
    // Retry once without JSON mime type for model/SDK compatibility issues
    const shouldRetry = /responseMimeType|mime|json|unsupported|invalid/i.test(msg);
    if (shouldRetry) {
      try {
        const fallbackModel = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: { temperature: 0.7, topP: 0.95, maxOutputTokens: 8192 },
        });
        result = await fallbackModel.generateContent(buildPrompt(prompt));
      } catch (err2) {
        const msg2 = err2?.message || msg;
        const wrapped = new Error(`Gagal membuat artikel dengan Gemini (${modelName}): ${msg2}`);
        wrapped.code = 'GEMINI_REQUEST_ERROR';
        wrapped.cause = err2;
        throw wrapped;
      }
    } else {
      const wrapped = new Error(`Gagal membuat artikel dengan Gemini (${modelName}): ${msg}`);
      wrapped.code = 'GEMINI_REQUEST_ERROR';
      wrapped.cause = err;
      throw wrapped;
    }
  }

  const text = result?.response?.text?.();
  if (!text) {
    throw new Error('Gemini tidak mengembalikan respons. Coba lagi sebentar.');
  }

  let parsed;
  try {
    parsed = extractJson(text);
  } catch (err) {
    const wrapped = new Error(`Gagal membaca respons Gemini: ${err.message}`);
    wrapped.code = 'GEMINI_PARSE_ERROR';
    wrapped.cause = err;
    throw wrapped;
  }

  return validateArticle(parsed);
}
