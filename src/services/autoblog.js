import { getEnv } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { sanitizeArticleHtml, htmlToPlainText } from '../utils/html.js';
import { getWibNow, dailyRandomSlot, isWithinAutoblogWindow } from '../utils/time.js';
import { notifyAllowedUser } from '../utils/telegram.js';
import { generateJson } from './groq.js';
import { collectTrendingItems, collectTopicSources } from './research.js';
import { publishArticleToBlogger, listBlogPosts } from './blogger.js';
import { loadState, saveState } from './autoblog-state.js';

const AUTOBLOG_LABEL = 'autoblog';

function safeError(err) {
  return String(err?.message || 'Kesalahan tidak diketahui')
    .replace(/gsk_[A-Za-z0-9]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/ya29\.[0-9A-Za-z\-_]+/g, '[REDACTED_TOKEN]')
    .replace(/1\/\/[0-9A-Za-z\-_]+/g, '[REDACTED_TOKEN]')
    .slice(0, 400);
}

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function titleSimilarity(a, b) {
  const ta = new Set(normalizeText(a).split(' ').filter((w) => w.length > 2));
  const tb = new Set(normalizeText(b).split(' ').filter((w) => w.length > 2));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const word of ta) if (tb.has(word)) common++;
  return (2 * common) / (ta.size + tb.size);
}

function isDuplicateTopic(title, existingTitles) {
  return existingTitles.some((old) => titleSimilarity(title, old) >= 0.6);
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hostname(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

function validSourceUrls(sources, allowedUrls) {
  const allowed = new Set(allowedUrls);
  const picked = [...new Set((Array.isArray(sources) ? sources : []).map((s) => String(s || '').trim()))]
    .filter((u) => allowed.has(u) && /^https?:\/\//i.test(u));
  const domains = new Set(picked.map(hostname).filter(Boolean));
  return { picked, ok: picked.length >= 3 };
}

function appendSourcesSection(content, sources) {
  const list = sources
    .map((u) => `<li><a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer">${escapeHtml(u)}</a></li>`)
    .join('');
  return `${content}\n<h2>Sumber Referensi</h2>\n<ul>${list}</ul>`;
}

function formatSlot(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}.${String(minutes % 60).padStart(2, '0')} WIB`;
}

async function publishedToday(wibDate, env) {
  const posts = await listBlogPosts({ status: 'published', maxResults: 20 }, env);
  const today = posts.filter((p) => {
    const pub = String(p.published || '');
    return pub ? getWibNow(new Date(pub)).date === wibDate : false;
  });
  return { posts, today };
}

function clip(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

async function pickTopics(candidates, historyTitles, env) {
  // Batasi ukuran prompt: Groq on_demand punya limit 8000 TPM yang menghitung input + max_tokens
  const items = candidates.items.slice(0, 12).map((it, i) => ({
    id: i + 1,
    title: clip(it.title, 100),
    source: clip(it.source, 40),
    snippet: clip(it.snippet, 80),
  }));
  const prompt = `Kamu adalah editor blog Indonesia yang fokus pada konten digital yang bermanfaat.

BERIKAN ITEM DARI BERBAGAI SUMBER PUBLIK (JSON):
${JSON.stringify(items)}

RIWAYAT JUDUL YANG SUDAH DIBAHAS (HINDARI):
${JSON.stringify(historyTitles.slice(-12).map((t) => clip(t, 80)))}

Tugas:
- Pilih hingga 3 topik yang PALING relevan dengan fokus berikut:
  1) Tips & trik pemrograman / software development
  2) Update dunia pemrograman (tools, framework, bahasa, praktik baru)
  3) Tips & trik AI untuk kerja/belajar/produktivitas
  4) Cara berkembang jadi lebih baik di era digital (manajemen waktu, fokus, kebiasaan kerja, belajar skill digital)
- Topik harus praktis, jelas, dan bisa jadi artikel panduan yang enak dibaca.
- TOLAK topik gosip, selebritas, politik, kriminal, hiburan sensasional, atau berita yang tidak berhubungan dengan fokus di atas.
- Jangan pilih topik yang sudah mirip dengan riwayat judul.
- Jangan memaksakan topik jika informasinya dangkal.
- Setiap topik wajib mencantumkan setidaknya 2 "sourceIds" dari daftar di atas yang relevan (ID mengacu ke URL asli).

Kembalikan HANYA JSON valid:
{
  "topics": [
    {
      "topic": "Topik spesifik dalam bahasa Indonesia",
      "angle": "Sudut pandang/pertanyaan utama yang akan dibahas",
      "reason": "Alasan singkat mengapa menarik",
      "sourceIds": [1, 4]
    }
  ]
}`;

  const data = await generateJson(prompt, {
    env,
    system: 'Kamu adalah editor konten. Jawab hanya JSON valid, tanpa teks tambahan.',
    maxTokens: 1024,
    stage: 'memilih topik',
  });
  if (!Array.isArray(data?.topics)) return [];
  return data.topics
    .filter((t) => t && String(t.topic || '').trim().length > 8)
    .map((t) => ({
      topic: String(t.topic).trim(),
      angle: String(t.angle || '').trim(),
      reason: String(t.reason || '').trim(),
      sourceIds: Array.isArray(t.sourceIds) ? t.sourceIds.map(Number) : [],
    }))
    .slice(0, 3);
}

async function factCheck(topic, angle, sourceItems, env) {
  const items = sourceItems.slice(0, 12).map((s, i) => ({
    id: i + 1,
    title: clip(s.title, 100),
    url: s.url,
    source: clip(s.source, 40),
    snippet: clip(s.snippet, 120),
  }));
  const prompt = `Kamu adalah peneliti dan fact-checker blog Indonesia.

TOPIK: ${topic}
SUDUT PANDANG: ${angle}

SUMBER PUBLIK YANG BERHASIL DIAMBIL (JSON):
${JSON.stringify(items)}

Tugas:
- Nilai apakah sumber di atas cukup untuk menulis artikel yang dapat dipertanggungjawabkan (minimal 3 URL relevan dari daftar di atas).
- Bedakan fakta, opini, dan spekulasi. Jangan menganggap unggahan media sosial sebagai bukti.
- Jangan mengarang data, kutipan, atau referensi.
- Pilih 3-6 URL paling relevan dari daftar di atas SAJA (salin persis URL-nya).

Kembalikan HANYA JSON valid:
{
  "viable": true/false,
  "reason": "Alasan singkat",
  "keyFacts": ["Fakta ringkas yang bisa dipertanggungjawabkan dari sumber"],
  "sources": ["https://...", "https://..."]
}`;

  const data = await generateJson(prompt, {
    env,
    system: 'Kamu adalah fact-checker ketat. Jawab hanya JSON valid, tanpa teks tambahan.',
    maxTokens: 1536,
    stage: 'riset dan fact-check',
  });

  const allowedUrls = sourceItems.map((s) => s.url);
  const { picked, ok } = validSourceUrls(data?.sources, allowedUrls);
  return {
    viable: Boolean(data?.viable) && ok,
    reason: String(data?.reason || '').trim() || (ok ? 'Sumber mencukupi' : 'Sumber relevan kurang dari 3'),
    keyFacts: Array.isArray(data?.keyFacts) ? data.keyFacts.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 8) : [],
    sources: picked,
  };
}

async function writeAutonomousArticle({ topic, angle, keyFacts, sources }, env) {
  const prompt = `Kamu adalah penulis blog Indonesia yang gaya tulisannya santai, hangat, dan seperti ngobrol sama pembaca. Kamu paham IT, tapi bisa menjelaskan dengan bahasa sehari-hari.

TOPIK: ${topic}
SUDUT PANDANG: ${angle}

FAKTA DARI SUMBER TERPERCAYA:
${keyFacts.map((f, i) => `${i + 1}. ${f}`).join('\n')}

URL SUMBER YANG BOLEH DICANTUMKAN (WAJIB SALIN PERSIS, JANGAN MENGARANG URL LAIN):
${sources.map((u) => `- ${u}`).join('\n')}

KETENTUAN GAYA:
- Tulis seperti manusia: alami, mengalir, tidak kaku, tidak seperti tulisan AI.
- Hindari kalimat template/generik ("Di era digital saat ini...", "Kesimpulannya adalah..." berulang-ulang), jangan repetitif.
- Gunakan bahasa sederhana. Kalau ada istilah teknis, jelaskan singkat dengan kata-kata gampang.
- Beri contoh nyata/sehari-hari supaya mudah dipahami.

KETENTUAN ISI & STRUKTUR:
- Artikel harus PANJANG dan lengkap (minimal 900 kata).
- Wajib ada banyak poin-poin praktis pakai <ul><li> atau <ol><li> (tips, langkah, checklist, kesalahan yang perlu dihindari, dll).
- Gunakan struktur <h2> dan <h3> yang jelas.
- Pembukaan langsung nyambung ke masalah/manfaat (jangan bertele-tele).
- Isi harus membantu pembaca: ada langkah yang bisa dicoba, bukan cuma teori.
- Tutup dengan rangkuman singkat yang hangat dan ajakan kecil untuk mulai mencoba.
- SEO alami tanpa keyword stuffing.
- JANGAN mengarang statistik, kutipan, data, atau referensi baru.
- JANGAN memakai Markdown, tag script, iframe, form, atau event handler.

Kembalikan HANYA JSON valid:
{
  "title": "Judul artikel",
  "description": "Meta description 120-160 karakter",
  "content": "<h2>...</h2><p>...</p>",
  "labels": ["Kategori1", "Kategori2"],
  "sources": ["salin persis dari daftar URL sumber"]
}`;

  return generateJson(prompt, {
    env,
    system: 'Kamu adalah penulis blog profesional. Jawab hanya JSON valid sesuai instruksi pengguna.',
    maxTokens: 4096,
    stage: 'menulis artikel otomatis',
  });
}

function validateAutonomousArticle(raw, { allowedUrls, historyTitles }) {
  const title = String(raw?.title || '').trim();
  const content = sanitizeArticleHtml(String(raw?.content || '').trim());
  const description = String(raw?.description || '').trim();
  const labels = Array.isArray(raw?.labels)
    ? [...new Set(raw.labels.map((l) => String(l || '').trim()).filter((l) => l && l.length <= 40))].slice(0, 8)
    : [];
  const plain = htmlToPlainText(content);
  const wordCount = plain ? plain.split(/\s+/).length : 0;

  if (!title) throw new Error('AI tidak menghasilkan judul.');
  if (!/<h[23]\b/i.test(content)) throw new Error('Artikel tidak memiliki struktur heading H2/H3.');
  if (wordCount < 700) throw new Error(`Artikel terlalu pendek (${wordCount} kata).`);
  if (isDuplicateTopic(title, historyTitles)) throw new Error('Topik/judul terlalu mirip dengan artikel sebelumnya.');

  const { picked, ok } = validSourceUrls(raw?.sources, allowedUrls);
  if (!ok) throw new Error('Artikel tidak mencantumkan minimal 3 URL sumber yang terverifikasi.');

  return {
    title: title.slice(0, 140),
    description: (description || plain.slice(0, 155)).slice(0, 160),
    content: appendSourcesSection(content, picked),
    labels: labels.length ? labels : [AUTOBLOG_LABEL],
    sources: picked,
    wordCount,
  };
}

export async function getAutoblogStatus(env = getEnv()) {
  const state = await loadState(env);
  const wib = getWibNow();
  const slot = state.targetSlotByDate?.[wib.date] ?? dailyRandomSlot(wib.date, env.telegramWebhookSecret);
  return {
    enabled: state.enabled,
    lastSuccessDate: state.lastSuccessDate,
    lastRun: state.lastRun,
    todaySlot: formatSlot(slot),
    historyCount: (state.history || []).length,
    ready: Boolean(env.groqApiKey && env.bloggerBlogId && env.telegramBotToken),
  };
}

export async function setAutoblogEnabled(enabled, env = getEnv()) {
  const state = await loadState(env);
  state.enabled = Boolean(enabled);
  const saved = await saveState(state, env);
  return saved.enabled;
}

export async function getAutoblogHistory(limit = 8, env = getEnv()) {
  const state = await loadState(env);
  return (state.history || []).slice(-Math.min(Math.max(Number(limit) || 8, 1), 30)).reverse();
}

export async function runAutonomousBlog({ force = false, env = getEnv() } = {}) {
  const wib = getWibNow();
  let state = await loadState(env);
  let stage = 'init';
  let lastCandidateError = null;

  const log = (message, extra = {}) => logger.info(`[autoblog] ${message}`, { date: wib.date, stage, ...extra });

  try {
    log('Proses dimulai', { force, wibTime: formatSlot(wib.minutesOfDay) });

    if (!force && !state.enabled) {
      log('Dinonaktifkan, dilewati');
      return { ok: true, skipped: true, reason: 'Autonomous blogger sedang dinonaktifkan.' };
    }

    if (!force && !isWithinAutoblogWindow(wib)) {
      log('Di luar jendela 12.00-15.00 WIB, dilewati');
      return { ok: true, skipped: true, reason: 'Di luar jendela 12.00-15.00 WIB.' };
    }

    stage = 'check-daily';
    const { posts, today } = await publishedToday(wib.date, env);
    if (state.lastSuccessDate === wib.date || today.length > 0) {
      log('Artikel hari ini sudah ada, dilewati', { todayCount: today.length });
      return { ok: true, skipped: true, reason: 'Artikel untuk hari ini sudah diterbitkan.' };
    }

    const historyTitles = [
      ...(state.history || []).map((h) => h.title),
      ...posts.map((p) => p.title),
    ].filter(Boolean);

    stage = 'research-trending';
    const candidates = await collectTrendingItems();
    log('Sumber trending terkumpul', { items: candidates.items.length, sourceCount: candidates.sourceCount, sources: candidates.sources });
    if (candidates.items.length < 5 || candidates.sourceCount < 2) {
      throw new Error('Sumber publik tidak cukup untuk menentukan topik.');
    }

    stage = 'pick-topics';
    const topics = await pickTopics(candidates, historyTitles, env);
    log('Topik kandidat dipilih', { topics: topics.map((t) => t.topic) });
    if (!topics.length) throw new Error('Tidak ada kandidat topik yang layak.');

    for (const chosen of topics) {
      try {
        stage = 'collect-sources';
        const extra = await collectTopicSources(chosen.topic);
        const selectedFromTrending = chosen.sourceIds
          .map((id) => candidates.items[id - 1])
          .filter(Boolean);
        const sourceMap = new Map();
        for (const it of [...selectedFromTrending, ...extra]) {
          if (it?.url && /^https?:\/\//i.test(it.url) && !sourceMap.has(it.url)) {
            sourceMap.set(it.url, it);
          }
        }
        const sourceItems = [...sourceMap.values()];
        log('Sumber topik terkumpul', { topic: chosen.topic, count: sourceItems.length });
        if (sourceItems.length < 3) continue;

        stage = 'fact-check';
        const research = await factCheck(chosen.topic, chosen.angle, sourceItems, env);
        log('Hasil fact-check', { topic: chosen.topic, viable: research.viable, reason: research.reason, sourceCount: research.sources.length });
        if (!research.viable) continue;

        stage = 'generate-article';
        const raw = await writeAutonomousArticle({
          topic: chosen.topic,
          angle: chosen.angle,
          keyFacts: research.keyFacts,
          sources: research.sources,
        }, env);

        stage = 'validate-article';
        const article = validateAutonomousArticle(raw, {
          allowedUrls: sourceItems.map((s) => s.url),
          historyTitles,
        });
        log('Artikel valid', { title: article.title, words: article.wordCount, sources: article.sources.length });

        // Re-check right before publish to avoid double posting on concurrent retries
        stage = 'publish';
        const recheck = await publishedToday(wib.date, env);
        if (recheck.today.length > 0 || isDuplicateTopic(article.title, recheck.posts.map((p) => p.title))) {
          throw new Error('Artikel serupa sudah terbit saat pengecekan akhir.');
        }

        const published = await publishArticleToBlogger(
          { ...article, labels: [...new Set([...article.labels, AUTOBLOG_LABEL])] },
          env
        );
        if (!published.url && !published.id) throw new Error('Blogger tidak mengembalikan URL/ID postingan.');
        log('Artikel berhasil diterbitkan', { url: published.url, postId: published.id });

        stage = 'save-history';
        state.lastSuccessDate = wib.date;
        state.lastRun = { status: 'success', at: new Date().toISOString(), stage: 'publish', title: article.title };
        state.history = [
          ...(state.history || []),
          {
            date: wib.date,
            title: article.title,
            url: published.url,
            labels: article.labels,
            sources: article.sources,
            wordCount: article.wordCount,
          },
        ];
        state = await saveState(state, env);

        stage = 'notify';
        await notifyAllowedUser(
          'Artikel otomatis berhasil diterbitkan!\n\n' +
          `Judul: ${article.title}\n` +
          `Kategori: ${article.labels.join(', ')}\n` +
          `Sumber: ${article.sources.length}\n` +
          `URL: ${published.url || '-'}`,
          env
        );

        log('Proses selesai', { finishedAt: new Date().toISOString() });
        return {
          ok: true,
          title: article.title,
          url: published.url,
          labels: article.labels,
          sources: article.sources.length,
        };
      } catch (err) {
        log('Kandidat gagal, coba topik lain', { topic: chosen.topic, stage, error: safeError(err) });
        lastCandidateError = err;
      }
    }

    throw lastCandidateError || new Error('Tidak ada topik yang lolos pemeriksaan.');
  } catch (err) {
    const reason = safeError(err);
    logger.error('[autoblog] Proses gagal', { date: wib.date, stage, error: reason });
    state.lastRun = { status: 'failed', at: new Date().toISOString(), stage, error: reason };
    try { await saveState(state, env); } catch (saveErr) {
      logger.error('[autoblog] Gagal menyimpan status kegagalan', { error: safeError(saveErr) });
    }
    try {
      await notifyAllowedUser(
        `[AUTOBLOG GAGAL]\nTahap: ${stage}\nAlasan: ${reason}`,
        env
      );
    } catch (notifyErr) {
      logger.error('[autoblog] Gagal mengirim notifikasi kegagalan', { error: safeError(notifyErr) });
    }
    return { ok: false, stage, error: reason };
  }
}
