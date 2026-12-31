import { getEnv } from '../config/env.js';
import { bloggerApi, listBlogPosts } from './blogger.js';
import { htmlToPlainText } from '../utils/html.js';

const STATE_LABEL = 'autoblog-internal-state';
const STATE_TITLE = 'Autoblog State (draft internal - jangan dipublikasikan)';

function defaultState(env) {
  return {
    enabled: String(env.autoblogEnabled || 'true').toLowerCase() !== 'false',
    lastSuccessDate: null,
    lastRun: null,
    targetSlotByDate: {},
    history: [],
  };
}

function trimState(state) {
  const slotDates = Object.keys(state.targetSlotByDate || {}).sort().slice(-7);
  const targetSlotByDate = {};
  for (const d of slotDates) targetSlotByDate[d] = state.targetSlotByDate[d];
  return {
    ...state,
    targetSlotByDate,
    history: Array.isArray(state.history) ? state.history.slice(-50) : [],
  };
}

export async function loadState(env = getEnv()) {
  const posts = await listBlogPosts({ status: 'draft', maxResults: 1, labels: STATE_LABEL }, env);
  const post = posts.find((p) => Array.isArray(p.labels) && p.labels.includes(STATE_LABEL));
  if (!post) return { ...defaultState(env), _postId: null };

  try {
    const raw = htmlToPlainText(post.content || '').trim();
    const parsed = JSON.parse(raw);
    return { ...defaultState(env), ...trimState(parsed), _postId: post.id };
  } catch {
    return { ...defaultState(env), _postId: post.id };
  }
}

export async function saveState(state, env = getEnv()) {
  const clean = trimState(state);
  delete clean._postId;
  const postId = state._postId;
  const payload = {
    kind: 'blogger#post',
    title: STATE_TITLE,
    content: `<pre>${JSON.stringify(clean).replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>`,
    labels: [STATE_LABEL],
  };
  const data = postId
    ? await bloggerApi(`posts/${encodeURIComponent(postId)}?isDraft=true`, { method: 'PUT', body: payload }, env)
    : await bloggerApi('posts/?isDraft=true', { method: 'POST', body: payload }, env);
  return { ...clean, _postId: data?.id || postId || null };
}
