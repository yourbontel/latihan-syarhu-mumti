import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import handler, {
  applyAdminReview,
  emptyProgress,
  mutateProgress,
  normalizePgConnectionString,
  resetAuthRateLimits,
  validateKitabStrokes,
} from '../server/handler.js';

const draft = { sectionId: 'all', topic: 'Nahwu', questions: [{ id: 'q1', answer: 0 }], index: 0, answers: [], selected: 0, submitted: true };
test('draft preserves question order, selection, and submission for resume', () => {
  const saved = mutateProgress(emptyProgress(), 'draft', draft);
  assert.deepEqual(JSON.parse(JSON.stringify(saved)).drafts[0], draft);
  assert.equal(mutateProgress(saved, 'draft', { ...draft, selected: 1 }).drafts.length, 1);
});
test('delete only the selected topic and cap drafts at three', () => {
  let saved = emptyProgress();
  for (const topic of ['A', 'B', 'C', 'D']) saved = mutateProgress(saved, 'draft', { ...draft, topic });
  assert.deepEqual(saved.drafts.map((d) => d.topic), ['D', 'C', 'B']);
  assert.deepEqual(mutateProgress(saved, 'deleteDraft', { sectionId: 'all', topic: 'C' }).drafts.map((d) => d.topic), ['D', 'B']);
});
test('finish removes matching draft, deduplicates result retries and wrong IDs', () => {
  const result = { id: 1, section: 'all', topic: 'Nahwu', total: 1, correct: 0, wrongIds: ['q1'], items: [{ id: 'q1', selected: 2, correct: false }] };
  let saved = mutateProgress(emptyProgress(), 'draft', draft);
  saved = mutateProgress(saved, 'session', result);
  saved = mutateProgress(saved, 'session', result);
  assert.equal(saved.sessions.length, 1);
  assert.deepEqual(saved.sessions[0].items, [{ id: 'q1', selected: 2, correct: false }]);
  assert.deepEqual(saved.wrongIds, ['q1']);
  assert.deepEqual(saved.drafts, []);
  assert.deepEqual(mutateProgress(saved, 'reset'), emptyProgress());
});
test('invalid operations and malformed progress are rejected', () => {
  for (const [action, value] of [['invalid', {}], ['draft', {}], ['draft', { ...draft, index: 9 }], ['deleteDraft', null], ['session', { id: 1, total: 1, correct: 2 }], ['session', { id: 1, section: 'all', topic: 'Nahwu', total: 1, correct: 0, wrongIds: [], items: 'bad' }]]) {
    assert.throws(() => mutateProgress(emptyProgress(), action, value), { status: 400 });
  }
});
test('missing database produces an explicit error instead of pretending progress is saved', async () => {
  const keys = ['DATABASE_URL', 'DATABASE_URL_POOLED', 'POSTGRES_URL'];
  const original = keys.map((key) => process.env[key]);
  keys.forEach((key) => delete process.env[key]);
  const server = createServer(handler);
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/progress`);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match((await response.json()).error, /DATABASE_URL/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    keys.forEach((key, i) => { if (original[i] !== undefined) process.env[key] = original[i]; });
  }
});

test('drive quiz and audio proxy endpoints work without database and enforce audio allowlist', async () => {
  const dbKeys = ['DATABASE_URL', 'DATABASE_URL_POOLED', 'POSTGRES_URL'];
  const originalDb = dbKeys.map((key) => process.env[key]);
  const originalDriveUrl = process.env.DRIVE_QUIZ_H25_26_URL;
  dbKeys.forEach((key) => delete process.env[key]);

  const mockPayload = {
    section: { id: 'halaman-25-26', title: 'Mock Thaharah', topics: ['Nahwu'] },
    questions: [
      { id: 'h25-26-nahwu-05', section: 'halaman-25-26', topic: 'Nahwu', type: 'mcq_audio', audioDriveId: '1JWgfngpL7ArJ9u9irGDoLn9tT4y1bx4l', options: ['A', 'B', 'C', 'D'], answer: 0 },
    ],
  };

  const mockDrive = createServer((req, res) => {
    if (req.url === '/redirect') {
      res.statusCode = 302;
      res.setHeader('Location', '/quiz.json');
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.end(JSON.stringify(mockPayload));
  });
  const appServer = createServer(handler);

  try {
    await new Promise((resolve) => mockDrive.listen(0, '127.0.0.1', resolve));
    await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
    process.env.DRIVE_QUIZ_H25_26_URL = `http://127.0.0.1:${mockDrive.address().port}/redirect`;
    const base = `http://127.0.0.1:${appServer.address().port}`;

    const quizRes = await fetch(`${base}/api/drive-quiz`);
    assert.equal(quizRes.status, 200);
    assert.equal(quizRes.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(quizRes.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=600');
    const quizData = await quizRes.json();
    assert.equal(quizData.section.id, 'halaman-25-26');
    assert.equal(quizData.questions.length, 1);

    const badIdRes = await fetch(`${base}/api/drive-audio?id=../etc/passwd`);
    assert.equal(badIdRes.status, 400);

    const unlistedRes = await fetch(`${base}/api/drive-audio?id=UNLISTED_AUDIO_ID_12345`);
    assert.equal(unlistedRes.status, 403);
  } finally {
    await new Promise((resolve) => appServer.close(resolve));
    await new Promise((resolve) => mockDrive.close(resolve));
    dbKeys.forEach((key, i) => { if (originalDb[i] !== undefined) process.env[key] = originalDb[i]; });
    if (originalDriveUrl === undefined) delete process.env.DRIVE_QUIZ_H25_26_URL;
    else process.env.DRIVE_QUIZ_H25_26_URL = originalDriveUrl;
  }
});

test('wrongIds removes questions once answered correctly and ignores essay items', () => {
  let saved = mutateProgress(emptyProgress(), 'session', {
    id: 1,
    section: 'halaman-25-26',
    topic: 'Nahwu',
    total: 2,
    correct: 0,
    wrongIds: ['q1', 'q2'],
    items: [
      { id: 'q1', selected: 1, correct: false },
      { id: 'q2', selected: 2, correct: false },
      { id: 'e1', type: 'essay', selected: 'إجابة', correct: null },
    ],
  });
  assert.deepEqual(saved.wrongIds, ['q1', 'q2']);

  saved = mutateProgress(saved, 'session', {
    id: 2,
    section: 'ulangi-salah',
    topic: 'Soal Salah',
    total: 2,
    correct: 1,
    wrongIds: ['q2'],
    items: [
      { id: 'q1', selected: 0, correct: true },
      { id: 'q2', selected: 3, correct: false },
    ],
  });
  assert.deepEqual(saved.wrongIds, ['q2']);

  saved = mutateProgress(saved, 'session', {
    id: 3,
    section: 'ulangi-salah',
    topic: 'Soal Salah',
    total: 1,
    correct: 1,
    wrongIds: [],
    items: [{ id: 'q2', selected: 0, correct: true }],
  });
  assert.deepEqual(saved.wrongIds, []);
});

test('malformed Origin header (e.g. null) is rejected with 403 instead of 503', async () => {
  const server = createServer(handler);
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const resNull = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'null' },
      body: JSON.stringify({ action: 'logout' }),
    });
    assert.equal(resNull.status, 403);

    const resEvil = await fetch(`http://127.0.0.1:${port}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ action: 'logout' }),
    });
    assert.equal(resEvil.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('normalizePgConnectionString upgrades legacy sslmode aliases to verify-full', () => {
  assert.equal(
    normalizePgConnectionString('postgresql://u:p@db.example/app?sslmode=require'),
    'postgresql://u:p@db.example/app?sslmode=verify-full'
  );
  assert.equal(
    normalizePgConnectionString('postgresql://u:p@db.example/app?sslmode=prefer&channel_binding=require'),
    'postgresql://u:p@db.example/app?sslmode=verify-full&channel_binding=require'
  );
  assert.equal(
    normalizePgConnectionString('postgresql://u:p@db.example/app?uselibpqcompat=true&sslmode=require'),
    'postgresql://u:p@db.example/app?uselibpqcompat=true&sslmode=require'
  );
  assert.equal(
    normalizePgConnectionString('postgresql://u:p@db.example/app?sslmode=verify-full'),
    'postgresql://u:p@db.example/app?sslmode=verify-full'
  );
});

test('editing a saved session updates answers, score, wrongIds, preserves date, and keeps active drafts intact', () => {
  let saved = mutateProgress(emptyProgress(), 'session', {
    id: 777,
    date: '2026-12-07T01:00:00.000Z',
    section: 'halaman-25-26',
    topic: 'Nahwu',
    total: 2,
    correct: 1,
    wrongIds: ['q1'],
    items: [
      { id: 'q1', type: 'mcq_text', selected: 1, correct: false },
      { id: 'q2', type: 'mcq_audio', selected: 0, correct: true },
      { id: 'e1', type: 'essay', selected: 'إجابة قديمة', correct: null },
    ],
  });
  // Unrelated active draft for the same section/topic
  saved = mutateProgress(saved, 'draft', {
    sectionId: 'halaman-25-26',
    topic: 'Nahwu',
    questions: [{ id: 'q1', answer: 0 }],
    index: 0,
    answers: [null],
    selected: null,
    submitted: false,
  });

  // Edit the previously completed session 777
  saved = mutateProgress(saved, 'session', {
    id: 777,
    date: '2026-12-07T05:00:00.000Z',
    updatedAt: '2026-12-07T05:00:00.000Z',
    section: 'halaman-25-26',
    topic: 'Nahwu',
    total: 2,
    correct: 2,
    wrongIds: [],
    items: [
      { id: 'q1', type: 'mcq_text', selected: 0, correct: true },
      { id: 'q2', type: 'mcq_audio', selected: 0, correct: true },
      { id: 'e1', type: 'essay', selected: 'إجابة جديدة', correct: null },
    ],
  });

  assert.equal(saved.sessions.length, 1);
  assert.equal(saved.sessions[0].date, '2026-12-07T01:00:00.000Z');
  assert.equal(saved.sessions[0].updatedAt, '2026-12-07T05:00:00.000Z');
  assert.equal(saved.sessions[0].correct, 2);
  assert.equal(saved.sessions[0].items[2].selected, 'إجابة جديدة');
  assert.deepEqual(saved.wrongIds, []);
  assert.equal(saved.drafts.length, 1);
});

test('validateKitabStrokes accepts valid pen/highlighter strokes and rejects malformed input', () => {
  const valid = validateKitabStrokes([
    { id: 'st_1', tool: 'pen', color: '#dc2626', size: 3.5, points: [[0.123456, 0.234567, 0.654321], [0.5, 0.5]] },
    { id: 'st_2', tool: 'highlighter', color: '#facc15', size: 18, opacity: 0.36, points: [[0.1, 0.2]] },
  ]);
  assert.equal(valid.length, 2);
  assert.deepEqual(valid[0].points[0], [0.1235, 0.2346, 0.654]);
  assert.equal(valid[1].opacity, 0.36);

  assert.throws(() => validateKitabStrokes('not-array'), { status: 400 });
  assert.throws(() => validateKitabStrokes([{ id: 's1', tool: 'brush', color: '#000000', size: 2, points: [[0.1, 0.1]] }]), { status: 400 });
  assert.throws(() => validateKitabStrokes([{ id: 's1', tool: 'pen', color: 'red', size: 2, points: [[0.1, 0.1]] }]), { status: 400 });
  assert.throws(() => validateKitabStrokes([{ id: 's1', tool: 'pen', color: '#000000', size: 2, points: [[2.5, 0.1]] }]), { status: 400 });
});

test('mutateProgress strips arbitrary JSONB properties and rejects React-crashing objects in draft questions', () => {
  const dirtyDraft = {
    ...draft,
    extraRootBlob: 'x'.repeat(5000),
    questions: [{ id: 'q1', answer: 0, prompt: 'Soal valid', unwhitelistedField: { nested: true } }],
  };
  const savedDraft = mutateProgress(emptyProgress(), 'draft', dirtyDraft);
  assert.equal('extraRootBlob' in savedDraft.drafts[0], false);
  assert.equal('unwhitelistedField' in savedDraft.drafts[0].questions[0], false);
  assert.equal(savedDraft.drafts[0].questions[0].prompt, 'Soal valid');

  // Null question element or object inside prompt must be rejected with 400
  assert.throws(
    () => mutateProgress(emptyProgress(), 'draft', { ...draft, questions: [null] }),
    { status: 400 }
  );
  assert.throws(
    () =>
      mutateProgress(emptyProgress(), 'draft', {
        ...draft,
        questions: [{ id: 'q1', prompt: { crashReact: true } }],
      }),
    { status: 400 }
  );

  // Dirty session extra properties are stripped
  const dirtySession = {
    id: 42,
    section: 'all',
    topic: 'Nahwu',
    total: 1,
    correct: 1,
    wrongIds: [],
    injectedGarbage: 'harus-dibuang',
    items: [{ id: 'q1', selected: 0, correct: true, extraItemField: 123 }],
  };
  const savedSession = mutateProgress(emptyProgress(), 'session', dirtySession);
  assert.equal('injectedGarbage' in savedSession.sessions[0], false);
  assert.equal('extraItemField' in savedSession.sessions[0].items[0], false);
});

test('POST endpoints enforce CSRF Sec-Fetch-Site/Referer, JSON Content-Type, single-range audio, and auth rate limits', async () => {
  resetAuthRateLimits();
  const server = createServer(handler);
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    // Cross-site Sec-Fetch-Site rejected with 403
    const crossSiteRes = await fetch(`${base}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
      body: JSON.stringify({ action: 'logout' }),
    });
    assert.equal(crossSiteRes.status, 403);

    // Cross-origin Referer without Origin rejected with 403
    const badRefererRes = await fetch(`${base}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: 'https://attacker.example/csrf.html' },
      body: JSON.stringify({ action: 'logout' }),
    });
    assert.equal(badRefererRes.status, 403);

    // Form-urlencoded Content-Type rejected with 415
    const formPostRes = await fetch(`${base}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'action=logout',
    });
    assert.equal(formPostRes.status, 415);

    // Multi-range audio request rejected with 416 before hitting upstream
    const multiRangeRes = await fetch(`${base}/api/drive-audio?id=1F5QA2SmdwodLBAowMb9FTm3DzvRnUf8t`, {
      headers: { Range: 'bytes=0-1,2-3,4-5' },
    });
    assert.equal(multiRangeRes.status, 416);

    // Auth rate limiter returns 429 + Retry-After after burst threshold
    let lastStatus = 0;
    let retryAfter = null;
    for (let i = 0; i < 22; i += 1) {
      const r = await fetch(`${base}/api/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.77' },
        body: JSON.stringify({ action: 'login', email: 'bad-email', password: '123' }),
      });
      lastStatus = r.status;
      retryAfter = r.headers.get('retry-after');
      if (lastStatus === 429) break;
    }
    assert.equal(lastStatus, 429);
    assert.ok(Number(retryAfter) >= 1);
  } finally {
    resetAuthRateLimits();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('applyAdminReview saves, updates, resets openReviews and survives student session edits', () => {
  const base = mutateProgress(emptyProgress(), 'session', {
    id: 'sess-audio-1',
    date: '2026-12-30T10:00:00.000Z',
    section: 'halaman-31-35',
    topic: 'Nahwu',
    correct: 6,
    total: 6,
    mcqTotal: 6,
    essayTotal: 1,
    essayCompleted: 1,
    totalQuestions: 7,
    wrongIds: [],
    items: [
      { id: 'h31-35-nahwu-07', type: 'audio_response', selected: 'audio:11111111-1111-4111-8111-111111111111', correct: null },
    ],
  });

  const graded = applyAdminReview(base, {
    sessionId: 'sess-audio-1',
    questionId: 'h31-35-nahwu-07',
    status: 'needs_revision',
    note: 'Perbaiki harakat akhir pada نائب الفاعل.',
    gradedBy: 'Superadmin',
  });
  assert.equal(graded.sessions[0].openReviews['h31-35-nahwu-07'].status, 'needs_revision');
  assert.equal(graded.sessions[0].openReviews['h31-35-nahwu-07'].note, 'Perbaiki harakat akhir pada نائب الفاعل.');

  const afterStudentEdit = mutateProgress(graded, 'session', {
    id: 'sess-audio-1',
    updatedAt: '2026-12-30T11:00:00.000Z',
    section: 'halaman-31-35',
    topic: 'Nahwu',
    correct: 6,
    total: 6,
    mcqTotal: 6,
    essayTotal: 1,
    essayCompleted: 1,
    totalQuestions: 7,
    wrongIds: [],
    items: [
      { id: 'h31-35-nahwu-07', type: 'audio_response', selected: 'audio:22222222-2222-4222-8222-222222222222', correct: null },
    ],
  });
  assert.equal(afterStudentEdit.sessions[0].openReviews['h31-35-nahwu-07'].status, 'needs_revision');

  const cleared = applyAdminReview(afterStudentEdit, {
    sessionId: 'sess-audio-1',
    questionId: 'h31-35-nahwu-07',
    status: 'pending',
    note: '',
  });
  assert.equal(cleared.sessions[0].openReviews, undefined);
});