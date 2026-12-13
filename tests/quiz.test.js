import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQuizResult, buildSessionFromResult, cancelEditQuizAnswer, goToQuestion, isAnswered, nextUnansweredIndex, reopenQuizAnswer, restoreQuizSession, selectQuizAnswer, submitQuizAnswer } from '../src/quiz.js';
import { REVIEW_WRONG_SECTION_ID, questions, refreshDraftQuestions } from '../src/data.js';
import { emptyProgress, mutateProgress } from '../server/handler.js';

const createSession = () => restoreQuizSession({ sectionId: 'all', topic: 'Nahwu', questions: [{ id: 'q1', answer: 0 }, { id: 'q2', answer: 1 }, { id: 'q3', answer: 2 }], index: 0, answers: [], selected: null, submitted: false });

test('jumping between questions retains unchecked choices without marking them answered', () => {
  let session = selectQuizAnswer(createSession(), 0);
  session = selectQuizAnswer(goToQuestion(session, 2), 2);
  session = goToQuestion(session, 0);
  assert.equal(session.selected, 0);
  assert.equal(session.submitted, false);
  assert.equal(session.answers.filter(isAnswered).length, 0);
  assert.equal(goToQuestion(session, 2).selected, 2);
});

test('out-of-order answers stay aligned with questions and reviewed answers remain locked', () => {
  let session = submitQuizAnswer(selectQuizAnswer(goToQuestion(createSession(), 2), 2));
  assert.deepEqual(session.answers, [null, null, 2]);
  assert.equal(nextUnansweredIndex(session), 0);
  session = submitQuizAnswer(selectQuizAnswer(goToQuestion(session, 0), 0));
  assert.equal(nextUnansweredIndex(session), 1);
  session = goToQuestion(session, 2);
  assert.equal(session.submitted, true);
  assert.equal(selectQuizAnswer(session, 1).selected, 2);
  session = submitQuizAnswer(selectQuizAnswer(goToQuestion(session, 1), 1));
  assert.equal(nextUnansweredIndex(session), -1);
  assert.equal(session.questions.filter((question, index) => question.answer === session.answers[index]).length, 3);
});

test('draft round trip preserves skipped, selected, and checked answers and current position', () => {
  let session = submitQuizAnswer(selectQuizAnswer(goToQuestion(createSession(), 2), 1));
  session = selectQuizAnswer(goToQuestion(session, 0), 0);
  const progress = JSON.parse(JSON.stringify(mutateProgress(emptyProgress(), 'draft', session)));
  const restored = restoreQuizSession(progress.drafts[0]);
  assert.equal(restored.index, 0);
  assert.equal(restored.selected, 0);
  assert.equal(restored.submitted, false);
  assert.deepEqual(restored.answers, [null, null, 1]);
  assert.equal(goToQuestion(restored, 2).submitted, true);
  assert.equal(goToQuestion(restored, 1).selected, null);
});

test('legacy sequential drafts restore the current checked or unchecked question', () => {
  const legacy = { ...createSession(), selections: undefined, index: 1, answers: [0], selected: 2, submitted: true };
  const checked = restoreQuizSession(legacy);
  assert.deepEqual(checked.answers, [0, 2, null]);
  assert.equal(goToQuestion(checked, 0).submitted, true);
  const unchecked = restoreQuizSession({ ...legacy, submitted: false });
  assert.deepEqual(unchecked.answers, [0, null, null]);
  assert.equal(unchecked.selected, 2);
  assert.equal(unchecked.submitted, false);
});

test('navigation rejects invalid positions and unanswered questions cannot be submitted', () => {
  const session = createSession();
  for (const index of [-1, 3, 0.5, undefined]) assert.equal(goToQuestion(session, index), session);
  assert.equal(submitQuizAnswer(session), session);
  assert.equal(nextUnansweredIndex(session), 1);
});

const createMixedSession = () => restoreQuizSession({
  sectionId: 'halaman-25-26',
  topic: 'Nahwu',
  questions: [
    { id: 'h25-26-nahwu-01', type: 'mcq_text', answer: 2, options: ['أ', 'ب', 'ج', 'د'] },
    { id: 'h25-26-nahwu-05', type: 'mcq_audio', answer: 0, audioDriveId: '1JWgfngpL7ArJ9u9irGDoLn9tT4y1bx4l', options: ['A', 'B', 'C', 'D'] },
    { id: 'h25-26-nahwu-07', type: 'essay', answer: null, options: [], modelAnswer: 'تَقُومَ: فعل مضارع منصوب' },
    { id: 'h25-26-pemahaman-07', type: 'essay', answer: null, options: [], modelAnswer: 'مثال رujukan' },
  ],
  index: 0,
  answers: [],
  selected: null,
  submitted: false,
});

test('isAnswered handles mcq_text, mcq_audio, legacy questions, and essay strings', () => {
  const mcqText = { id: 'q1', type: 'mcq_text' };
  const mcqAudio = { id: 'q2', type: 'mcq_audio' };
  const legacy = { id: 'q3' };
  const essay = { id: 'q4', type: 'essay' };

  assert.equal(isAnswered(0, mcqText), true);
  assert.equal(isAnswered('teks', mcqText), false);
  assert.equal(isAnswered(null, mcqText), false);

  assert.equal(isAnswered(3, mcqAudio), true);
  assert.equal(isAnswered('A', mcqAudio), false);

  assert.equal(isAnswered(1, legacy), true);
  assert.equal(isAnswered('teks', legacy), false);
  assert.equal(isAnswered(2), true);
  assert.equal(isAnswered('teks'), false);

  assert.equal(isAnswered('تَقُومَ: فعل مضارع', essay), true);
  assert.equal(isAnswered('  إجابة  ', essay), true);
  assert.equal(isAnswered('', essay), false);
  assert.equal(isAnswered('   \n\t  ', essay), false);
  assert.equal(isAnswered(null, essay), false);
  assert.equal(isAnswered(0, essay), false);
});

test('mcq_audio and essay flows support typing, trimming, locking, and navigation', () => {
  let session = createMixedSession();

  // Answer mcq_audio at index 1
  session = goToQuestion(session, 1);
  assert.equal(session.selected, null);
  assert.equal(session.submitted, false);
  session = submitQuizAnswer(selectQuizAnswer(session, 0));
  assert.equal(session.submitted, true);
  assert.equal(session.answers[1], 0);
  assert.equal(selectQuizAnswer(session, 2).selected, 0);

  // Move to essay at index 2: empty/whitespace cannot submit
  session = goToQuestion(session, 2);
  assert.equal(session.selected, '');
  assert.equal(session.submitted, false);
  session = selectQuizAnswer(session, '   ');
  assert.equal(submitQuizAnswer(session), session);

  // Type valid Arabic essay answer, jump away and return before submit
  session = selectQuizAnswer(session, '  تَقُومَ: فعل مضارع منصوب  ');
  session = goToQuestion(session, 0);
  assert.equal(session.selected, null);
  session = goToQuestion(session, 2);
  assert.equal(session.selected, '  تَقُومَ: فعل مضارع منصوب  ');
  assert.equal(session.submitted, false);

  // Submit essay trims value and locks further edits
  session = submitQuizAnswer(session);
  assert.equal(session.submitted, true);
  assert.equal(session.answers[2], 'تَقُومَ: فعل مضارع منصوب');
  assert.equal(selectQuizAnswer(session, 'ubah').selected, 'تَقُومَ: فعل مضارع منصوب');
  assert.equal(nextUnansweredIndex(session), 3);
});

test('draft round trip preserves submitted mcq_audio, submitted essay, and unsubmitted essay draft', () => {
  let session = createMixedSession();
  session = submitQuizAnswer(selectQuizAnswer(goToQuestion(session, 1), 0));
  session = submitQuizAnswer(selectQuizAnswer(goToQuestion(session, 2), 'إجابة نهائية'));
  session = selectQuizAnswer(goToQuestion(session, 3), 'مسودة لم تُرسل بعد');

  const progress = JSON.parse(JSON.stringify(mutateProgress(emptyProgress(), 'draft', session)));
  const restored = restoreQuizSession(progress.drafts[0]);

  assert.equal(restored.index, 3);
  assert.equal(restored.selected, 'مسودة لم تُرسل بعد');
  assert.equal(restored.submitted, false);
  assert.deepEqual(restored.answers, [null, 0, 'إجابة نهائية', null]);

  const audioQ = goToQuestion(restored, 1);
  assert.equal(audioQ.selected, 0);
  assert.equal(audioQ.submitted, true);

  const submittedEssay = goToQuestion(restored, 2);
  assert.equal(submittedEssay.selected, 'إجابة نهائية');
  assert.equal(submittedEssay.submitted, true);
  assert.equal(nextUnansweredIndex(restored), 0);
});

test('buildQuizResult scores PG separately from essay and passes mutateProgress validation', () => {
  let session = createMixedSession();
  session = submitQuizAnswer(selectQuizAnswer(goToQuestion(session, 0), 1)); // wrong mcq_text
  session = submitQuizAnswer(selectQuizAnswer(goToQuestion(session, 1), 0)); // right mcq_audio
  session = submitQuizAnswer(selectQuizAnswer(goToQuestion(session, 2), 'إجابة ١'));
  session = submitQuizAnswer(selectQuizAnswer(goToQuestion(session, 3), 'إجابة ٢'));
  assert.equal(nextUnansweredIndex(session), -1);

  const result = buildQuizResult({
    sectionId: session.sectionId,
    topic: session.topic,
    answers: session.answers,
    questions: session.questions,
    id: 12345,
    date: '2026-12-07T00:00:00.000Z',
  });

  assert.equal(result.correct, 1);
  assert.equal(result.total, 2);
  assert.equal(result.mcqTotal, 2);
  assert.equal(result.essayTotal, 2);
  assert.equal(result.essayCompleted, 2);
  assert.equal(result.totalQuestions, 4);
  assert.deepEqual(result.wrongIds, ['h25-26-nahwu-01']);

  const saved = mutateProgress(emptyProgress(), 'session', result);
  assert.equal(saved.sessions.length, 1);
  assert.equal(saved.sessions[0].essayCompleted, 2);
  assert.deepEqual(saved.wrongIds, ['h25-26-nahwu-01']);

  // Essay-only fallback still satisfies total >= 1 and 0 <= correct <= total
  const essayOnly = buildQuizResult({
    sectionId: 'halaman-25-26',
    topic: 'Essay',
    answers: ['إجابة'],
    questions: [{ id: 'e1', type: 'essay', answer: null, options: [], modelAnswer: 'مرجع' }],
    id: 67890,
  });
  assert.equal(essayOnly.total, 1);
  assert.equal(essayOnly.correct, 0);
  assert.equal(essayOnly.mcqTotal, 0);
  assert.equal(essayOnly.essayCompleted, 1);
  assert.doesNotThrow(() => mutateProgress(emptyProgress(), 'session', essayOnly));
});

test('refreshDraftQuestions restores latest question definitions for review-wrong drafts', () => {
  const sample = questions[0];
  const staleDraft = {
    sectionId: REVIEW_WRONG_SECTION_ID,
    topic: 'Soal Salah',
    questions: [{ id: sample.id, prompt: 'stale' }],
    index: 0,
    answers: [],
    selected: null,
    submitted: false,
  };
  const refreshed = refreshDraftQuestions(staleDraft);
  assert.equal(refreshed.questions[0].prompt, sample.prompt);
});

test('reopenQuizAnswer and cancelEditQuizAnswer allow editing submitted MCQ and essay answers safely', () => {
  let session = createMixedSession();
  // Submit wrong MCQ at index 0
  session = submitQuizAnswer(selectQuizAnswer(session, 1));
  assert.equal(session.submitted, true);
  assert.equal(session.answers[0], 1);

  // Reopen for editing, change selection, then cancel -> reverts to original
  session = reopenQuizAnswer(session);
  assert.equal(session.submitted, false);
  assert.equal(session.editing, true);
  assert.equal(session.selected, 1);
  session = selectQuizAnswer(session, 2);
  session = cancelEditQuizAnswer(session);
  assert.equal(session.submitted, true);
  assert.equal(session.editing, false);
  assert.equal(session.selected, 1);
  assert.equal(session.answers[0], 1);

  // Reopen again and save corrected MCQ answer
  session = reopenQuizAnswer(session);
  session = submitQuizAnswer(selectQuizAnswer(session, 2));
  assert.equal(session.submitted, true);
  assert.equal(session.editing, false);
  assert.equal(session.answers[0], 2);

  // Submit essay, reopen, edit text, and save
  session = goToQuestion(session, 2);
  session = submitQuizAnswer(selectQuizAnswer(session, 'إجابة أولى'));
  assert.equal(session.answers[2], 'إجابة أولى');
  session = reopenQuizAnswer(session);
  assert.equal(session.selected, 'إجابة أولى');
  session = submitQuizAnswer(selectQuizAnswer(session, '  إجابة معدّلة  '));
  assert.equal(session.answers[2], 'إجابة معدّلة');
  assert.equal(session.submitted, true);
});

test('buildSessionFromResult reconstructs a completed session from DB for editing and re-scoring', () => {
  const pool = createMixedSession().questions;
  const savedResult = buildQuizResult({
    sectionId: 'halaman-25-26',
    topic: 'Nahwu',
    answers: [1, 0, 'إجابة قديمة', 'إجابة ثانية'],
    questions: pool,
    id: 999001,
    date: '2026-12-07T01:00:00.000Z',
  });

  let edited = buildSessionFromResult(savedResult, pool, 0);
  assert.ok(edited);
  assert.equal(edited.editingSessionId, 999001);
  assert.equal(edited.originalDate, '2026-12-07T01:00:00.000Z');
  assert.equal(edited.submitted, true);
  assert.deepEqual(edited.answers, [1, 0, 'إجابة قديمة', 'إجابة ثانية']);

  // Fix wrong MCQ #0 and edit essay #2
  edited = submitQuizAnswer(selectQuizAnswer(reopenQuizAnswer(edited), 2));
  edited = goToQuestion(edited, 2);
  edited = submitQuizAnswer(selectQuizAnswer(reopenQuizAnswer(edited), 'إجابة جديدة'));

  const updatedResult = buildQuizResult({
    sectionId: edited.sectionId,
    topic: edited.topic,
    answers: edited.answers,
    questions: edited.questions,
    id: edited.editingSessionId,
    date: edited.originalDate,
    updatedAt: '2026-12-07T02:00:00.000Z',
  });
  assert.equal(updatedResult.id, 999001);
  assert.equal(updatedResult.correct, 2);
  assert.deepEqual(updatedResult.wrongIds, []);
  assert.equal(updatedResult.items[2].selected, 'إجابة جديدة');
  assert.equal(updatedResult.updatedAt, '2026-12-07T02:00:00.000Z');
});

test('halaman-27-30 bank has 22 valid questions across 3 topics with Drive audio IDs', async () => {
  const { THAHARAH_27_30_SECTION_ID, thaharah27_30Questions } = await import('../src/dataHalaman27_30.js');
  assert.equal(THAHARAH_27_30_SECTION_ID, 'halaman-27-30');
  assert.equal(thaharah27_30Questions.length, 22);
  const ids = new Set(thaharah27_30Questions.map((q) => q.id));
  assert.equal(ids.size, 22);

  const audioQs = thaharah27_30Questions.filter((q) => q.type === 'mcq_audio');
  const essayQs = thaharah27_30Questions.filter((q) => q.type === 'essay');
  const textQs = thaharah27_30Questions.filter((q) => q.type === 'mcq_text');
  assert.equal(textQs.length, 12);
  assert.equal(audioQs.length, 6);
  assert.equal(essayQs.length, 4);

  for (const q of [...textQs, ...audioQs]) {
    assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length, `Invalid answer for ${q.id}`);
  }
  for (const q of audioQs) {
    assert.match(q.audioDriveId || '', /^[a-zA-Z0-9_-]{10,80}$/, `Invalid audioDriveId for ${q.id}`);
  }
  for (const q of essayQs) {
    assert.ok(typeof q.modelAnswer === 'string' && q.modelAnswer.trim().length > 20, `Missing modelAnswer for ${q.id}`);
  }
});