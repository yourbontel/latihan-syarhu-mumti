import pg from 'pg';
import { randomUUID, randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export const emptyProgress = () => ({ version: 1, sessions: [], wrongIds: [], drafts: [] });
export const DEFAULT_DRIVE_QUIZ_URL = 'https://drive.google.com/uc?export=download&id=1e8EHq1JCkHtjoqqU30gcqiGKLCgLxCMf';
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{10,80}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATIC_AUDIO_ALLOWLIST = new Set([
  '1F5QA2SmdwodLBAowMb9FTm3DzvRnUf8t',
  '1N4Sgr2YQm8nwnJ2QirbgBw7OSIgi8QFP',
  '1YFpJdP0I24ntl0ICNP1oV5HsAQ3Mt3pn',
  '19Chu3sbZm_MSGxQVLGV078qLKgGYdofY',
  '1n2y1amApAIlGVjY7ivoacvEoOdZ4qH-L',
  '1RGxOt_Ni65ulAsu0F1KGJF9U1UXfvinX',
]);
const KITAB_PAGE_KEY_RE = /^j\d{1,3}-p\d{1,4}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const RANGE_HEADER_RE = /^bytes=(?:\d{1,12}-\d{0,12}|\d{0,12}-\d{1,12})$/i;
const VALID_QUESTION_TYPES = new Set(['mcq_text', 'mcq_audio', 'essay', 'audio_response']);
const MAX_BODY_BYTES = 262144; // 256 KB
const MAX_AUDIO_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/x-m4a',
  'audio/aac',
]);
const DRIVE_QUIZ_TTL_MS = 300000;
const DRIVE_MISS_REFRESH_MS = 60000;
const SESSION_PRUNE_INTERVAL_MS = 600000;

// Auth rate-limiting & scrypt concurrency protection
const AUTH_IP_WINDOW_MS = 60000;
const AUTH_IP_MAX_REQUESTS = 20;
const AUTH_REG_WINDOW_MS = 900000; // 15 minutes
const AUTH_REG_MAX_REQUESTS = 6;
const AUTH_FAIL_WINDOW_MS = 900000; // 15 minutes
const AUTH_FAIL_MAX_ATTEMPTS = 8;
const MAX_RATE_BUCKETS = 5000;
const MAX_CONCURRENT_SCRYPT = 6;

const authIpBuckets = new Map();
const authRegisterBuckets = new Map();
const authFailBuckets = new Map();
let activeScryptCount = 0;

const driveQuizCache = new Map();
let pool, ready;
let lastSessionPruneAt = 0;

const hash = (s) => createHash('sha256').update(s).digest('hex');
const fail = (message, status = 400, extra = {}) => {
  throw Object.assign(new Error(message), { status, ...extra });
};
const safeUser = ({ id, name, email, role }) => ({ id, name, email, role });

export function resetAuthRateLimits() {
  authIpBuckets.clear();
  authRegisterBuckets.clear();
  authFailBuckets.clear();
}

function getClientIp(req) {
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim().slice(0, 64);
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return String(req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function pruneBucketMap(map, now) {
  if (map.size < MAX_RATE_BUCKETS) return;
  for (const [k, entry] of map) {
    if (now >= entry.resetAt) map.delete(k);
  }
  if (map.size >= MAX_RATE_BUCKETS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
}

function checkRateBucket(map, key, maxCount, windowMs, errorMessage) {
  const now = Date.now();
  const existing = map.get(key);
  if (!existing || now >= existing.resetAt) {
    pruneBucketMap(map, now);
    map.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  if (existing.count >= maxCount) {
    const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    fail(errorMessage, 429, { retryAfter });
  }
  existing.count += 1;
}

function peekRateBucketBlocked(map, key, maxCount) {
  const now = Date.now();
  const existing = map.get(key);
  if (!existing) return 0;
  if (now >= existing.resetAt) {
    map.delete(key);
    return 0;
  }
  if (existing.count >= maxCount) {
    return Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  }
  return 0;
}

async function runScryptBounded(password, salt) {
  if (activeScryptCount >= MAX_CONCURRENT_SCRYPT) {
    fail('Server sedang sibuk memproses autentikasi. Silakan coba sesaat lagi.', 429, { retryAfter: 3 });
  }
  activeScryptCount += 1;
  try {
    return await scryptAsync(password, salt, 64);
  } finally {
    activeScryptCount -= 1;
  }
}

export function normalizePgConnectionString(connectionString) {
  if (!connectionString) return connectionString;
  try {
    const parsed = new URL(connectionString);
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    const useLibpqCompat = (parsed.searchParams.get('uselibpqcompat') || '').toLowerCase() === 'true';
    if (!useLibpqCompat && ['prefer', 'require', 'verify-ca'].includes(sslMode)) {
      parsed.searchParams.set('sslmode', 'verify-full');
      return parsed.toString();
    }
  } catch {
    return connectionString;
  }
  return connectionString;
}

function getDriveQuizUrl() {
  return (process.env.DRIVE_QUIZ_H25_26_URL || '').trim() || DEFAULT_DRIVE_QUIZ_URL;
}

function isAllowedOrigin(req) {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') return false;

  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (req.headers.origin) {
    if (!expectedHost) return false;
    try {
      return new URL(req.headers.origin).host === expectedHost;
    } catch {
      return false;
    }
  }

  if (req.headers.referer) {
    if (!expectedHost) return false;
    try {
      return new URL(req.headers.referer).host === expectedHost;
    } catch {
      return false;
    }
  }

  return true;
}

async function loadDriveQuizPayload(quizUrl, { force = false } = {}) {
  const now = Date.now();
  const cached = driveQuizCache.get(quizUrl);
  if (!force && cached && now - cached.fetchedAt < DRIVE_QUIZ_TTL_MS) {
    return cached;
  }
  let upstream;
  try {
    upstream = await fetch(quizUrl, {
      redirect: 'follow',
      headers: { Accept: 'application/json, */*' },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    if (!force && cached) return cached;
    fail('Gagal menghubungi Google Drive untuk memuat soal.', 502);
  }
  if (!upstream.ok) {
    if (!force && cached) return cached;
    fail('Gagal mengambil data soal dari Google Drive.', 502);
  }
  let parsed;
  try {
    parsed = JSON.parse(await upstream.text());
  } catch {
    if (!force && cached) return cached;
    fail('Format JSON soal dari Google Drive tidak valid.', 502);
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !parsed.section ||
    typeof parsed.section.id !== 'string' ||
    !Array.isArray(parsed.questions) ||
    parsed.questions.length === 0 ||
    parsed.questions.some((q) => !q || typeof q.id !== 'string' || typeof q.topic !== 'string')
  ) {
    if (!force && cached) return cached;
    fail('Struktur data soal dari Google Drive tidak valid.', 502);
  }
  const audioIds = new Set();
  for (const question of parsed.questions) {
    if (typeof question.audioDriveId === 'string' && DRIVE_ID_RE.test(question.audioDriveId)) {
      audioIds.add(question.audioDriveId);
    }
  }
  const entry = {
    data: parsed,
    rawJson: JSON.stringify(parsed),
    audioIds,
    fetchedAt: now,
  };
  driveQuizCache.set(quizUrl, entry);
  return entry;
}

async function handleDriveQuiz(req, res, send) {
  if (!['GET', 'HEAD'].includes(req.method)) return send({ error: 'Metode tidak diizinkan.' }, 405);
  const entry = await loadDriveQuizPayload(getDriveQuizUrl());
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
  res.statusCode = 200;
  if (req.method === 'HEAD') return res.end();
  res.end(entry.rawJson);
}

function waitForDrainOrClose(res) {
  return new Promise((resolve) => {
    if (res.destroyed || res.writableEnded) return resolve();
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
  });
}

async function handleDriveAudio(req, res, send, parsedUrl) {
  if (!['GET', 'HEAD'].includes(req.method)) return send({ error: 'Metode tidak diizinkan.' }, 405);
  const id = parsedUrl.searchParams.get('id') || '';
  if (!DRIVE_ID_RE.test(id)) return send({ error: 'Parameter id audio tidak valid.' }, 400);

  const headers = {};
  if (typeof req.headers.range === 'string' && req.headers.range.trim() !== '') {
    const trimmedRange = req.headers.range.trim();
    if (!RANGE_HEADER_RE.test(trimmedRange)) {
      return send({ error: 'Header Range audio tidak valid (hanya rentang tunggal yang didukung).' }, 416);
    }
    headers.Range = trimmedRange;
  }

  if (!STATIC_AUDIO_ALLOWLIST.has(id)) {
    const quizUrl = getDriveQuizUrl();
    let quiz = await loadDriveQuizPayload(quizUrl);
    if (!quiz.audioIds.has(id) && Date.now() - quiz.fetchedAt > DRIVE_MISS_REFRESH_MS) {
      quiz = await loadDriveQuizPayload(quizUrl, { force: true });
    }
    if (!quiz.audioIds.has(id)) {
      return send({ error: 'ID audio tidak terdaftar pada modul kuis.' }, 403);
    }
  }

  const audioUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
  let upstream;
  try {
    upstream = await fetch(audioUrl, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    fail('Gagal menghubungi Google Drive untuk memuat audio.', 502);
  }

  if (!upstream.ok && upstream.status !== 206) {
    await upstream.body?.cancel?.();
    return send({ error: 'Audio tidak tersedia dari Google Drive.' }, upstream.status === 404 ? 404 : 502);
  }

  const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();
  if (upstreamType.startsWith('text/html') || upstreamType.startsWith('multipart/byteranges')) {
    await upstream.body?.cancel?.();
    return send({ error: 'Respons audio dari Google Drive tidak valid.' }, 502);
  }

  res.statusCode = upstream.status;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
  const contentLength = upstream.headers.get('content-length');
  if (contentLength) res.setHeader('Content-Length', contentLength);
  const contentRange = upstream.headers.get('content-range');
  if (contentRange) res.setHeader('Content-Range', contentRange);
  const etag = upstream.headers.get('etag');
  if (etag) res.setHeader('ETag', etag);

  if (req.method === 'HEAD' || !upstream.body) {
    await upstream.body?.cancel?.();
    res.end();
    return;
  }

  const reader = upstream.body.getReader();
  const onClose = () => { reader.cancel().catch(() => {}); };
  res.once('close', onClose);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done || res.destroyed) break;
      if (!res.write(Buffer.from(value))) {
        await waitForDrainOrClose(res);
      }
    }
  } finally {
    res.off('close', onClose);
    if (!res.writableEnded) res.end();
  }
}

export async function ensureDatabaseSchema(dbPool, { force = false } = {}) {
  if (!force) {
    const check = await dbPool.query(
      "SELECT to_regclass('public.mumti_users') AS u, to_regclass('public.mumti_auth_sessions') AS s, to_regclass('public.mumti_progress') AS p, to_regclass('public.mumti_kitab_annotations') AS k, to_regclass('public.mumti_audio_answers') AS a"
    );
    const row = check.rows[0];
    if (row?.u && row?.s && row?.p && row?.k && row?.a) return;
  }
  await dbPool.query(`CREATE TABLE IF NOT EXISTS mumti_users (id UUID PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'participant')`);
  await dbPool.query(`CREATE TABLE IF NOT EXISTS mumti_auth_sessions (token_hash TEXT PRIMARY KEY, user_id UUID NOT NULL REFERENCES mumti_users(id) ON DELETE CASCADE, expires_at TIMESTAMPTZ NOT NULL)`);
  await dbPool.query(`CREATE INDEX IF NOT EXISTS mumti_auth_sessions_expires_idx ON mumti_auth_sessions (expires_at)`);
  await dbPool.query(`CREATE TABLE IF NOT EXISTS mumti_progress (user_id UUID PRIMARY KEY REFERENCES mumti_users(id) ON DELETE CASCADE, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await dbPool.query(`CREATE TABLE IF NOT EXISTS mumti_kitab_annotations (user_id UUID NOT NULL REFERENCES mumti_users(id) ON DELETE CASCADE, page_key TEXT NOT NULL, strokes JSONB NOT NULL DEFAULT '[]'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (user_id, page_key))`);
  await dbPool.query(`CREATE TABLE IF NOT EXISTS mumti_audio_answers (id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES mumti_users(id) ON DELETE CASCADE, question_id TEXT NOT NULL, mime_type TEXT NOT NULL, duration_ms INTEGER NOT NULL DEFAULT 0, bytes BYTEA NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await dbPool.query(`CREATE INDEX IF NOT EXISTS mumti_audio_answers_user_q_idx ON mumti_audio_answers (user_id, question_id, created_at DESC)`);
}

async function database() {
  const rawConnectionString = process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!rawConnectionString) fail('Database belum dikonfigurasi. Isi DATABASE_URL pada server.', 503);
  const connectionString = normalizePgConnectionString(rawConnectionString);
  pool ||= new pg.Pool({ connectionString, max: 3, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000 });
  ready ||= ensureDatabaseSchema(pool).catch((e) => { ready = undefined; throw e; });
  await ready;
  return pool;
}

function pruneExpiredSessions(db) {
  const now = Date.now();
  if (now - lastSessionPruneAt < SESSION_PRUNE_INTERVAL_MS) return;
  lastSessionPruneAt = now;
  db.query('DELETE FROM mumti_auth_sessions WHERE expires_at <= NOW()').catch((err) => {
    console.error('[mumti-api] session cleanup failed:', err?.message || err);
  });
}

async function readAudioBody(req) {
  const rawContentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const mimeType = ALLOWED_AUDIO_MIME_TYPES.has(rawContentType) ? rawContentType : '';
  if (!mimeType) {
    fail('Format audio tidak didukung. Gunakan rekaman WebM, MP4/M4A, OGG, MP3, atau WAV.', 415);
  }
  let buffer;
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > MAX_AUDIO_BYTES) fail('Rekaman suara melebihi batas maksimal 2 MB.', 413);
    buffer = req.body;
  } else if (req.body instanceof Uint8Array) {
    if (req.body.byteLength > MAX_AUDIO_BYTES) fail('Rekaman suara melebihi batas maksimal 2 MB.', 413);
    buffer = Buffer.from(req.body);
  } else {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_AUDIO_BYTES) fail('Rekaman suara melebihi batas maksimal 2 MB.', 413);
      chunks.push(buf);
    }
    buffer = Buffer.concat(chunks, total);
  }
  if (!buffer.length) fail('Rekaman suara kosong. Silakan rekam ulang.', 400);
  return { buffer, mimeType };
}

function parseByteRange(rangeHeader, totalLength) {
  if (!rangeHeader || typeof rangeHeader !== 'string' || !RANGE_HEADER_RE.test(rangeHeader.trim())) {
    return null;
  }
  const spec = rangeHeader.trim().slice('bytes='.length);
  const [rawStart, rawEnd] = spec.split('-');
  if (!rawStart && !rawEnd) return null;
  let start;
  let end;
  if (!rawStart) {
    const suffixLen = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, totalLength - suffixLen);
    end = totalLength - 1;
  } else {
    start = Number.parseInt(rawStart, 10);
    end = rawEnd ? Number.parseInt(rawEnd, 10) : totalLength - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalLength || end < start) {
    return { invalid: true };
  }
  return { start, end: Math.min(end, totalLength - 1) };
}

async function readBody(req) {
  let parsed;
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body) > MAX_BODY_BYTES) fail('Data terlalu besar.', 413);
      try { parsed = JSON.parse(req.body || '{}'); } catch { fail('Data tidak valid.'); }
    } else {
      parsed = req.body;
    }
  } else {
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (Buffer.byteLength(text) > MAX_BODY_BYTES) fail('Data terlalu besar.', 413);
    }
    try { parsed = JSON.parse(text || '{}'); } catch { fail('Data tidak valid.'); }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('Data tidak valid.');
  return parsed;
}

export function validateKitabStrokes(strokes) {
  if (!Array.isArray(strokes)) fail('Format coretan tidak valid.');
  if (strokes.length > 500) fail('Jumlah coretan pada satu halaman melebihi batas (maks. 500 goresan).');
  const round4 = (n) => Math.round(n * 10000) / 10000;
  return strokes.map((s) => {
    if (!s || typeof s !== 'object') fail('Data goresan tidak valid.');
    const id = typeof s.id === 'string' ? s.id.trim() : '';
    if (!id || id.length > 64) fail('ID goresan tidak valid.');
    if (s.tool !== 'pen' && s.tool !== 'highlighter') fail('Jenis alat coret tidak valid.');
    if (typeof s.color !== 'string' || !HEX_COLOR_RE.test(s.color)) fail('Warna coretan tidak valid.');
    if (typeof s.size !== 'number' || !Number.isFinite(s.size) || s.size < 0.5 || s.size > 48) {
      fail('Ukuran pena tidak valid.');
    }
    const opacity = s.opacity === undefined ? (s.tool === 'highlighter' ? 0.36 : 1) : s.opacity;
    if (typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0.05 || opacity > 1) {
      fail('Transparansi coretan tidak valid.');
    }
    if (!Array.isArray(s.points) || s.points.length === 0 || s.points.length > 3000) {
      fail('Titik goresan tidak valid.');
    }
    const points = s.points.map((pt) => {
      if (!Array.isArray(pt) || pt.length < 2 || pt.length > 3) fail('Koordinat titik tidak valid.');
      const [x, y, p] = pt;
      if (
        typeof x !== 'number' ||
        typeof y !== 'number' ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < -0.05 ||
        x > 1.05 ||
        y < -0.05 ||
        y > 1.05
      ) {
        fail('Koordinat titik di luar batas halaman.');
      }
      if (p !== undefined) {
        if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) {
          fail('Nilai tekanan stylus tidak valid.');
        }
        return [round4(x), round4(y), Math.round(p * 1000) / 1000];
      }
      return [round4(x), round4(y)];
    });
    return { id, tool: s.tool, color: s.color, size: Math.round(s.size * 10) / 10, opacity: Math.round(opacity * 100) / 100, points };
  });
}

function sanitizeAnswerValue(val, errorMsg) {
  if (val === null || val === undefined) return null;
  if (Number.isInteger(val) && val >= 0 && val <= 50) return val;
  if (typeof val === 'string' && val.length <= 6000) return val;
  fail(errorMsg);
}

const DRAFT_QUESTION_STRING_LIMITS = [
  ['section', 120],
  ['topic', 120],
  ['title', 200],
  ['chapter', 200],
  ['prompt', 3000],
  ['arabic', 3000],
  ['audioScript', 3000],
  ['audioFileName', 200],
  ['audioDriveId', 120],
  ['explanation', 4000],
  ['modelAnswer', 6000],
];

function sanitizeDraftQuestion(q) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) fail('Sesi latihan tidak valid.');
  if (typeof q.id !== 'string' || !q.id.trim() || q.id.length > 120) fail('Sesi latihan tidak valid.');
  const clean = { id: q.id };
  if (q.type !== undefined) {
    if (typeof q.type !== 'string' || !VALID_QUESTION_TYPES.has(q.type)) fail('Sesi latihan tidak valid.');
    clean.type = q.type;
  }
  for (const [key, maxLen] of DRAFT_QUESTION_STRING_LIMITS) {
    if (q[key] !== undefined) {
      if (q[key] === null) {
        clean[key] = null;
      } else if (typeof q[key] === 'string' && q[key].length <= maxLen) {
        clean[key] = q[key];
      } else {
        fail('Sesi latihan tidak valid.');
      }
    }
  }
  for (const arrKey of ['options', 'optionTranscripts']) {
    if (q[arrKey] !== undefined) {
      if (
        !Array.isArray(q[arrKey]) ||
        q[arrKey].length > 20 ||
        q[arrKey].some((opt) => typeof opt !== 'string' || opt.length > 2000)
      ) {
        fail('Sesi latihan tidak valid.');
      }
      clean[arrKey] = [...q[arrKey]];
    }
  }
  if (q.answer !== undefined) {
    if (q.answer !== null && (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 50)) {
      fail('Sesi latihan tidak valid.');
    }
    clean.answer = q.answer;
  }
  return clean;
}

function sanitizeDraftPayload(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.sectionId !== 'string' ||
    !value.sectionId.trim() ||
    value.sectionId.length > 120 ||
    typeof value.topic !== 'string' ||
    !value.topic.trim() ||
    value.topic.length > 120 ||
    !Array.isArray(value.questions) ||
    !value.questions.length ||
    value.questions.length > 200 ||
    !Array.isArray(value.answers) ||
    value.answers.length > 200 ||
    !Number.isInteger(value.index) ||
    value.index < 0 ||
    value.index >= value.questions.length
  ) {
    fail('Sesi latihan tidak valid.');
  }
  const clean = {
    sectionId: value.sectionId,
    topic: value.topic,
    questions: value.questions.map(sanitizeDraftQuestion),
    index: value.index,
    answers: value.answers.map((ans) => sanitizeAnswerValue(ans, 'Sesi latihan tidak valid.')),
  };
  if (value.selections !== undefined) {
    if (!Array.isArray(value.selections) || value.selections.length > 200) fail('Sesi latihan tidak valid.');
    clean.selections = value.selections.map((sel) => sanitizeAnswerValue(sel, 'Sesi latihan tidak valid.'));
  }
  if (value.selected !== undefined) {
    clean.selected = sanitizeAnswerValue(value.selected, 'Sesi latihan tidak valid.');
  }
  if (value.submitted !== undefined) {
    if (typeof value.submitted !== 'boolean') fail('Sesi latihan tidak valid.');
    clean.submitted = value.submitted;
  }
  if (value.editing !== undefined) {
    if (typeof value.editing !== 'boolean') fail('Sesi latihan tidak valid.');
    clean.editing = value.editing;
  }
  return clean;
}

function sanitizeSessionItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) fail('Hasil latihan tidak valid.');
  if (typeof item.id !== 'string' || !item.id.trim() || item.id.length > 120) fail('Hasil latihan tidak valid.');
  const clean = { id: item.id };
  if (item.type !== undefined) {
    if (typeof item.type !== 'string' || !VALID_QUESTION_TYPES.has(item.type)) fail('Hasil latihan tidak valid.');
    clean.type = item.type;
  }
  if (item.selected !== undefined) {
    clean.selected = sanitizeAnswerValue(item.selected, 'Hasil latihan tidak valid.');
  }
  if (item.correct !== undefined) {
    if (item.correct !== null && typeof item.correct !== 'boolean') fail('Hasil latihan tidak valid.');
    clean.correct = item.correct;
  }
  return clean;
}

function sanitizeSessionPayload(value) {
  const validId =
    (typeof value?.id === 'string' && value.id.trim().length > 0 && value.id.length <= 120) ||
    (Number.isSafeInteger(value?.id) && value.id > 0);
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !validId ||
    typeof value.section !== 'string' ||
    !value.section.trim() ||
    value.section.length > 120 ||
    typeof value.topic !== 'string' ||
    !value.topic.trim() ||
    value.topic.length > 120 ||
    !Array.isArray(value.wrongIds) ||
    value.wrongIds.length > 200 ||
    value.wrongIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > 120) ||
    !Number.isInteger(value.total) ||
    !Number.isInteger(value.correct) ||
    value.total < 1 ||
    value.total > 500 ||
    value.correct < 0 ||
    value.correct > value.total ||
    (value.date !== undefined && (typeof value.date !== 'string' || value.date.length > 64)) ||
    (value.updatedAt !== undefined && (typeof value.updatedAt !== 'string' || value.updatedAt.length > 64)) ||
    (value.mcqTotal !== undefined && (!Number.isInteger(value.mcqTotal) || value.mcqTotal < 0 || value.mcqTotal > 500)) ||
    (value.essayTotal !== undefined && (!Number.isInteger(value.essayTotal) || value.essayTotal < 0 || value.essayTotal > 500)) ||
    (value.essayCompleted !== undefined && (!Number.isInteger(value.essayCompleted) || value.essayCompleted < 0 || value.essayCompleted > 500)) ||
    (value.totalQuestions !== undefined && (!Number.isInteger(value.totalQuestions) || value.totalQuestions < 1 || value.totalQuestions > 500)) ||
    (value.items !== undefined && (!Array.isArray(value.items) || value.items.length > 200))
  ) {
    fail('Hasil latihan tidak valid.');
  }

  const clean = {
    id: value.id,
    ...(value.date !== undefined ? { date: value.date } : {}),
    ...(value.updatedAt !== undefined ? { updatedAt: value.updatedAt } : {}),
    section: value.section,
    topic: value.topic,
    correct: value.correct,
    total: value.total,
    ...(value.mcqTotal !== undefined ? { mcqTotal: value.mcqTotal } : {}),
    ...(value.essayTotal !== undefined ? { essayTotal: value.essayTotal } : {}),
    ...(value.essayCompleted !== undefined ? { essayCompleted: value.essayCompleted } : {}),
    ...(value.totalQuestions !== undefined ? { totalQuestions: value.totalQuestions } : {}),
    wrongIds: [...value.wrongIds],
    ...(value.items !== undefined ? { items: value.items.map(sanitizeSessionItem) } : {}),
  };
  return clean;
}

export function mutateProgress(current, action, value) {
  if (action === 'reset') return emptyProgress();
  if (action === 'draft') {
    const cleanDraft = sanitizeDraftPayload(value);
    return {
      ...current,
      drafts: [cleanDraft, ...current.drafts.filter((d) => d.sectionId !== cleanDraft.sectionId || d.topic !== cleanDraft.topic)].slice(0, 3),
    };
  }
  if (action === 'deleteDraft') {
    if (
      !value ||
      typeof value !== 'object' ||
      typeof value.sectionId !== 'string' ||
      value.sectionId.length > 120 ||
      typeof value.topic !== 'string' ||
      value.topic.length > 120
    ) {
      fail('Sesi latihan tidak valid.');
    }
    return { ...current, drafts: current.drafts.filter((d) => d.sectionId !== value.sectionId || d.topic !== value.topic) };
  }
  if (action === 'session') {
    const cleanSession = sanitizeSessionPayload(value);
    const existing = current.sessions.find((s) => s.id === cleanSession.id);
    const isEdit = Boolean(existing && cleanSession.updatedAt);
    const savedSession = existing && cleanSession.updatedAt
      ? {
          ...cleanSession,
          ...(existing.date !== undefined || cleanSession.date !== undefined
            ? { date: existing.date || cleanSession.date }
            : {}),
          ...(existing.openReviews && typeof existing.openReviews === 'object'
            ? { openReviews: existing.openReviews }
            : {}),
        }
      : existing && existing.openReviews && typeof existing.openReviews === 'object'
      ? { ...cleanSession, openReviews: existing.openReviews }
      : cleanSession;
    const resolvedIds = new Set(
      (savedSession.items || [])
        .filter((item) => item && item.correct === true && typeof item.id === 'string')
        .map((item) => item.id)
    );
    const remainingWrongIds = (current.wrongIds || []).filter((id) => typeof id === 'string' && !resolvedIds.has(id));
    const nextWrongIds = [...new Set([...remainingWrongIds, ...savedSession.wrongIds])].slice(0, 200);
    return {
      ...current,
      sessions: [savedSession, ...current.sessions.filter((s) => s.id !== savedSession.id)].slice(0, 30),
      wrongIds: nextWrongIds,
      drafts: isEdit ? current.drafts : current.drafts.filter((d) => d.sectionId !== savedSession.section || d.topic !== savedSession.topic),
    };
  }
  fail('Operasi progres tidak valid.');
}

export function applyAdminReview(current, input) {
  const progress = current && typeof current === 'object' ? current : emptyProgress();
  const sessions = Array.isArray(progress.sessions) ? progress.sessions : [];
  const sessionId = input?.sessionId;
  const questionId = typeof input?.questionId === 'string' ? input.questionId.trim() : '';
  const rawStatus = input?.status == null ? '' : String(input.status).trim().toLowerCase();
  const rawNote = input?.note == null ? '' : String(input.note).trim();
  const gradedBy = typeof input?.gradedBy === 'string' && input.gradedBy.trim()
    ? input.gradedBy.trim().slice(0, 120)
    : 'Superadmin';

  if (sessionId === undefined || sessionId === null || String(sessionId).trim() === '') {
    fail('ID sesi latihan tidak valid.', 400);
  }
  if (!questionId || questionId.length > 120) {
    fail('ID soal tidak valid.', 400);
  }
  if (rawNote.length > 2000) {
    fail('Catatan koreksi terlalu panjang (maksimal 2000 karakter).', 400);
  }
  const allowedStatuses = new Set(['correct', 'needs_revision', 'pending', '']);
  if (!allowedStatuses.has(rawStatus)) {
    fail('Status penilaian harus Benar, Perlu Perbaikan, atau reset.', 400);
  }

  const idx = sessions.findIndex((s) => s && String(s.id) === String(sessionId));
  if (idx === -1) {
    fail('Sesi latihan peserta tidak ditemukan.', 404);
  }

  const target = sessions[idx];
  const prevReviews =
    target.openReviews && typeof target.openReviews === 'object' && !Array.isArray(target.openReviews)
      ? { ...target.openReviews }
      : {};

  if (rawStatus === '' || rawStatus === 'pending') {
    delete prevReviews[questionId];
  } else {
    prevReviews[questionId] = {
      status: rawStatus,
      note: rawNote,
      gradedAt: new Date().toISOString(),
      gradedBy,
    };
  }

  const updatedSession = { ...target };
  if (Object.keys(prevReviews).length > 0) {
    updatedSession.openReviews = prevReviews;
  } else {
    delete updatedSession.openReviews;
  }

  const nextSessions = sessions.slice();
  nextSessions[idx] = updatedSession;
  return { ...progress, sessions: nextSessions };
}

function summarizeParticipantProgress(rawProgress) {
  const progress = rawProgress && typeof rawProgress === 'object' ? rawProgress : emptyProgress();
  const sessions = Array.isArray(progress.sessions) ? progress.sessions : [];
  const drafts = Array.isArray(progress.drafts) ? progress.drafts : [];
  const gradedSessions = sessions.filter((s) => s && s.mcqTotal !== 0);
  const totalQuestions = sessions.reduce((acc, s) => acc + (Number(s?.totalQuestions ?? s?.total) || 0), 0);
  const gradedTotal = gradedSessions.reduce((acc, s) => acc + (Number(s?.total) || 0), 0);
  const totalCorrect = gradedSessions.reduce((acc, s) => acc + (Number(s?.correct) || 0), 0);
  const draftAnswered = drafts.reduce((acc, d) => {
    const answers = Array.isArray(d?.answers) ? d.answers : [];
    const questions = Array.isArray(d?.questions) ? d.questions : [];
    const count = answers.filter((ans, idx) => {
      const q = questions[idx];
      if (q && (q.type === 'essay' || q.type === 'audio_response')) return typeof ans === 'string' && ans.trim().length > 0;
      return Number.isInteger(ans);
    }).length;
    return acc + count;
  }, 0);
  return {
    sessionsCount: sessions.length,
    draftsCount: drafts.length,
    totalQuestions,
    gradedTotal,
    totalCorrect,
    draftAnswered,
    lastTopic: typeof sessions[0]?.topic === 'string' ? sessions[0].topic : null,
  };
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const send = (data, status = 200) => { res.statusCode = status; res.end(JSON.stringify(data)); };
  const token = /(?:^|;\s*)mumti_session=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  const setCookie = (value, age) => res.setHeader('Set-Cookie', `mumti_session=${value}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${age}${process.env.VERCEL || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
  try {
    const parsedUrl = new URL(req.url, 'http://localhost');
    const route = parsedUrl.pathname;
    if (route === '/api/drive-quiz') return await handleDriveQuiz(req, res, send);
    if (route === '/api/drive-audio') return await handleDriveAudio(req, res, send, parsedUrl);
    if (!['GET', 'POST'].includes(req.method)) return send({ error: 'Metode tidak diizinkan.' }, 405);
    if (req.method === 'POST') {
      if (!isAllowedOrigin(req)) fail('Asal permintaan tidak diizinkan.', 403);
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        fail('Format permintaan harus application/json.', 415);
      }
    }
    let authInput = null;
    if (route === '/api/auth' && req.method === 'POST') {
      authInput = await readBody(req);
      if (authInput.action === 'logout' && !token) {
        setCookie('', 0);
        return send({ user: null });
      }
      if (authInput.action !== 'logout') {
        const clientIp = getClientIp(req);
        checkRateBucket(
          authIpBuckets,
          clientIp,
          AUTH_IP_MAX_REQUESTS,
          AUTH_IP_WINDOW_MS,
          'Terlalu banyak permintaan autentikasi. Silakan tunggu sebentar lalu coba lagi.'
        );
        if (!['login', 'register'].includes(authInput.action)) fail('Operasi akun tidak valid.');
        const email = String(authInput.email || '').trim().toLowerCase();
        const password = String(authInput.password || '');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 6 || password.length > 256) {
          fail('Masukkan email dan kata sandi yang valid (6–256 karakter).');
        }
        if (authInput.action === 'register') {
          const name = String(authInput.name || '').trim();
          if (!name || name.length > 120) fail('Nama tidak valid.');
          checkRateBucket(
            authRegisterBuckets,
            clientIp,
            AUTH_REG_MAX_REQUESTS,
            AUTH_REG_WINDOW_MS,
            'Batas pendaftaran akun sementara tercapai. Silakan coba lagi beberapa menit lagi.'
          );
        } else {
          const retryWait = peekRateBucketBlocked(authFailBuckets, `${clientIp}|${email}`, AUTH_FAIL_MAX_ATTEMPTS);
          if (retryWait > 0) {
            fail('Terlalu banyak percobaan masuk gagal. Silakan tunggu beberapa menit lalu coba lagi.', 429, { retryAfter: retryWait });
          }
        }
      }
    }
    const db = await database();
    if (route === '/api/health' && req.method === 'GET') return send({ ok: true });
    if (route === '/api/auth' && req.method === 'POST') {
      const input = authInput;
      if (input.action === 'logout') {
        if (token) await db.query('DELETE FROM mumti_auth_sessions WHERE token_hash=$1', [hash(token)]);
        setCookie('', 0); return send({ user: null });
      }
      const clientIp = getClientIp(req);
      const email = String(input.email || '').trim().toLowerCase();
      const password = String(input.password || '');
      let user;
      if (input.action === 'register') {
        const name = String(input.name || '').trim();
        const salt = randomBytes(16).toString('hex');
        const derivedKey = await runScryptBounded(password, salt);
        const passwordHash = `${salt}:${derivedKey.toString('hex')}`;
        try { user = (await db.query('INSERT INTO mumti_users (id,email,name,password_hash) VALUES ($1,$2,$3,$4) RETURNING *', [randomUUID(), email, name, passwordHash])).rows[0]; }
        catch (e) { if (e.code === '23505') fail('Email tersebut sudah terdaftar.', 409); throw e; }
      } else if (input.action === 'login') {
        const failKey = `${clientIp}|${email}`;
        user = (await db.query('SELECT * FROM mumti_users WHERE email=$1', [email])).rows[0];
        const [salt, key] = (user?.password_hash || `missing:${'00'.repeat(64)}`).split(':');
        const derivedKey = await runScryptBounded(password, salt);
        const keyBuffer = Buffer.from(key, 'hex');
        const valid = keyBuffer.length === derivedKey.length && timingSafeEqual(keyBuffer, derivedKey);
        if (!user || !valid) {
          checkRateBucket(
            authFailBuckets,
            failKey,
            AUTH_FAIL_MAX_ATTEMPTS + 1,
            AUTH_FAIL_WINDOW_MS,
            'Terlalu banyak percobaan masuk gagal. Silakan tunggu beberapa menit lalu coba lagi.'
          );
          fail('Email atau kata sandi salah.', 401);
        }
        authFailBuckets.delete(failKey);
      } else fail('Operasi akun tidak valid.');
      const nextToken = randomBytes(32).toString('hex');
      await db.query("INSERT INTO mumti_auth_sessions VALUES ($1,$2,NOW()+INTERVAL '30 days')", [hash(nextToken), user.id]);
      pruneExpiredSessions(db);
      setCookie(nextToken, 2592000); return send({ user: safeUser(user) });
    }
    const user = token ? (await db.query('SELECT u.* FROM mumti_users u JOIN mumti_auth_sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>NOW()', [hash(token)])).rows[0] : null;
    if (route === '/api/auth') return send({ user: user ? safeUser(user) : null });
    if (route === '/api/admin' && req.method === 'GET') {
      if (!user) fail('Silakan masuk kembali untuk mengakses halaman ini.', 401);
      if (user.role !== 'admin') fail('Akses ditolak. Hanya superadmin yang dapat melihat data peserta.', 403);

      const targetUserId = (parsedUrl.searchParams.get('userId') || '').trim();
      if (targetUserId) {
        if (!UUID_RE.test(targetUserId)) fail('ID peserta tidak valid.', 400);
        const row = (
          await db.query(
            `SELECT u.id, u.name, u.email, u.role, p.data AS progress, p.updated_at
             FROM mumti_users u
             LEFT JOIN mumti_progress p ON p.user_id = u.id
             WHERE u.role != 'admin' AND u.id = $1`,
            [targetUserId]
          )
        ).rows[0];
        if (!row) fail('Data peserta tidak ditemukan.', 404);
        return send({
          participant: {
            id: row.id,
            name: row.name,
            email: row.email,
            role: row.role,
            updatedAt: row.updated_at,
            progress: row.progress || emptyProgress(),
            summary: summarizeParticipantProgress(row.progress),
          },
        });
      }

      const summaryOnly = parsedUrl.searchParams.get('summary') === '1';
      const limitParam = Number.parseInt(parsedUrl.searchParams.get('limit') || '', 10);
      const pageParam = Number.parseInt(parsedUrl.searchParams.get('page') || '', 10);
      const limit = Number.isInteger(limitParam) ? Math.max(1, Math.min(500, limitParam)) : 500;
      const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
      const offset = (page - 1) * limit;

      const rows = (
        await db.query(
          `SELECT u.id, u.name, u.email, u.role, p.data AS progress, p.updated_at
           FROM mumti_users u
           LEFT JOIN mumti_progress p ON p.user_id = u.id
           WHERE u.role != 'admin'
           ORDER BY p.updated_at DESC NULLS LAST, u.name ASC
           LIMIT $1 OFFSET $2`,
          [limit, offset]
        )
      ).rows;

      if (summaryOnly) {
        return send({
          page,
          limit,
          participants: rows.map((r) => ({
            id: r.id,
            name: r.name,
            email: r.email,
            role: r.role,
            updatedAt: r.updated_at,
            summary: summarizeParticipantProgress(r.progress),
          })),
        });
      }

      return send({
        page,
        limit,
        participants: rows.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          role: r.role,
          updatedAt: r.updated_at,
          progress: r.progress || emptyProgress(),
          summary: summarizeParticipantProgress(r.progress),
        })),
      });
    }
    if (route === '/api/admin' && req.method === 'POST') {
      if (!user) fail('Silakan masuk kembali untuk mengakses halaman ini.', 401);
      if (user.role !== 'admin') fail('Akses ditolak. Hanya superadmin yang dapat menyimpan penilaian.', 403);
      const input = await readBody(req);
      if (input.action !== 'grade_open_response') fail('Operasi admin tidak valid.', 400);
      const targetUserId = typeof input.userId === 'string' ? input.userId.trim() : '';
      if (!UUID_RE.test(targetUserId)) fail('ID peserta tidak valid.', 400);

      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const userRow = (
          await client.query(
            `SELECT u.id, u.name, u.email, u.role
             FROM mumti_users u
             WHERE u.role != 'admin' AND u.id = $1`,
            [targetUserId]
          )
        ).rows[0];
        if (!userRow) fail('Data peserta tidak ditemukan.', 404);
        await client.query(
          'INSERT INTO mumti_progress (user_id, data) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [targetUserId, JSON.stringify(emptyProgress())]
        );
        const progRow = (
          await client.query('SELECT data FROM mumti_progress WHERE user_id = $1 FOR UPDATE', [targetUserId])
        ).rows[0];
        const nextProgress = applyAdminReview(progRow?.data || emptyProgress(), {
          sessionId: input.sessionId,
          questionId: input.questionId,
          status: input.status,
          note: input.note,
          gradedBy: user.name || 'Superadmin',
        });
        const updatedRow = (
          await client.query(
            'UPDATE mumti_progress SET data = $2, updated_at = NOW() WHERE user_id = $1 RETURNING updated_at',
            [targetUserId, JSON.stringify(nextProgress)]
          )
        ).rows[0];
        await client.query('COMMIT');
        return send({
          participant: {
            id: userRow.id,
            name: userRow.name,
            email: userRow.email,
            role: userRow.role,
            updatedAt: updatedRow?.updated_at || new Date().toISOString(),
            progress: nextProgress,
            summary: summarizeParticipantProgress(nextProgress),
          },
        });
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
    if (route === '/api/kitab-annotations') {
      if (!user) fail('Silakan masuk kembali untuk mengakses coretan kitab.', 401);
      if (req.method === 'GET') {
        const pageKey = (parsedUrl.searchParams.get('pageKey') || '').trim();
        if (!KITAB_PAGE_KEY_RE.test(pageKey)) fail('Parameter pageKey tidak valid.', 400);
        const row = (
          await db.query(
            'SELECT strokes, updated_at FROM mumti_kitab_annotations WHERE user_id=$1 AND page_key=$2',
            [user.id, pageKey]
          )
        ).rows[0];
        return send({
          pageKey,
          strokes: Array.isArray(row?.strokes) ? row.strokes : [],
          updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
        });
      }
      const input = await readBody(req);
      const pageKey = typeof input.pageKey === 'string' ? input.pageKey.trim() : '';
      if (!KITAB_PAGE_KEY_RE.test(pageKey)) fail('Parameter pageKey tidak valid.', 400);
      const cleanStrokes = validateKitabStrokes(input.strokes);
      if (cleanStrokes.length === 0) {
        await db.query('DELETE FROM mumti_kitab_annotations WHERE user_id=$1 AND page_key=$2', [user.id, pageKey]);
        return send({ pageKey, strokes: [], updatedAt: new Date().toISOString() });
      }
      const row = (
        await db.query(
          `INSERT INTO mumti_kitab_annotations (user_id, page_key, strokes, updated_at)
           VALUES ($1, $2, $3::jsonb, NOW())
           ON CONFLICT (user_id, page_key)
           DO UPDATE SET strokes = EXCLUDED.strokes, updated_at = NOW()
           RETURNING updated_at`,
          [user.id, pageKey, JSON.stringify(cleanStrokes)]
        )
      ).rows[0];
      return send({
        pageKey,
        strokes: cleanStrokes,
        updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
      });
    }
    if (route === '/api/audio-answer') {
      if (!user) fail('Silakan masuk kembali untuk mengakses rekaman jawaban.', 401);
      if (req.method === 'GET' || req.method === 'HEAD') {
        const rawId = (parsedUrl.searchParams.get('id') || '').trim();
        const audioId = rawId.startsWith('audio:') ? rawId.slice('audio:'.length) : rawId;
        if (!UUID_RE.test(audioId)) fail('ID rekaman audio tidak valid.', 400);
        const row = (
          await db.query(
            'SELECT id, user_id, mime_type, bytes, duration_ms FROM mumti_audio_answers WHERE id = $1',
            [audioId]
          )
        ).rows[0];
        if (!row) fail('Rekaman jawaban tidak ditemukan.', 404);
        if (row.user_id !== user.id && user.role !== 'admin') {
          fail('Akses ditolak. Anda tidak memiliki izin membuka rekaman ini.', 403);
        }
        const buf = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes || []);
        const totalLength = buf.length;
        res.setHeader('Content-Type', row.mime_type || 'audio/webm');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const range = parseByteRange(req.headers.range, totalLength);
        if (range?.invalid) {
          res.setHeader('Content-Range', `bytes */${totalLength}`);
          res.statusCode = 416;
          return res.end();
        }
        if (range) {
          const slice = buf.subarray(range.start, range.end + 1);
          res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${totalLength}`);
          res.setHeader('Content-Length', String(slice.length));
          res.statusCode = 206;
          return req.method === 'HEAD' ? res.end() : res.end(slice);
        }
        res.setHeader('Content-Length', String(totalLength));
        res.statusCode = 200;
        return req.method === 'HEAD' ? res.end() : res.end(buf);
      }
      if (req.method === 'POST') {
        const questionId = (parsedUrl.searchParams.get('questionId') || String(req.headers['x-question-id'] || '')).trim();
        if (!questionId || questionId.length > 120) fail('ID soal tidak valid.', 400);
        const durationParam = Number.parseInt(parsedUrl.searchParams.get('durationMs') || '0', 10);
        const durationMs = Number.isFinite(durationParam) ? Math.max(0, Math.min(600000, durationParam)) : 0;
        const { buffer, mimeType } = await readAudioBody(req);
        const id = randomUUID();
        await db.query(
          `INSERT INTO mumti_audio_answers (id, user_id, question_id, mime_type, duration_ms, bytes)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, user.id, questionId, mimeType, durationMs, buffer]
        );
        return send({ id, ref: `audio:${id}`, mimeType, size: buffer.length, durationMs }, 201);
      }
      return send({ error: 'Metode tidak diizinkan.' }, 405);
    }
    if (route !== '/api/progress') return send({ error: 'Tidak ditemukan.' }, 404);
    if (!user) fail('Silakan masuk kembali untuk menyimpan progres.', 401);
    if (req.method === 'GET') return send({ progress: (await db.query('SELECT data FROM mumti_progress WHERE user_id=$1', [user.id])).rows[0]?.data || emptyProgress() });
    const { action, value } = await readBody(req);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO mumti_progress (user_id,data) VALUES ($1,$2) ON CONFLICT DO NOTHING', [user.id, JSON.stringify(emptyProgress())]);
      const current = (await client.query('SELECT data FROM mumti_progress WHERE user_id=$1 FOR UPDATE', [user.id])).rows[0].data;
      const progress = mutateProgress(current, action, value);
      await client.query('UPDATE mumti_progress SET data=$2,updated_at=NOW() WHERE user_id=$1', [user.id, JSON.stringify(progress)]);
      await client.query('COMMIT'); return send({ progress });
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  } catch (e) {
    if (!e?.status || e.status >= 500) {
      console.error('[mumti-api]', req.method, req.url, e);
    }
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    if (e?.retryAfter) {
      res.setHeader('Retry-After', String(e.retryAfter));
    }
    send({ error: e.status ? e.message : 'Koneksi database gagal. Coba kembali sebentar lagi.' }, e.status || 503);
  }
}
