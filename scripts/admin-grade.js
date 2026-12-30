// Helper CLI untuk melihat, mengekspor audio jawaban peserta, dan menyimpan penilaian koreksi
// Contoh penggunaan:
//   node --env-file=.env.local scripts/admin-grade.js list --pending
//   node --env-file=.env.local scripts/admin-grade.js export-audio <audioUuid> <outputPath>
//   node --env-file=.env.local scripts/admin-grade.js grade <userId> <sessionId> <questionId> <correct|needs_revision|pending> "<catatan>"

import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { applyAdminReview, emptyProgress, normalizePgConnectionString } from '../server/handler.js';

const [, , cmd, ...args] = process.argv;

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL tidak ditemukan. Jalankan dengan: node --env-file=.env.local scripts/admin-grade.js ...');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: normalizePgConnectionString(process.env.DATABASE_URL) });

async function listOpenResponses(pendingOnly) {
  const { rows } = await pool.query(
    `SELECT u.id AS user_id, u.name, u.email, p.data AS progress
     FROM mumti_users u
     JOIN mumti_progress p ON p.user_id = u.id
     WHERE u.role != 'admin'
     ORDER BY p.updated_at DESC NULLS LAST, u.name ASC`
  );
  const items = [];
  for (const row of rows) {
    const sessions = Array.isArray(row.progress?.sessions) ? row.progress.sessions : [];
    for (const s of sessions) {
      if (!s || !Array.isArray(s.items)) continue;
      for (const item of s.items) {
        if (!item || (item.type !== 'audio_response' && item.type !== 'essay')) continue;
        const review = s.openReviews && typeof s.openReviews === 'object' ? s.openReviews[item.id] : null;
        if (pendingOnly && review?.status) continue;
        const selected = typeof item.selected === 'string' ? item.selected : '';
        const audioId = selected.startsWith('audio:') ? selected.slice('audio:'.length) : null;
        items.push({
          userId: row.user_id,
          name: row.name,
          email: row.email,
          sessionId: s.id,
          section: s.section,
          topic: s.topic,
          date: s.updatedAt || s.date || null,
          questionId: item.id,
          type: item.type,
          audioId,
          answerText: audioId ? null : selected,
          status: review?.status || 'pending',
          note: review?.note || '',
        });
      }
    }
  }
  console.log(JSON.stringify(items, null, 2));
}

async function exportAudio(audioId, outPath) {
  if (!audioId || !outPath) {
    console.error('Usage: export-audio <audioUuid> <outputPath>');
    process.exit(1);
  }
  const { rows } = await pool.query(
    'SELECT id, question_id, mime_type, duration_ms, bytes FROM mumti_audio_answers WHERE id = $1',
    [audioId]
  );
  if (!rows[0]) {
    console.error('Audio tidak ditemukan:', audioId);
    process.exit(1);
  }
  const dir = path.dirname(outPath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(outPath, rows[0].bytes);
  console.log(
    JSON.stringify({
      ok: true,
      audioId: rows[0].id,
      questionId: rows[0].question_id,
      mimeType: rows[0].mime_type,
      durationMs: rows[0].duration_ms,
      bytes: rows[0].bytes.length,
      savedTo: path.resolve(outPath),
    })
  );
}

async function gradeItem(userId, sessionId, questionId, status, note) {
  if (!userId || !sessionId || !questionId || !status) {
    console.error('Usage: grade <userId> <sessionId> <questionId> <correct|needs_revision|pending> [note]');
    process.exit(1);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const progRow = (
      await client.query('SELECT data FROM mumti_progress WHERE user_id = $1 FOR UPDATE', [userId])
    ).rows[0];
    if (!progRow) {
      throw new Error('Progres peserta tidak ditemukan.');
    }
    const nextProgress = applyAdminReview(progRow.data || emptyProgress(), {
      sessionId,
      questionId,
      status,
      note: note || '',
      gradedBy: 'Superadmin',
    });
    await client.query('UPDATE mumti_progress SET data = $2, updated_at = NOW() WHERE user_id = $1', [
      userId,
      JSON.stringify(nextProgress),
    ]);
    await client.query('COMMIT');
    console.log(JSON.stringify({ ok: true, userId, sessionId, questionId, status, note: note || '' }));
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

try {
  if (cmd === 'list') {
    await listOpenResponses(args.includes('--pending'));
  } else if (cmd === 'export-audio') {
    await exportAudio(args[0], args[1]);
  } else if (cmd === 'grade') {
    await gradeItem(args[0], args[1], args[2], args[3], args.slice(4).join(' '));
  } else {
    console.error('Perintah dikenal: list [--pending] | export-audio <audioUuid> <outPath> | grade <userId> <sessionId> <questionId> <correct|needs_revision|pending> [note]');
    process.exit(1);
  }
} finally {
  await pool.end();
}
