// lib/mediaUrls.js
// Photos, videos and documents live in private storage buckets. The database keeps the
// plain storage address of each file (the "/object/public/<bucket>/<path>" form), which
// no longer opens on its own. On the way out of the API every such address is swapped
// for a time-limited signed link, and on the way in any signed link a client sends back
// is turned into the plain address again, so a link that expires is never stored.

const supabase = require('./supabase');

const PRIVATE_BUCKETS = ['patrol-media', 'documents', 'incident-reports', 'log-photos'];
const SIGNED_URL_SECONDS = 12 * 60 * 60;      // how long a link works for
const CACHE_MS = 6 * 60 * 60 * 1000;          // reuse a link for 6h, so at least 6h of life remain
const CACHE_MAX = 20000;

const BASE = `${String(process.env.SUPABASE_URL || '').replace(/\/+$/, '')}/storage/v1/object`;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BUCKET_ALT = PRIVATE_BUCKETS.map(esc).join('|');
const publicRe = () => new RegExp(`${esc(BASE)}/public/(${BUCKET_ALT})/([^"\\\\\\s?#]+)`, 'g');
const signedRe = () => new RegExp(`${esc(BASE)}/sign/(${BUCKET_ALT})/([^"\\\\\\s?#]+)\\?[^"\\\\\\s#]*`, 'g');

const cache = new Map(); // "bucket/path" -> { url, at }

function decodePath(p) {
  try { return decodeURIComponent(p); } catch { return p; }
}

// The plain storage address for a file held in the documents bucket.
function documentAddress(storagePath) {
  if (!storagePath || typeof storagePath !== 'string') return storagePath;
  if (/^(https?:|data:)/i.test(storagePath)) return storagePath;
  return `${BASE}/public/documents/${storagePath.split('/').map(encodeURIComponent).join('/')}`;
}

// Signed link -> plain address, anywhere inside a JSON-safe value.
function toPlainAddresses(value) {
  if (value === null || value === undefined) return value;
  let text;
  try { text = JSON.stringify(value); } catch { return value; }
  if (!text || !text.includes('/storage/v1/object/sign/')) return value;
  return JSON.parse(text.replace(signedRe(), (m, bucket, path) => `${BASE}/public/${bucket}/${path}`));
}

async function signMany(bucket, paths) {
  const out = new Map();
  const need = [];
  const now = Date.now();
  for (const p of paths) {
    const hit = cache.get(`${bucket}/${p}`);
    if (hit && now - hit.at < CACHE_MS) out.set(p, hit.url); else need.push(p);
  }
  for (let i = 0; i < need.length; i += 500) {
    const batch = need.slice(i, i + 500);
    const { data, error } = await supabase.storage.from(bucket).createSignedUrls(batch, SIGNED_URL_SECONDS);
    if (error || !Array.isArray(data)) continue;
    data.forEach((row, idx) => {
      if (!row || row.error || !row.signedUrl) return;
      const url = row.signedUrl.startsWith('http') ? row.signedUrl : `${BASE.replace(/\/object$/, '')}${row.signedUrl}`;
      const p = batch[idx];
      out.set(p, url);
      if (cache.size >= CACHE_MAX) cache.clear();
      cache.set(`${bucket}/${p}`, { url, at: now });
    });
  }
  return out;
}

// Returns the JSON text of `value` with every plain address replaced by a signed link,
// or null when there is nothing to replace.
async function signedJson(value) {
  let text;
  try { text = JSON.stringify(value); } catch { return null; }
  if (!text || !text.includes('/storage/v1/object/public/')) return null;

  const wanted = {}; // bucket -> Set of decoded paths
  let m;
  const re = publicRe();
  while ((m = re.exec(text)) !== null) {
    (wanted[m[1]] = wanted[m[1]] || new Set()).add(decodePath(m[2]));
  }
  const buckets = Object.keys(wanted);
  if (!buckets.length) return null;

  const signed = {};
  await Promise.all(buckets.map(async b => { signed[b] = await signMany(b, [...wanted[b]]); }));

  return text.replace(publicRe(), (whole, bucket, path) => {
    const url = signed[bucket] && signed[bucket].get(decodePath(path));
    return url || whole;
  });
}

// A link the server itself can download from, for a stored plain address.
async function downloadableUrl(url) {
  if (typeof url !== 'string') return url;
  const m = publicRe().exec(url);
  if (!m) return url;
  const path = decodePath(m[2]);
  const signed = await signMany(m[1], [path]);
  return signed.get(path) || url;
}

// Express middleware: plain addresses in, signed links out.
function mediaUrlMiddleware(req, res, next) {
  try {
    if (req.body && typeof req.body === 'object') req.body = toPlainAddresses(req.body);
  } catch {}
  const sendJson = res.json.bind(res);
  res.json = body => {
    signedJson(body)
      .then(text => {
        if (text === null) return sendJson(body);
        res.set('Content-Type', 'application/json; charset=utf-8');
        res.send(text);
      })
      .catch(err => {
        console.error('Media link signing failed:', err.message);
        sendJson(body);
      });
    return res;
  };
  next();
}

module.exports = { mediaUrlMiddleware, documentAddress, downloadableUrl, toPlainAddresses, signedJson };
