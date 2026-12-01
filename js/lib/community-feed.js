/** Local copy of the OrmocNU feed so Community can open without waiting on a scrape. */

const DB_NAME = 'ormocgo-community';
const DB_VERSION = 1;
const STORE = 'feed';
const CACHE_KEY = 'ormocnu';
const FRESH_MS = 30 * 60 * 1000;
const WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open community storage'));
  });
}

function idbRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Community storage request failed'));
  });
}

export function recentCommunityPosts(posts, now = Date.now()) {
  return (Array.isArray(posts) ? posts : []).filter((post) => {
    const time = Date.parse(post?.time || '');
    return Number.isFinite(time) && time >= now - WINDOW_MS;
  });
}

export function communityFeedIsFresh(row, now = Date.now()) {
  return Boolean(row?.savedAt) && now - Number(row.savedAt) < FRESH_MS && recentCommunityPosts(row.posts, now).length > 0;
}

export async function readCommunityFeed() {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readonly');
    const row = await idbRequest(tx.objectStore(STORE).get(CACHE_KEY));
    db.close();
    if (!row || typeof row !== 'object') return null;
    const posts = recentCommunityPosts(row.posts);
    if (!posts.length) return null;
    return { posts, fetchedAt: row.fetchedAt || '', savedAt: Number(row.savedAt) || 0 };
  } catch (err) {
    console.warn('[OrmocGo] Community cache read failed', err);
    return null;
  }
}

export async function saveCommunityFeed(payload) {
  const posts = recentCommunityPosts(payload?.posts);
  if (!posts.length) return null;
  const row = {
    posts,
    fetchedAt: payload?.fetchedAt || '',
    savedAt: Date.now(),
  };
  const db = await openDb();
  const tx = db.transaction(STORE, 'readwrite');
  await idbRequest(tx.objectStore(STORE).put(row, CACHE_KEY));
  db.close();
  return row;
}
