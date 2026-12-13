import pg from 'pg';
import { randomUUID, randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export const emptyProgress = () => ({ version: 1, sessions: [], wrongIds: [], drafts: [] });
export const DEFAULT_DRIVE_QUIZ_URL = 'https://drive.google.com/uc?export=download&id=1e8EHq1JCkHtjoqqU30gcqiGKLCgLxCMf';
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{10,80}$/;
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
const RANGE_HEADER_RE = /^bytes=\d*-\d*(?:,\s*\d*-\d*)*$/i;
const DRIVE_QUIZ_TTL_MS = 300000;
const DRIVE_MISS_REFRESH_MS = 60000;
const SESSION_PRUNE_INTERVAL_MS = 600000;
const driveQuizCache = new Map();
let pool, ready;
let lastSessionPruneAt = 0;

const hash = (s) => createHash('sha256').update(s).digest('hex');
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const safeUser = ({ id, name, email, role }) => ({ id, name, email, role });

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
  if (!req.headers.origin) return true;
  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!expectedHost) return false;
  try {
    return new URL(req.headers.origin).host === expectedHost;
  } catch {
    return false;
  }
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

  const headers = {};
  if (typeof req.headers.range === 'string' && RANGE_HEADER_RE.test(req.headers.range.trim())) {
    headers.Range = req.headers.range.trim();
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
  if (upstreamType.startsWith('text/html')) {
    await upstream.body?.cancel?.();
    return send({ error: 'Respons audio dari Google Drive tidak valid.' }, 502);
  }

  res.statusCode = upstream.status;
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400');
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

async function database() {
  const rawConnectionString = process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!rawConnectionString) fail('Database belum dikonfigurasi. Isi DATABASE_URL pada server.', 503);
  const connectionString = normalizePgConnectionString(rawConnectionString);
  pool ||= new pg.Pool({ connectionString, max: 3, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000 });
  ready ||= (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS mumti_users (id UUID PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'participant')`);
    await pool.query(`CREATE TABLE IF NOT EXISTS mumti_auth_sessions (token_hash TEXT PRIMARY KEY, user_id UUID NOT NULL REFERENCES mumti_users(id) ON DELETE CASCADE, expires_at TIMESTAMPTZ NOT NULL)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS mumti_auth_sessions_expires_idx ON mumti_auth_sessions (expires_at)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS mumti_progress (user_id UUID PRIMARY KEY REFERENCES mumti_users(id) ON DELETE CASCADE, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS mumti_kitab_annotations (user_id UUID NOT NULL REFERENCES mumti_users(id) ON DELETE CASCADE, page_key TEXT NOT NULL, strokes JSONB NOT NULL DEFAULT '[]'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (user_id, page_key))`);
  })().catch((e) => { ready = undefined; throw e; });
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

async function readBody(req) {
  if (req.body) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  let text = '';
  for await (const chunk of req) { text += chunk; if (Buffer.byteLength(text) > 1048576) fail('Data terlalu besar.', 413); }
  try { return JSON.parse(text || '{}'); } catch { fail('Data tidak valid.'); }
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

export function mutateProgress(current, action, value) {
  if (action === 'reset') return emptyProgress();
  if (action === 'draft') {
    if (!value || typeof value.sectionId !== 'string' || typeof value.topic !== 'string' || !Array.isArray(value.questions) || !value.questions.length || value.questions.length > 200 || !Array.isArray(value.answers) || !Number.isInteger(value.index) || value.index < 0 || value.index >= value.questions.length) fail('Sesi latihan tidak valid.');
    return { ...current, drafts: [value, ...current.drafts.filter((d) => d.sectionId !== value.sectionId || d.topic !== value.topic)].slice(0, 3) };
  }
  if (action === 'deleteDraft') {
    if (!value || typeof value.sectionId !== 'string' || typeof value.topic !== 'string') fail('Sesi latihan tidak valid.');
    return { ...current, drafts: current.drafts.filter((d) => d.sectionId !== value.sectionId || d.topic !== value.topic) };
  }
  if (action === 'session') {
    if (
      !value ||
      !value.id ||
      typeof value.section !== 'string' ||
      typeof value.topic !== 'string' ||
      !Array.isArray(value.wrongIds) ||
      value.wrongIds.some((id) => typeof id !== 'string') ||
      !Number.isInteger(value.total) ||
      !Number.isInteger(value.correct) ||
      value.total < 1 ||
      value.correct < 0 ||
      value.correct > value.total ||
      (value.updatedAt !== undefined && typeof value.updatedAt !== 'string') ||
      (value.items !== undefined && (!Array.isArray(value.items) || value.items.length > 200 || value.items.some((item) => !item || typeof item.id !== 'string')))
    ) {
      fail('Hasil latihan tidak valid.');
    }
    const existing = current.sessions.find((s) => s.id === value.id);
    const isEdit = Boolean(existing && value.updatedAt);
    const savedSession = existing && value.updatedAt
      ? { ...value, date: existing.date || value.date }
      : value;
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
    if (req.method === 'POST' && !isAllowedOrigin(req)) fail('Asal permintaan tidak diizinkan.', 403);
    const db = await database();
    if (route === '/api/health' && req.method === 'GET') return send({ ok: true });
    if (route === '/api/auth' && req.method === 'POST') {
      const input = await readBody(req);
      if (input.action === 'logout') {
        if (token) await db.query('DELETE FROM mumti_auth_sessions WHERE token_hash=$1', [hash(token)]);
        setCookie('', 0); return send({ user: null });
      }
      const email = String(input.email || '').trim().toLowerCase();
      const password = String(input.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 6 || password.length > 256) fail('Masukkan email dan kata sandi yang valid (6–256 karakter).');
      let user;
      if (input.action === 'register') {
        const name = String(input.name || '').trim();
        if (!name || name.length > 120) fail('Nama tidak valid.');
        const salt = randomBytes(16).toString('hex');
        const derivedKey = await scryptAsync(password, salt, 64);
        const passwordHash = `${salt}:${derivedKey.toString('hex')}`;
        try { user = (await db.query('INSERT INTO mumti_users (id,email,name,password_hash) VALUES ($1,$2,$3,$4) RETURNING *', [randomUUID(), email, name, passwordHash])).rows[0]; }
        catch (e) { if (e.code === '23505') fail('Email tersebut sudah terdaftar.', 409); throw e; }
      } else if (input.action === 'login') {
        user = (await db.query('SELECT * FROM mumti_users WHERE email=$1', [email])).rows[0];
        const [salt, key] = (user?.password_hash || `missing:${'00'.repeat(64)}`).split(':');
        const derivedKey = await scryptAsync(password, salt, 64);
        const keyBuffer = Buffer.from(key, 'hex');
        const valid = keyBuffer.length === derivedKey.length && timingSafeEqual(keyBuffer, derivedKey);
        if (!user || !valid) fail('Email atau kata sandi salah.', 401);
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
      const rows = (await db.query(`SELECT u.id, u.name, u.email, u.role, p.data AS progress, p.updated_at FROM mumti_users u LEFT JOIN mumti_progress p ON p.user_id = u.id WHERE u.role != 'admin' ORDER BY p.updated_at DESC NULLS LAST, u.name ASC`)).rows;
      return send({ participants: rows.map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role, updatedAt: r.updated_at, progress: r.progress || emptyProgress() })) });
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
    send({ error: e.status ? e.message : 'Koneksi database gagal. Coba kembali sebentar lagi.' }, e.status || 503);
  }
}
