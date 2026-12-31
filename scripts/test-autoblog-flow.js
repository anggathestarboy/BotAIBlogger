import assert from 'node:assert/strict';
import { runAutonomousBlog } from '../src/services/autoblog.js';
import { clearCachedGoogleToken } from '../src/services/auth.js';

clearCachedGoogleToken();

const SOURCES = [
  { title: 'Fenomena langka di langit malam', url: 'https://news.example.com/fenomena', snippet: 'Penjelasan ilmiah fenomena langit.', source: 'Google News RSS' },
  { title: 'Catatan Hacker News', url: 'https://hn.example.com/hit', snippet: 'Diskusi teknologi terkait.', source: 'Hacker News Search' },
  { title: 'Catatan sejarah pengamatan astronomi', url: 'https://id.wikipedia.org/wiki/Astronomi', snippet: 'Sejarah pengamatan bintang.', source: 'Wikipedia' },
];

const groqReplies = [
  JSON.stringify({ topics: [{ topic: 'Fenomena langit malam dan cara membacanya', angle: 'Mengapa orang kembali menatap langit', reason: 'Aktual dan mudah dipahami', sourceIds: [1, 2] }] }),
  JSON.stringify({ viable: true, reason: 'Sumber primer tersedia', keyFacts: ['Astronomi memiliki catatan panjang'], sources: SOURCES.map((s) => s.url) }),
  JSON.stringify({
    title: 'Fenomena Langit Malam yang Mulai Diperhatikan Kembali',
    description: 'Mengapa menatap langit malam kembali menarik perhatian banyak orang dan apa yang bisa kita pelajari.',
    content: '<h2>Pembukaan</h2><p>Menatap langit malam memberi rasa ingin tahu yang jarang tergantikan. ' + 'Ada banyak hal yang bisa dipelajari dari pengamatan sederhana tanpa alat mahal. '.repeat(60) + '</p><h3>Cara Membaca Langit</h3><p>Mulai dari mengenali konstelasi utama dan perubahan musim.</p>',
    labels: ['Sains', 'Pengetahuan'],
    sources: SOURCES.map((s) => s.url),
  }),
];

const rss = (title, url) => `<rss><channel><item><title>${title}</title><link>${url}</link><description>Ringkasan berita.</description></item></channel></rss>`;
let groqIndex = 0;
let statePost = null;
let publishedPosts = [];
let publishedCount = 0;
let telegramMessages = [];

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });
  const text = (body) => ({ ok: true, status: 200, text: async () => body, json: async () => ({}) });

  if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'fake-token', expires_in: 3600 });
  if (u === 'https://api.groq.com/openai/v1/chat/completions') {
    const content = groqReplies[groqIndex++] || groqReplies[groqReplies.length - 1];
    return json({ choices: [{ message: { content } }] });
  }
  if (u.includes('api.telegram.org/bot')) {
    telegramMessages.push(JSON.parse(opts.body));
    return json({ ok: true, result: { message_id: 1 } });
  }
  if (u.includes('hacker-news.firebaseio.com/v0/topstories.json')) return json([1, 2]);
  if (u.includes('hacker-news.firebaseio.com/v0/item/')) return json({ id: 1, title: 'HN story', url: 'https://hn.example.com/story' });
  if (u.includes('reddit.com')) return json({ data: { children: [{ data: { title: 'Reddit thread', url: 'https://reddit.com/r/technology/comments/1', selftext: '' } }] } });
  if (u.includes('id.wikipedia.org/w/api.php')) return json({ query: { search: [{ title: 'Astronomi', snippet: 'Ilmu bintang' }] } });
  if (u.includes('hn.algolia.com')) return json({ hits: [{ title: 'HN search hit', url: 'https://hn.example.com/hit' }] });
  if (u.includes('news.google.com/rss/search')) return text(rss('Fenomena langka di langit malam', 'https://news.example.com/fenomena'));
  if (u.includes('theverge.com')) return text(rss('Berita Verge', 'https://theverge.com/a'));
  if (u.includes('arstechnica.com')) return text(rss('Berita Ars', 'https://arstechnica.com/a'));
  if (u.includes('detik.com')) return text(rss('Berita Detik', 'https://detik.com/a'));
  if (u.includes('kompas.com')) return text(rss('Berita Kompas', 'https://kompas.com/a'));
  if (u.includes('blogger/v3/blogs')) {
    const isDraft = u.includes('isDraft=true');
    if (opts.method === 'POST' && isDraft) {
      const body = JSON.parse(opts.body);
      statePost = { id: 'state-1', ...body, published: new Date().toISOString() };
      return json(statePost);
    }
    if (opts.method === 'PUT' && isDraft) {
      const body = JSON.parse(opts.body);
      statePost = { ...statePost, ...body };
      return json(statePost);
    }
    if (opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      publishedCount++;
      const post = { id: `post-${publishedCount}`, url: 'https://anggarabloggerbot.blogspot.com/2026/12/autoblog.html', title: body.title, published: new Date().toISOString() };
      publishedPosts.push(post);
      return json(post);
    }
    if (u.includes('status=draft')) return json({ items: statePost ? [statePost] : [] });
    return json({ items: publishedPosts });
  }
  throw new Error('Unexpected fetch: ' + u);
};

const env = {
  telegramBotToken: 'fake-bot-token',
  telegramWebhookSecret: 'fake-secret',
  telegramAllowedUserId: '12345',
  groqApiKey: 'fake-groq',
  groqModel: 'openai/gpt-oss-120b',
  googleClientId: 'fake-client',
  googleClientSecret: 'fake-client-secret',
  googleRefreshToken: 'fake-refresh',
  bloggerBlogId: 'fake-blog-id',
  cronSecret: 'fake-cron-secret',
};

const result = await runAutonomousBlog({ force: true, env });
assert.equal(result.ok, true, JSON.stringify(result));
assert.equal(publishedCount, 1);
assert.equal(telegramMessages.length, 1);
assert.match(telegramMessages[0].text, /Artikel otomatis berhasil diterbitkan/);

// Second run same day must NOT publish again
const second = await runAutonomousBlog({ force: true, env });
assert.equal(second.ok, true);
assert.equal(second.skipped, true);
assert.equal(publishedCount, 1);

console.log('autoblog flow self-check OK');
