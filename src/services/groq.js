import { getEnv } from '../config/env.js';
import { sanitizeArticleHtml, htmlToPlainText } from '../utils/html.js';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

const ARTICLE_SCHEMA_HINT = `{
  "title": "Judul artikel",
  "description": "Meta description 120-160 karakter",
  "content": "<h2>...</h2><p>...</p>",
  "labels": ["label-1", "label-2"]
}`;

function buildPrompt(userPrompt) {
  return `Kamu adalah penulis blog Indonesia yang gaya tulisannya santai, hangat, dan seperti ngobrol sama pembaca. Kamu bisa menjelaskan hal teknis dengan bahasa sehari-hari.

PERMINTAAN PENGGUNA:
"""
${userPrompt}
"""

KETENTUAN GAYA:
- Tulis seperti manusia: alami, mengalir, tidak kaku, tidak seperti tulisan AI.
- Hindari kalimat template/generik yang repetitif.
- Gunakan bahasa sederhana. Kalau ada istilah teknis, jelaskan singkat dengan kata-kata gampang.
- Beri contoh nyata/sehari-hari supaya mudah dipahami.

KETENTUAN ISI & STRUKTUR:
- Artikel harus PANJANG dan lengkap (minimal 900 kata).
- Wajib ada banyak poin-poin praktis pakai <ul><li> atau <ol><li> (tips, langkah, checklist, kesalahan yang perlu dihindari, dll).
- Gunakan struktur heading <h2> dan <h3> (jangan gunakan <h1> karena judul sudah terpisah).
- Gunakan paragraf <p> yang nyaman dibaca.
- Pembukaan langsung nyambung ke masalah/manfaat (jangan bertele-tele).
- Isi harus membantu pembaca: ada langkah yang bisa dicoba, bukan cuma teori.
- Tutup dengan rangkuman singkat yang hangat dan ajakan kecil untuk mulai mencoba.
- SEO alami tanpa keyword stuffing.
- Jangan mengarang statistik, data riset, kutipan tokoh, atau referensi fiktif.
- Jangan gunakan Markdown di dalam field content.
- Jangan gunakan tag script, iframe, form, style, atau event handler apa pun.

FORMAT OUTPUT:
- Kembalikan HANYA JSON valid (tanpa teks lain, tanpa code fence).
- Struktur JSON harus persis seperti ini:
${ARTICLE_SCHEMA_HINT}

Catatan untuk "content":
- Hanya berisi body HTML artikel (tanpa <html>, <head>, <body>).
- Pastikan HTML rapi dan valid.`;
}

function extractJson(text) {
  if (typeof text !== 'string') throw new Error('Respons AI kosong.');
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end !== -1 && end > start) {
      const slice = cleaned.slice(start, end + 1);
      return JSON.parse(slice);
    }
    throw new Error('Respons AI bukan JSON yang valid.');
  }
}

function normalizeLabels(labels) {
  if (!Array.isArray(labels)) return [];
  const cleaned = labels
    .map((l) => String(l || '').trim())
    .filter((l) => l.length > 0 && l.length <= 40);
  return [...new Set(cleaned)].slice(0, 8);
}

function validateArticle(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Respons AI tidak memiliki struktur yang benar.');
  }
  const title = String(raw.title || '').trim();
  const description = String(raw.description || '').trim();
  const contentRaw = String(raw.content || '').trim();
  const labels = normalizeLabels(raw.labels);

  if (!title) throw new Error('AI tidak menghasilkan judul artikel.');
  if (!contentRaw) throw new Error('AI tidak menghasilkan isi artikel.');

  const content = sanitizeArticleHtml(contentRaw);
  const plain = htmlToPlainText(content);
  const wordCount = plain ? plain.split(/\s+/).length : 0;

  if (!content) throw new Error('Isi artikel kosong setelah proses sanitasi.');
  if (wordCount < 700) {
    throw new Error(`Artikel yang dihasilkan terlalu pendek (${wordCount} kata). Coba minta topik yang lebih spesifik.`);
  }

  const hasHeading = /<h[23]\b/i.test(content);
  const finalContent = hasHeading ? content : `<h2>Pembahasan</h2>\n${content}`;

  return {
    title: title.slice(0, 140),
    description: (description || plain.slice(0, 155)).slice(0, 160),
    content: finalContent,
    labels,
    wordCount,
  };
}

async function callGroq({ apiKey, model, prompt, system, maxTokens }) {
  const res = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.7,
      max_tokens: maxTokens || 8192,
      messages: [
        {
          role: 'system',
          content: system || 'Kamu adalah penulis blog profesional. Jawab hanya dengan JSON valid sesuai instruksi pengguna.',
        },
        {
          role: 'user',
          content: prompt,
        },
      ],
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.detail = data;
    throw err;
  }

  const text = data?.choices?.[0]?.message?.content;
  return typeof text === 'string' ? text : '';
}

export async function generateJson(prompt, { env = getEnv(), system, maxTokens = 8192, stage = 'AI' } = {}) {
  const model = env.groqModel || 'openai/gpt-oss-120b';
  let text;
  try {
    text = await callGroq({
      apiKey: env.groqApiKey,
      model,
      prompt: String(prompt).trim(),
      system: system || 'Kamu adalah asisten penulis blog profesional. Jawab hanya dengan JSON valid sesuai instruksi pengguna.',
      maxTokens,
    });
  } catch (err) {
    const msg = err?.message || 'Gagal menghubungi Groq API.';
    const wrapped = new Error(`Gagal ${stage} dengan Groq (${model}): ${msg}`);
    wrapped.code = 'GROQ_REQUEST_ERROR';
    wrapped.cause = err;
    throw wrapped;
  }

  if (!text) {
    throw new Error(`Groq (${model}) tidak mengembalikan respons pada tahap ${stage}.`);
  }

  try {
    return extractJson(text);
  } catch (err) {
    const wrapped = new Error(`Gagal membaca respons Groq pada tahap ${stage}: ${err.message}`);
    wrapped.code = 'GROQ_PARSE_ERROR';
    wrapped.cause = err;
    throw wrapped;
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

  const parsed = await generateJson(buildPrompt(prompt), {
    env,
    system: 'Kamu adalah penulis blog profesional. Jawab hanya dengan JSON valid sesuai instruksi pengguna.',
    stage: 'membuat artikel',
  });

  return validateArticle(parsed);
}
