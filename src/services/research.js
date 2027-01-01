const UA = 'AnggaraBloggerBot/1.0 (+https://github.com)';

async function fetchText(url, { timeoutMs = 8000, headers = {} } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${new URL(url).hostname}`);
  return res.text();
}

async function fetchJson(url, opts = {}) {
  const text = await fetchText(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  return JSON.parse(text);
}

export function stripTags(input) {
  return String(input || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function tagValue(block, tag) {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? stripTags(m[1]) : '';
}

export function parseFeed(xml) {
  const items = [];
  const blocks = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  for (const block of blocks) {
    let title = tagValue(block, 'title');
    let url = tagValue(block, 'link');
    let snippet = tagValue(block, 'description') || tagValue(block, 'summary') || tagValue(block, 'content');
    if (!url) {
      const m = block.match(/<link\b[^>]*href=["']([^"']+)["']/i);
      if (m) url = stripTags(m[1]);
    }
    if (title && /^https?:\/\//i.test(url)) {
      items.push({ title: title.slice(0, 220), url: url.trim(), snippet: snippet.slice(0, 400) });
    }
  }
  return items;
}

function normalizeItem(raw, source) {
  const title = String(raw?.title || '').trim();
  const url = String(raw?.url || '').trim();
  if (!title || !/^https?:\/\//i.test(url)) return null;
  return {
    title: title.slice(0, 220),
    url,
    snippet: String(raw?.snippet || '').slice(0, 400),
    source,
  };
}

function dedupe(items) {
  const seenUrls = new Set();
  const out = [];
  for (const it of items) {
    if (!it || seenUrls.has(it.url)) continue;
    seenUrls.add(it.url);
    out.push(it);
  }
  return out;
}

// shortcut: Google Trends/Search tidak punya API publik tanpa kredensial; Google News RSS dipakai sebagai proxy tren yang terverifikasi, upgrade ke Google News API/Trends resmi jika dibutuhkan
async function googleNewsRss(query, source = 'Google News RSS') {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=id&gl=ID&ceid=ID:id`;
  const xml = await fetchText(url);
  return parseFeed(xml).map((it) => normalizeItem(it, source)).filter(Boolean);
}

async function hackerNews() {
  const ids = await fetchJson('https://hacker-news.firebaseio.com/v0/topstories.json');
  const top = Array.isArray(ids) ? ids.slice(0, 15) : [];
  const results = await Promise.allSettled(
    top.map((id) => fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`))
  );
  return results
    .filter((r) => r.status === 'fulfilled')
    .map((r) => normalizeItem({
      title: r.value?.title,
      url: r.value?.url || `https://news.ycombinator.com/item?id=${r.value?.id}`,
      snippet: r.value?.text ? stripTags(r.value.text) : '',
    }, 'Hacker News'))
    .filter(Boolean);
}

async function reddit(subreddit) {
  const data = await fetchJson(`https://www.reddit.com/r/${subreddit}/hot.json?limit=10`, {
    headers: { 'User-Agent': 'web:AnggaraBloggerBot:1.0 (by /u/autoblog)' },
  });
  const children = data?.data?.children || [];
  return children
    .map((c) => normalizeItem({
      title: c?.data?.title,
      url: c?.data?.url || `https://www.reddit.com${c?.data?.permalink || ''}`,
      snippet: c?.data?.selftext || '',
    }, `Reddit r/${subreddit}`))
    .filter(Boolean);
}

async function rssFeed(url, source) {
  const xml = await fetchText(url);
  return parseFeed(xml).map((it) => normalizeItem(it, source)).filter(Boolean);
}

async function wikipediaSearch(query) {
  const url = `https://id.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=5`;
  const data = await fetchJson(url);
  const results = data?.query?.search || [];
  return results
    .map((r) => normalizeItem({
      title: stripTags(r.title),
      url: `https://id.wikipedia.org/wiki/${encodeURIComponent(String(r.title).replace(/ /g, '_'))}`,
      snippet: stripTags(r.snippet),
    }, 'Wikipedia'))
    .filter(Boolean);
}

async function hnAlgolia(query) {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=5`;
  const data = await fetchJson(url);
  return (data?.hits || [])
    .map((h) => normalizeItem({
      title: h.title || h.story_title,
      url: h.url || (h.objectID ? `https://news.ycombinator.com/item?id=${h.objectID}` : ''),
      snippet: h.story_text ? stripTags(h.story_text) : '',
    }, 'Hacker News Search'))
    .filter(Boolean);
}

async function settled(promises, label) {
  const results = await Promise.allSettled(promises);
  const items = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) items.push(...r.value);
    else console.warn(`[research] ${label} gagal:`, r.reason?.message || 'unknown');
  }
  return dedupe(items);
}

const GENERAL_FEEDS = [
  ['https://www.theverge.com/rss/index.xml', 'The Verge'],
  ['https://feeds.arstechnica.com/arstechnica/index', 'Ars Technica'],
  ['https://dev.to/feed', 'DEV Community'],
];

export async function collectTrendingItems() {
  const tasks = [
    googleNewsRss('tips programming OR software development update when:7d', 'Google News RSS (Programming)'),
    googleNewsRss('AI tips OR artificial intelligence tutorial when:7d', 'Google News RSS (AI)'),
    googleNewsRss('produktivitas digital OR manajemen waktu kerja when:7d', 'Google News RSS (Produktivitas Digital)'),
    hackerNews(),
    reddit('programming'),
    reddit('webdev'),
    reddit('ArtificialInteligence'),
    reddit('productivity'),
    ...GENERAL_FEEDS.map(([url, name]) => rssFeed(url, name)),
  ];

  const perSource = await Promise.allSettled(tasks);
  const items = [];
  const sources = new Set();
  for (const r of perSource) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      items.push(...r.value);
      if (r.value.length) sources.add(r.value[0].source);
    }
  }

  return {
    items: dedupe(items).slice(0, 60),
    sourceCount: sources.size,
    sources: [...sources],
  };
}

export async function collectTopicSources(topic) {
  const tasks = [
    googleNewsRss(`${topic} when:30d`, 'Google News RSS'),
    wikipediaSearch(topic),
    hnAlgolia(topic),
  ];
  const results = await settled(tasks, 'topic');
  return results.slice(0, 25);
}
