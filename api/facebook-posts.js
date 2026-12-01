/**
 * OrmocNU posts for the Community tab.
 * Vercel runs this file. The Apify token comes from APIFY_TOKEN and never goes to the browser.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PAGE_URL = 'https://www.facebook.com/OrmocNU/';
const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
const CACHE_MS = 15 * 60 * 1000;

function readTokenFromFile(file) {
  if (!fs.existsSync(file)) return '';
  const text = fs.readFileSync(file, 'utf8');
  const match = text.match(/^APIFY_TOKEN=(.*)$/m);
  if (!match) return '';
  let value = match[1].trim();
  if (
    (value.startsWith('"') && value.endsWith('"'))
    || (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return value.trim();
}

function apifyToken() {
  const fromEnv = String(process.env.APIFY_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  const root = path.join(__dirname, '..');
  return readTokenFromFile(path.join(root, '.env.local'))
    || readTokenFromFile(path.join(root, '.env'));
}

function storageDir() {
  const candidates = [
    path.join(__dirname, '..', 'storage'),
    path.join(os.tmpdir(), 'ormocgo'),
  ];
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, '.write-test');
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return dir;
    } catch (_) {
      /* try the next writable folder */
    }
  }
  return null;
}

function readJson(file) {
  try {
    if (!file || !fs.existsSync(file)) return null;
    const decoded = JSON.parse(fs.readFileSync(file, 'utf8'));
    return decoded && typeof decoded === 'object' ? decoded : null;
  } catch (_) {
    return null;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function clip(text, max) {
  const value = String(text || '').trim();
  const chars = Array.from(value);
  if (!chars.length || chars.length <= max) return value;
  return chars.slice(0, max - 1).join('').trimEnd() + '…';
}

function isRecentPost(post) {
  const time = Date.parse(post && post.time);
  return Number.isFinite(time) && time >= Date.now() - TWO_DAYS_MS;
}

function keepRecent(payload) {
  const next = payload && typeof payload === 'object' ? payload : { posts: [] };
  const posts = Array.isArray(next.posts) ? next.posts.filter((post) => post && isRecentPost(post)) : [];
  return { ...next, posts, window: '2 days' };
}

function postType(text) {
  const haystack = String(text || '').toLowerCase();
  if (/\b(alert|advisory|warning|closure|typhoon|flood|rain|earthquake|outage|interruption|break)\b/.test(haystack)) {
    return 'alert';
  }
  if (/\b(event|festival|market|concert|parade|celebration|invitation|join us)\b/.test(haystack)) {
    return 'event';
  }
  return 'update';
}

function isVideoMedia(entry) {
  return entry.__typename === 'Video' || Boolean(entry.videoId) || Boolean(entry.playable_duration_in_ms);
}

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

function postImages(item) {
  const media = Array.isArray(item.media) ? item.media : [];
  const images = [];
  const seen = new Set();
  media.forEach((entry) => {
    if (!entry || typeof entry !== 'object' || isVideoMedia(entry)) return;
    const url = textOf(entry.image && entry.image.uri)
      || textOf(entry.photo_image && entry.photo_image.uri)
      || textOf(entry.thumbnail);
    if (!url) return;
    const key = String(entry.id || url.split('?')[0] || '');
    if (!key || seen.has(key)) return;
    seen.add(key);
    images.push(url);
  });
  return images;
}

function videoFromMedia(entry) {
  if (!entry || typeof entry !== 'object' || !isVideoMedia(entry)) return null;
  const poster = textOf(entry.thumbnailImage && entry.thumbnailImage.uri)
    || textOf(entry.thumbnail)
    || textOf(entry.image && entry.image.uri);
  let watchUrl = '';
  for (const key of ['permalink_url', 'url']) {
    const candidate = entry[key];
    if (typeof candidate === 'string' && candidate.includes('facebook.com')) {
      watchUrl = candidate;
      break;
    }
  }
  if (!poster && !watchUrl) return null;
  const legacy = entry.videoDeliveryLegacyFields;
  const playback = legacy && typeof legacy.browser_native_sd_url === 'string'
    ? legacy.browser_native_sd_url
    : '';
  return {
    poster,
    src: playback,
    url: watchUrl,
    duration: Number(entry.playable_duration_in_ms) || 0,
    width: Number(entry.width) || 0,
    height: Number(entry.height) || 0,
  };
}

function postVideos(item) {
  const videos = [];
  (Array.isArray(item.media) ? item.media : []).forEach((entry) => {
    const video = videoFromMedia(entry);
    if (video) videos.push(video);
  });
  if (videos.length) return videos;
  const url = textOf(item.url);
  const pageVideo = /facebook\.com\/(?:reel\/|watch\/|[^/?#]+\/videos\/)/.test(url);
  if (pageVideo || item.isVideo) {
    videos.push({ poster: '', src: '', url, duration: 0, width: 0, height: 0 });
  }
  return videos;
}

function cacheIsFresh(cache, now = Date.now()) {
  if (!cache || !Array.isArray(cache.posts) || !cache.posts.length) return false;
  const first = cache.posts[0];
  if (Number(cache.shape || 0) < 3 || !first || !Object.prototype.hasOwnProperty.call(first, 'images')) return false;
  const fetched = Date.parse(cache.fetchedAt || '');
  return Number.isFinite(fetched) && now - fetched < CACHE_MS;
}

function sharedCard(item) {
  const shared = item.sharedPost;
  if (!shared || typeof shared !== 'object' || !Object.keys(shared).length) return null;
  const user = shared.user && typeof shared.user === 'object' ? shared.user : {};
  const page = shared.pageName;
  let author = textOf(user.name);
  let avatar = textOf(user.profilePic);
  if (!author && page && typeof page === 'object') author = textOf(page.name);
  else if (!author && typeof page === 'string') author = page;
  if (!avatar && page && typeof page === 'object') avatar = textOf(page.profilePic);

  const videos = [];
  const images = [];
  const seen = new Set();
  (Array.isArray(shared.media) ? shared.media : []).forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    const video = videoFromMedia(entry);
    if (video) {
      videos.push(video);
      return;
    }
    const url = textOf(entry.image && entry.image.uri) || textOf(entry.thumbnail);
    if (!url || seen.has(url)) return;
    seen.add(url);
    images.push(url);
  });

  const sharedUrl = textOf(shared.url);
  if (!videos.length && shared.isVideo && sharedUrl) {
    videos.push({ poster: '', src: '', url: sharedUrl, duration: 0, width: 0, height: 0 });
  } else if (sharedUrl && videos.length && !videos[0].url) {
    videos[0].url = sharedUrl;
  }

  const text = textOf(shared.text).trim();
  if (!author && !text && !videos.length && !images.length) return null;
  return {
    author: author || 'Facebook',
    avatar,
    time: textOf(shared.time),
    text: clip(text, 900),
    videos,
    images,
  };
}

function normalizeItem(item) {
  const text = textOf(item.text).trim();
  let url = '';
  for (const key of ['url', 'topLevelUrl', 'facebookUrl']) {
    if (typeof item[key] === 'string' && item[key]) {
      url = item[key];
      break;
    }
  }
  if (!text && !url) return null;

  const lines = text.split(/\r\n|\n|\r/).map((line) => line.trim()).filter(Boolean);
  const title = lines[0] || 'Ormoc News update';
  const body = lines.slice(1).join('\n').trim() || text;
  let author = 'Ormoc News and Updates';
  if (item.user && typeof item.user.name === 'string' && item.user.name) author = item.user.name;
  else if (typeof item.pageName === 'string' && item.pageName) author = item.pageName;
  const avatar = item.user && typeof item.user.profilePic === 'string' ? item.user.profilePic : '';
  let id = String(item.postId || item.facebookId || '');
  if (!id) id = crypto.createHash('sha1').update(url + title).digest('hex').slice(0, 16);
  let time = '';
  if (typeof item.time === 'string' && item.time) time = item.time;
  else if (Number.isFinite(Number(item.timestamp))) time = new Date(Number(item.timestamp) * 1000).toISOString();

  const images = postImages(item);
  const videos = postVideos(item);
  const shared = sharedCard(item);
  return {
    id: `fb-${id}`,
    type: postType(text),
    title: clip(title, 88),
    body: clip(body, 1800),
    author,
    avatar,
    place: 'Ormoc',
    time,
    image: images[0] || (videos[0] && videos[0].poster) || (shared && shared.videos[0] && shared.videos[0].poster) || '',
    images,
    videos,
    shared,
    likes: Number(item.likes) || 0,
    comments: Number(item.comments) || 0,
    shares: Number(item.shares) || 0,
    url,
  };
}

function normalizeList(items) {
  const posts = [];
  const seen = new Set();
  items.forEach((item) => {
    if (!item || typeof item !== 'object' || item.error) return;
    const post = normalizeItem(item);
    if (!post || seen.has(post.id)) return;
    seen.add(post.id);
    posts.push(post);
  });
  return posts;
}

function payloadFromItems(items, fetchedAt) {
  return {
    ok: true,
    source: PAGE_URL,
    fetchedAt,
    shape: 3,
    posts: normalizeList(items),
  };
}

async function fetchFromApify(token) {
  const endpoint = 'https://api.apify.com/v2/acts/apify~facebook-posts-scraper/run-sync-get-dataset-items?timeout=50&maxTotalChargeUsd=0.40';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      startUrls: [{ url: PAGE_URL }],
      resultsLimit: 40,
      onlyPostsNewerThan: '2 days',
    }),
    signal: AbortSignal.timeout(55000),
  });
  const raw = await response.text();
  return { code: response.status, raw };
}

function isLocalAddress(remote) {
  const value = String(remote || '');
  return value === '127.0.0.1' || value === '::1' || value.endsWith('127.0.0.1');
}

async function buildResponse({ refresh, remote }) {
  const dir = storageDir();
  const cacheFile = dir ? path.join(dir, 'facebook-posts.json') : '';
  const rawFile = dir ? path.join(dir, 'apify-facebook-raw.json') : '';
  let cache = readJson(cacheFile);

  if (refresh && !isLocalAddress(remote)) {
    return {
      status: 403,
      body: { ok: false, error: 'Refresh is only available on this computer.', posts: (cache && cache.posts) || [] },
    };
  }

  if (!refresh && cache && Array.isArray(cache.posts) && cache.posts.length && rawFile) {
    const first = cache.posts[0];
    const staleShape = Number(cache.shape || 0) < 3 || !first || !Object.prototype.hasOwnProperty.call(first, 'images');
    if (staleShape) {
      const raw = readJson(rawFile);
      if (Array.isArray(raw)) {
        const rebuilt = payloadFromItems(raw, cache.fetchedAt || new Date().toISOString());
        if (rebuilt.posts.length) {
          writeJson(cacheFile, rebuilt);
          cache = rebuilt;
        }
      }
    }
  }

  if (!refresh && cacheIsFresh(cache)) {
    return { status: 200, body: cache };
  }

  const token = apifyToken();
  if (!token) {
    return {
      status: 500,
      body: { ok: false, error: 'Apify token is missing on the server.', posts: (cache && cache.posts) || [] },
    };
  }

  let fetched;
  try {
    fetched = await fetchFromApify(token);
  } catch (error) {
    const message = error && error.name === 'TimeoutError' ? 'Facebook refresh timed out.' : 'Facebook refresh failed.';
    if (cache && Array.isArray(cache.posts) && cache.posts.length) {
      return { status: 200, body: { ...cache, ok: false, error: message } };
    }
    return { status: 502, body: { ok: false, error: message, posts: [] } };
  }

  let decoded = null;
  try {
    decoded = JSON.parse(fetched.raw);
  } catch (_) {
    decoded = null;
  }

  if (fetched.code < 200 || fetched.code >= 300 || !decoded || typeof decoded !== 'object') {
    const message = decoded && decoded.error && decoded.error.message
      ? String(decoded.error.message)
      : 'Facebook refresh failed.';
    if (cache && Array.isArray(cache.posts) && cache.posts.length) {
      return { status: 200, body: { ...cache, ok: false, error: message } };
    }
    return { status: 502, body: { ok: false, error: message, posts: [] } };
  }

  if (!Array.isArray(decoded)) {
    const message = decoded.error && decoded.error.message
      ? String(decoded.error.message)
      : 'Facebook refresh returned no posts.';
    if (cache && Array.isArray(cache.posts) && cache.posts.length) {
      return { status: 200, body: { ...cache, error: message } };
    }
    return { status: 502, body: { ok: false, error: message, posts: [] } };
  }

  if (rawFile) writeJson(rawFile, decoded);
  const payload = payloadFromItems(decoded, new Date().toISOString());
  if (!payload.posts.length) {
    if (cache && Array.isArray(cache.posts) && cache.posts.length) {
      return { status: 200, body: { ...cache, error: 'Facebook refresh returned no posts.' } };
    }
    return { status: 502, body: { ok: false, error: 'Facebook refresh returned no posts.', posts: [] } };
  }
  if (cacheFile) writeJson(cacheFile, payload);
  return { status: 200, body: payload };
}

function send(res, result) {
  const body = keepRecent(result.body);
  res.statusCode = result.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function handler(req, res) {
  const query = req.query || {};
  let refresh = query.refresh === '1';
  if (!refresh && req.url) {
    try {
      refresh = new URL(req.url, 'http://localhost').searchParams.get('refresh') === '1';
    } catch (_) {
      refresh = false;
    }
  }
  const forwarded = req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
  const remote = String(forwarded || req.socket?.remoteAddress || '').split(',')[0].trim();
  try {
    send(res, await buildResponse({ refresh, remote }));
  } catch (_) {
    send(res, { status: 500, body: { ok: false, error: 'Could not load OrmocNU posts.', posts: [] } });
  }
}

module.exports = handler;
module.exports.config = { maxDuration: 60 };

if (require.main === module) {
  const params = new URLSearchParams(process.argv[2] || '');
  buildResponse({ refresh: params.get('refresh') === '1', remote: '127.0.0.1' })
    .then((result) => {
      process.stdout.write(JSON.stringify(keepRecent(result.body)));
    })
    .catch(() => {
      process.stdout.write(JSON.stringify({ ok: false, error: 'Could not load OrmocNU posts.', posts: [] }));
    });
}
