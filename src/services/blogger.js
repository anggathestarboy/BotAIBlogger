import { getEnv } from '../config/env.js';
import { getGoogleAccessToken, clearCachedGoogleToken } from './auth.js';
import { sanitizeArticleHtml } from '../utils/html.js';

const BLOGGER_API_BASE = 'https://www.googleapis.com/blogger/v3';

function buildPostsUrl(blogId) {
  return `${BLOGGER_API_BASE}/blogs/${encodeURIComponent(blogId)}/posts/`;
}

function normalizeLabels(labels) {
  if (!Array.isArray(labels)) return [];
  return [...new Set(labels.map((l) => String(l || '').trim()).filter(Boolean))].slice(0, 10);
}

async function bloggerRequest(url, { method = 'GET', body, accessToken }) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  return { res, data };
}

function extractBloggerError(data, status) {
  const apiMsg =
    data?.error?.message ||
    data?.error_description ||
    data?.message ||
    null;
  return apiMsg || `Permintaan Blogger API gagal (HTTP ${status}).`;
}

export async function bloggerApi(path, { method = 'GET', body } = {}, env = getEnv()) {
  const blogId = env.bloggerBlogId;
  if (!blogId) throw new Error('BLOGGER_BLOG_ID belum dikonfigurasi.');
  const url = `${BLOGGER_API_BASE}/blogs/${encodeURIComponent(blogId)}/${String(path).replace(/^\//, '')}`;

  let accessToken = await getGoogleAccessToken(env);
  let { res, data } = await bloggerRequest(url, { method, body, accessToken });
  if (res.status === 401) {
    clearCachedGoogleToken();
    accessToken = await getGoogleAccessToken(env);
    ({ res, data } = await bloggerRequest(url, { method, body, accessToken }));
  }
  if (!res.ok) {
    const err = new Error(`Blogger API gagal: ${extractBloggerError(data, res.status)}`);
    err.code = 'BLOGGER_API_ERROR';
    err.status = res.status;
    err.detail = data;
    throw err;
  }
  return data;
}

export async function publishArticleToBlogger(article, env = getEnv()) {
  const blogId = env.bloggerBlogId;
  if (!blogId) {
    throw new Error('BLOGGER_BLOG_ID belum dikonfigurasi.');
  }

  const title = String(article?.title || '').trim();
  const content = sanitizeArticleHtml(String(article?.content || ''));
  const labels = normalizeLabels(article?.labels);

  if (!title) throw new Error('Judul artikel kosong, tidak bisa dipublikasikan.');
  if (!content) throw new Error('Konten artikel kosong, tidak bisa dipublikasikan.');

  const payload = {
    kind: 'blogger#post',
    blog: { id: String(blogId) },
    title,
    content,
    labels,
  };

  const url = `${buildPostsUrl(blogId)}?publish=true`;

  let accessToken = await getGoogleAccessToken(env);
  let { res, data } = await bloggerRequest(url, {
    method: 'POST',
    body: payload,
    accessToken,
  });

  // Retry once on auth failure
  if (res.status === 401) {
    clearCachedGoogleToken();
    accessToken = await getGoogleAccessToken(env);
    ({ res, data } = await bloggerRequest(url, {
      method: 'POST',
      body: payload,
      accessToken,
    }));
  }

  if (!res.ok) {
    const msg = extractBloggerError(data, res.status);
    const err = new Error(`Gagal menerbitkan artikel ke Blogger: ${msg}`);
    err.code = 'BLOGGER_API_ERROR';
    err.status = res.status;
    err.detail = data;
    throw err;
  }

  const postUrl = data?.url || data?.selfLink || null;
  const postId = data?.id || null;

  if (!postUrl && !postId) {
    // Still treat as success if API says ok but be explicit
    return {
      id: null,
      url: null,
      title: data?.title || title,
      status: data?.status || 'published',
      raw: data,
    };
  }

  return {
    id: postId,
    url: postUrl,
    title: data?.title || title,
    status: data?.status || 'published',
  };
}

export async function listBlogPosts({ status = 'live', maxResults = 50, labels } = {}, env = getEnv()) {
  const normalized = status === 'published' ? 'live' : status; // Blogger API v3 uses "live" (not "published")
  const params = new URLSearchParams({ status: normalized, maxResults: String(maxResults) });
  if (labels) params.set('labels', labels);
  const data = await bloggerApi(`posts?${params.toString()}`, {}, env);
  return Array.isArray(data?.items) ? data.items : [];
}

export async function getBlogInfo(env = getEnv()) {
  const blogId = env.bloggerBlogId;
  if (!blogId) {
    throw new Error('BLOGGER_BLOG_ID belum dikonfigurasi.');
  }

  const url = `${BLOGGER_API_BASE}/blogs/${encodeURIComponent(blogId)}`;
  let accessToken = await getGoogleAccessToken(env);
  let { res, data } = await bloggerRequest(url, { method: 'GET', accessToken });

  if (res.status === 401) {
    clearCachedGoogleToken();
    accessToken = await getGoogleAccessToken(env);
    ({ res, data } = await bloggerRequest(url, { method: 'GET', accessToken }));
  }

  if (!res.ok) {
    const msg = extractBloggerError(data, res.status);
    const err = new Error(`Gagal mengambil info blog: ${msg}`);
    err.code = 'BLOGGER_API_ERROR';
    err.status = res.status;
    err.detail = data;
    throw err;
  }

  return {
    id: data?.id || blogId,
    name: data?.name || '(tanpa nama)',
    url: data?.url || null,
    description: data?.description || '',
    postsTotal: data?.posts?.totalItems ?? null,
  };
}
