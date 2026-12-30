const seenUpdates = new Map();
const MAX_ENTRIES = 500;
const TTL_MS = 10 * 60 * 1000; // 10 minutes

function cleanup(now = Date.now()) {
  for (const [key, ts] of seenUpdates) {
    if (now - ts > TTL_MS) seenUpdates.delete(key);
  }
  // hard cap
  if (seenUpdates.size > MAX_ENTRIES) {
    const entries = [...seenUpdates.entries()].sort((a, b) => a[1] - b[1]);
    const toDelete = entries.slice(0, seenUpdates.size - MAX_ENTRIES);
    for (const [key] of toDelete) seenUpdates.delete(key);
  }
}

export function isDuplicateUpdate(updateId) {
  if (updateId === undefined || updateId === null) return false;
  const key = String(updateId);
  const now = Date.now();
  cleanup(now);
  if (seenUpdates.has(key)) return true;
  seenUpdates.set(key, now);
  return false;
}

export function markUpdateProcessed(updateId) {
  if (updateId === undefined || updateId === null) return;
  cleanup(Date.now());
  seenUpdates.set(String(updateId), Date.now());
}
