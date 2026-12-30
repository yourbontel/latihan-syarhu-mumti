import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronRight,
  CircleHelp,
  Eye,
  LoaderCircle,
  Mic,
  RotateCcw,
  Search,
  ShieldCheck,
  Target,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { getAllLoadedQuestions, loadRemoteSection, sections as allSections, THAHARAH_SECTION_ID } from './data';
import {
  getAudioAnswerUrl,
  isAnswered,
  isAudioAnswerRef,
  isAudioResponseQuestion,
  isEssayQuestion,
  isOpenResponseQuestion,
} from './quiz';
import { emptyProgress, loadAdminParticipantDetail, loadAdminParticipants, saveAdminOpenReview } from './storage';

const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
const asText = (value, fallback = '') => (typeof value === 'string' ? value : fallback);

function formatSectionLabel(sectionId, rows = []) {
  const resolveId = (raw) => {
    const id = asText(raw).trim().toLowerCase();
    if (!id || id === 'modul') return '';
    if (id === 'ulangi-salah') return 'Ulangi Soal Salah';
    if (id === 'halaman-5-24' || id === 'nahwu' || id === 'shorof' || id === 'pemahaman') {
      return 'Hal. 5–24';
    }
    const pageMatch = id.match(/^halaman-(\d+)-(\d+)$/);
    if (pageMatch) return `Hal. ${pageMatch[1]}–${pageMatch[2]}`;
    const found = allSections.find((item) => item.id.toLowerCase() === id);
    if (found?.title) return found.title;
    return '';
  };

  const direct = resolveId(sectionId);
  if (direct) return direct;

  for (const row of rows) {
    const fromQuestionSection = resolveId(row?.question?.section);
    if (fromQuestionSection) return fromQuestionSection;
    const rowId = asText(row?.id).trim().toLowerCase();
    const idPageMatch = rowId.match(/^h(\d+)-(\d+)-/);
    if (idPageMatch) return `Hal. ${idPageMatch[1]}–${idPageMatch[2]}`;
    if (/^(nahwu|shorof|pemahaman)-\d+$/.test(rowId)) return 'Hal. 5–24';
  }
  return '';
}

const isArabicDominant = (text) => {
  if (typeof text !== 'string') return false;
  const arabicChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latinChars = (text.match(/[A-Za-z]/g) || []).length;
  return arabicChars > 0 && arabicChars >= latinChars;
};

function sanitizeFallbackQuestion(rawQ) {
  if (!rawQ || typeof rawQ !== 'object' || Array.isArray(rawQ)) return null;
  const id = asText(rawQ.id).trim();
  if (!id) return null;
  const prompt = asText(rawQ.prompt);
  if (!prompt && !Array.isArray(rawQ.options)) return null;
  return {
    id,
    type:
      rawQ.type === 'essay' || rawQ.type === 'mcq_audio' || rawQ.type === 'audio_response'
        ? rawQ.type
        : 'mcq_text',
    title: asText(rawQ.title, id),
    prompt: prompt || '(Teks soal tidak tersedia)',
    arabic: asText(rawQ.arabic),
    options: Array.isArray(rawQ.options) ? rawQ.options.map((o) => asText(o)) : [],
    optionTranscripts: Array.isArray(rawQ.optionTranscripts) ? rawQ.optionTranscripts.map((o) => asText(o)) : [],
    answer: Number.isInteger(rawQ.answer) ? rawQ.answer : null,
    modelAnswer: asText(rawQ.modelAnswer),
    unverifiedFallback: true,
  };
}

function summarizeFromLearner(learner) {
  if (learner?.summary && typeof learner.summary === 'object') {
    return learner.summary;
  }
  const sessions = Array.isArray(learner?.progress?.sessions) ? learner.progress.sessions : [];
  const drafts = Array.isArray(learner?.progress?.drafts) ? learner.progress.drafts : [];
  const gradedSessions = sessions.filter((s) => s && s.mcqTotal !== 0);
  const totalQuestions = sessions.reduce((s, item) => s + (Number(item?.totalQuestions ?? item?.total) || 0), 0);
  const gradedTotal = gradedSessions.reduce((s, item) => s + (Number(item?.total) || 0), 0);
  const totalCorrect = gradedSessions.reduce((s, item) => s + (Number(item?.correct) || 0), 0);
  const draftAnswered = drafts.reduce(
    (s, d) => s + (Array.isArray(d?.answers) ? d.answers.filter((ans, idx) => isAnswered(ans, d?.questions?.[idx])).length : 0),
    0
  );
  return {
    sessionsCount: sessions.length,
    draftsCount: drafts.length,
    totalQuestions,
    gradedTotal,
    totalCorrect,
    draftAnswered,
    lastTopic: asText(sessions[0]?.topic) || null,
  };
}

function buildAttempts(progress, questionMap) {
  const safeDrafts = Array.isArray(progress?.drafts) ? progress.drafts : [];
  const drafts = safeDrafts
    .filter((draft) => draft && typeof draft === 'object')
    .map((draft, draftIdx) => {
      const rawQuestions = Array.isArray(draft.questions) ? draft.questions : [];
      const rows = rawQuestions.map((rawQ, index) => {
        const rawId = asText(rawQ?.id, `unknown-${index + 1}`);
        const q = questionMap.get(rawId) || sanitizeFallbackQuestion(rawQ);
        const ans = draft.answers?.[index];
        const answered = q ? isAnswered(ans, q) : false;
        const audioResp = isAudioResponseQuestion(q);
        const essay = isEssayQuestion(q);
        const openResp = audioResp || essay;
        const correct = Boolean(!openResp && q && answered && ans === q.answer);
        return {
          id: rawId,
          number: index + 1,
          question: q,
          selected: answered ? (openResp ? asText(ans) : ans) : null,
          correct,
          status: !answered ? 'unanswered' : audioResp ? 'audio_response' : essay ? 'essay' : correct ? 'correct' : 'wrong',
        };
      });
      const answeredCount = rows.filter((r) => r.status !== 'unanswered').length;
      const correctCount = rows.filter((r) => r.correct).length;
      const essayCount = rows.filter((r) => r.status === 'essay' || r.status === 'audio_response').length;
      const sectionId = asText(draft.sectionId, 'modul');
      const topic = asText(draft.topic, `Draft ${draftIdx + 1}`);
      return {
        key: `draft-${sectionId}-${topic}-${draftIdx}`,
        kind: 'draft',
        sectionId,
        sectionLabel: formatSectionLabel(sectionId, rows),
        topic,
        date: null,
        answeredCount,
        correct: correctCount,
        total: rows.length,
        mcqTotal: rows.filter((r) => !isOpenResponseQuestion(r.question)).length,
        essayCount,
        hasDetails: true,
        rows,
      };
    });

  const safeSessions = Array.isArray(progress?.sessions) ? progress.sessions : [];
  const sessions = safeSessions
    .filter((session) => session && typeof session === 'object')
    .map((session, sIdx) => {
      const hasDetails = Array.isArray(session.items) && session.items.length > 0;
      const rows = hasDetails
        ? session.items
            .filter((item) => item && typeof item === 'object')
            .map((item, index) => {
              const itemId = asText(item.id, `item-${index + 1}`);
              const q = questionMap.get(itemId) || null;
              const audioResp = item.type === 'audio_response' || isAudioResponseQuestion(q);
              const essay = item.type === 'essay' || isEssayQuestion(q);
              if (audioResp || essay) {
                const review =
                  session.openReviews &&
                  typeof session.openReviews === 'object' &&
                  session.openReviews[itemId] &&
                  typeof session.openReviews[itemId] === 'object'
                    ? session.openReviews[itemId]
                    : null;
                return {
                  id: itemId,
                  number: index + 1,
                  question: q,
                  selected: asText(item.selected),
                  correct: false,
                  status: audioResp ? 'audio_response' : 'essay',
                  review,
                };
              }
              const selected = isAnswered(item.selected, q) ? item.selected : null;
              const correct = Boolean(item.correct);
              return {
                id: itemId,
                number: index + 1,
                question: q,
                selected,
                correct,
                status: correct ? 'correct' : 'wrong',
              };
            })
        : (Array.isArray(session.wrongIds) ? session.wrongIds : []).map((id, index) => {
            const safeId = asText(id, `legacy-${index + 1}`);
            return {
              id: safeId,
              number: index + 1,
              question: questionMap.get(safeId) || null,
              selected: null,
              correct: false,
              status: 'wrong',
              legacy: true,
            };
          });

      const total = Number(session.total) || rows.length || 0;
      const correct = Number(session.correct) || 0;
      const mcqTotal = typeof session.mcqTotal === 'number' ? session.mcqTotal : total;
      const essayCount =
        typeof session.essayCompleted === 'number'
          ? session.essayCompleted
          : rows.filter((r) => r.status === 'essay' || r.status === 'audio_response').length;
      const sectionId = asText(session.section, 'modul');
      return {
        key: `session-${asText(String(session.id ?? sIdx))}`,
        kind: 'session',
        sessionId: session.id,
        sectionId,
        sectionLabel: formatSectionLabel(sectionId, rows),
        topic: asText(session.topic, 'Latihan'),
        date: asText(session.date) || null,
        updatedAt: asText(session.updatedAt) || null,
        answeredCount: Number(session.totalQuestions) || total,
        correct,
        total,
        mcqTotal,
        essayCount,
        hasDetails,
        rows,
      };
    });

  return [...drafts, ...sessions];
}

function AdminGradeForm({ userId, sessionId, questionId, review, onSaved }) {
  const [status, setStatus] = useState(review?.status || '');
  const [note, setNote] = useState(review?.note || '');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setStatus(review?.status || '');
    setNote(review?.note || '');
    setFeedback('');
    setError('');
  }, [userId, sessionId, questionId, review?.status, review?.note, review?.gradedAt]);

  const handleSave = async (nextStatus = status, nextNote = note) => {
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const updated = await saveAdminOpenReview({
        userId,
        sessionId,
        questionId,
        status: nextStatus || 'pending',
        note: nextNote,
      });
      if (updated) onSaved(updated);
      setFeedback(nextStatus ? 'Penilaian tersimpan.' : 'Penilaian direset.');
    } catch (err) {
      setError(err?.message || 'Gagal menyimpan penilaian.');
    } finally {
      setSaving(false);
    }
  };

  const noteRtl = isArabicDominant(note);

  return (
    <div className="admin-grade-panel">
      <div className="admin-grade-head">
        <span className="murajaah-label">Penilaian Ustadz / Superadmin</span>
        {review?.status === 'correct' && (
          <span className="pill-badge tone-success">
            <Check size={12} aria-hidden="true" /> Dinilai: Benar
          </span>
        )}
        {review?.status === 'needs_revision' && (
          <span className="pill-badge tone-danger">
            <X size={12} aria-hidden="true" /> Perlu Perbaikan
          </span>
        )}
        {!review?.status && <span className="pill-badge tone-neutral">Belum dinilai</span>}
      </div>
      <div className="admin-grade-buttons">
        <button
          type="button"
          className={`admin-grade-btn is-correct ${status === 'correct' ? 'is-selected' : ''}`}
          disabled={saving}
          onClick={() => setStatus('correct')}
        >
          <Check size={14} aria-hidden="true" /> Benar
        </button>
        <button
          type="button"
          className={`admin-grade-btn is-revision ${status === 'needs_revision' ? 'is-selected' : ''}`}
          disabled={saving}
          onClick={() => setStatus('needs_revision')}
        >
          <X size={14} aria-hidden="true" /> Perlu Perbaikan
        </button>
        {review?.status && (
          <button
            type="button"
            className="secondary-button small-button"
            disabled={saving}
            onClick={() => handleSave('pending', '')}
          >
            Reset
          </button>
        )}
      </div>
      <textarea
        className={`admin-grade-note ${noteRtl ? 'arabic-copy' : ''}`}
        dir={note ? (noteRtl ? 'rtl' : 'ltr') : 'auto'}
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Catatan koreksi untuk peserta (opsional, bisa bahasa Indonesia atau Arab)..."
        disabled={saving}
      />
      <div className="admin-grade-footer">
        <button
          type="button"
          className="primary-button small-button"
          disabled={saving || !status}
          onClick={() => handleSave(status, note)}
        >
          {saving ? <LoaderCircle className="saving-spinner" size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          {saving ? 'Menyimpan…' : 'Simpan penilaian'}
        </button>
        {feedback && <span className="admin-grade-ok">{feedback}</span>}
        {error && <span className="admin-grade-err">{error}</span>}
      </div>
    </div>
  );
}

export default function AdminPanel({ onBack }) {
  const [participants, setParticipants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [detailMap, setDetailMap] = useState({});
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [activeAttemptKey, setActiveAttemptKey] = useState(null);
  const [questionFilter, setQuestionFilter] = useState('all');
  const [remoteVersion, setRemoteVersion] = useState(0);

  const questionMap = useMemo(
    () => new Map(getAllLoadedQuestions().map((q) => [q.id, q])),
    [remoteVersion]
  );

  const fetchParticipants = async () => {
    setLoading(true);
    setError('');
    try {
      const [list] = await Promise.all([
        loadAdminParticipants(),
        loadRemoteSection(THAHARAH_SECTION_ID).then(() => setRemoteVersion((v) => v + 1)).catch(() => {}),
      ]);
      setParticipants(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err.message || 'Gagal memuat data peserta.');
    } finally {
      setLoading(false);
    }
  };

  const fetchParticipantDetail = async (userId) => {
    if (!userId) return;
    setLoadingDetail(true);
    setDetailError('');
    try {
      const detail = await loadAdminParticipantDetail(userId);
      if (detail) {
        setDetailMap((prev) => ({ ...prev, [userId]: detail }));
      }
    } catch (err) {
      setDetailError(err.message || 'Gagal memuat rincian progres peserta.');
    } finally {
      setLoadingDetail(false);
    }
  };

  useEffect(() => {
    fetchParticipants();
  }, []);

  const stats = useMemo(() => {
    let activeCount = 0;
    let totalSessions = 0;
    let totalCorrect = 0;
    let totalAttempted = 0;
    for (const p of participants) {
      const s = summarizeFromLearner(p);
      if (s.sessionsCount > 0 || s.draftsCount > 0) activeCount += 1;
      totalSessions += s.sessionsCount;
      totalCorrect += s.totalCorrect;
      totalAttempted += s.gradedTotal;
    }
    return {
      totalParticipants: participants.length,
      activeCount,
      avgScore: totalAttempted ? `${pct(totalCorrect, totalAttempted)}%` : '—',
      totalSessions,
    };
  }, [participants]);

  const filteredParticipants = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return participants;
    return participants.filter(
      (p) => asText(p.name).toLowerCase().includes(q) || asText(p.email).toLowerCase().includes(q)
    );
  }, [participants, search]);

  const selectedParticipantBase = useMemo(
    () => participants.find((p) => p.id === selectedId) || null,
    [participants, selectedId]
  );

  const selectedParticipant = selectedId ? detailMap[selectedId] || selectedParticipantBase : null;
  const hasFullProgress = Boolean(selectedParticipant && selectedParticipant.progress);

  const attempts = useMemo(
    () => (hasFullProgress ? buildAttempts(selectedParticipant.progress || emptyProgress(), questionMap) : []),
    [hasFullProgress, selectedParticipant, questionMap]
  );

  const activeAttempt = useMemo(
    () => attempts.find((a) => a.key === activeAttemptKey) || attempts[0] || null,
    [attempts, activeAttemptKey]
  );

  const filteredRows = useMemo(() => {
    if (!activeAttempt) return [];
    if (questionFilter === 'all') return activeAttempt.rows;
    return activeAttempt.rows.filter((r) => r.status === questionFilter);
  }, [activeAttempt, questionFilter]);

  const openParticipant = (participant) => {
    setSelectedId(participant.id);
    setActiveAttemptKey(null);
    setQuestionFilter('all');
    setDetailError('');
    if (!participant.progress && !detailMap[participant.id]) {
      fetchParticipantDetail(participant.id);
    }
  };

  if (selectedParticipant) {
    const summary = summarizeFromLearner(selectedParticipant);

    return (
      <div className="admin-page">
        <div>
          <button type="button" className="back-button" onClick={() => setSelectedId(null)}>
            <ArrowLeft size={16} /> Kembali ke daftar peserta
          </button>
        </div>

        <div className="admin-heading">
          <div>
            <p className="eyebrow">
              <Users size={14} /> DETAIL PESERTA
            </p>
            <h1>{asText(selectedParticipant.name, 'Peserta')}</h1>
            <p>
              {asText(selectedParticipant.email)} · {summary.sessionsCount} sesi selesai · Rata-rata{' '}
              {summary.gradedTotal ? `${pct(summary.totalCorrect, summary.gradedTotal)}%` : '—'}
            </p>
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={() => fetchParticipantDetail(selectedParticipant.id)}
            disabled={loadingDetail}
          >
            {loadingDetail ? <LoaderCircle className="saving-spinner" size={15} /> : <RotateCcw size={15} />} Muat ulang
          </button>
        </div>

        {detailError && (
          <div className="database-status database-status-error" role="alert">
            <div className="database-status-content">
              <CircleHelp size={18} aria-hidden="true" />
              <div>
                <b>Gagal memuat detail peserta</b>
                <p>{detailError}</p>
              </div>
            </div>
          </div>
        )}

        {loadingDetail && !hasFullProgress ? (
          <div className="admin-empty" role="status" aria-live="polite">
            <LoaderCircle className="saving-spinner" size={24} />
            <b>Memuat riwayat pengerjaan soal…</b>
          </div>
        ) : attempts.length === 0 ? (
          <div className="admin-empty">
            <BookOpen size={24} />
            <b>Belum ada soal yang dikerjakan</b>
            <p>Peserta ini belum memulai atau menyelesaikan sesi latihan.</p>
          </div>
        ) : (
          <div className="admin-detail-layout">
            <aside className="admin-attempts">
              <div className="admin-panel-label">RIWAYAT & PROGRES LATIHAN ({attempts.length})</div>
              <div className="admin-attempt-list">
                {attempts.map((attempt) => {
                  const isActive = activeAttempt?.key === attempt.key;
                  const parsedDate = attempt.date ? new Date(attempt.date) : null;
                  const validDate = parsedDate && !Number.isNaN(parsedDate.getTime());
                  return (
                    <button
                      type="button"
                      key={attempt.key}
                      className={`admin-attempt-card ${isActive ? 'active' : ''}`}
                      onClick={() => {
                        setActiveAttemptKey(attempt.key);
                        setQuestionFilter('all');
                      }}
                    >
                      <div className="admin-attempt-top">
                        <span className={`pill-badge ${attempt.kind === 'draft' ? '' : 'tone-success'}`}>
                          {attempt.kind === 'draft' ? 'Sedang dikerjakan' : 'Selesai'}
                        </span>
                        <span className="admin-attempt-score">
                          {attempt.kind === 'draft'
                            ? `${attempt.answeredCount}/${attempt.total} dijawab`
                            : `${pct(attempt.correct, attempt.total)}%`}
                        </span>
                      </div>
                      <b>{attempt.topic}</b>
                      {attempt.sectionLabel && (
                        <span className="admin-attempt-section">{attempt.sectionLabel}</span>
                      )}
                      <small>
                        {attempt.kind === 'draft'
                          ? `${attempt.correct} benar dari ${attempt.answeredCount} dijawab`
                          : `${attempt.correct}/${attempt.total} benar${
                              validDate
                                ? ` · ${parsedDate.toLocaleDateString('id-ID', {
                                    day: 'numeric',
                                    month: 'short',
                                    year: 'numeric',
                                  })}`
                                : ''
                            }${attempt.updatedAt ? ' · diedit' : ''}`}
                      </small>
                    </button>
                  );
                })}
              </div>
            </aside>

            {activeAttempt && (
              <section className="admin-questions-panel">
                <div className="admin-questions-header">
                  <div>
                    <p className="eyebrow">
                      {activeAttempt.kind === 'draft' ? 'PROGRES BERLANGSUNG' : 'SESI SELESAI'}
                      {activeAttempt.sectionLabel ? ` · ${activeAttempt.sectionLabel.toUpperCase()}` : ''}
                    </p>
                    <h2>{activeAttempt.topic}</h2>
                    <p className="muted">
                      {activeAttempt.mcqTotal > 0
                        ? `${activeAttempt.correct} benar dari ${activeAttempt.mcqTotal} soal PG`
                        : `${activeAttempt.total} soal`}
                      {activeAttempt.essayCount > 0 ? ` · ${activeAttempt.essayCount} essay` : ''}
                      {activeAttempt.kind === 'draft' ? ` (${activeAttempt.answeredCount} sudah diperiksa)` : ''}
                      {activeAttempt.updatedAt && !Number.isNaN(new Date(activeAttempt.updatedAt).getTime())
                        ? ` · terakhir diedit ${new Date(activeAttempt.updatedAt).toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}`
                        : ''}
                    </p>
                  </div>
                  <div className="admin-filter-pills">
                    <button
                      type="button"
                      className={questionFilter === 'all' ? 'active' : ''}
                      onClick={() => setQuestionFilter('all')}
                    >
                      Semua ({activeAttempt.rows.length})
                    </button>
                    <button
                      type="button"
                      className={questionFilter === 'correct' ? 'active' : ''}
                      onClick={() => setQuestionFilter('correct')}
                    >
                      Benar ({activeAttempt.rows.filter((r) => r.status === 'correct').length})
                    </button>
                    <button
                      type="button"
                      className={questionFilter === 'wrong' ? 'active' : ''}
                      onClick={() => setQuestionFilter('wrong')}
                    >
                      Salah ({activeAttempt.rows.filter((r) => r.status === 'wrong').length})
                    </button>
                    {activeAttempt.rows.some((r) => r.status === 'essay') && (
                      <button
                        type="button"
                        className={questionFilter === 'essay' ? 'active' : ''}
                        onClick={() => setQuestionFilter('essay')}
                      >
                        Essay ({activeAttempt.rows.filter((r) => r.status === 'essay').length})
                      </button>
                    )}
                    {activeAttempt.rows.some((r) => r.status === 'audio_response') && (
                      <button
                        type="button"
                        className={questionFilter === 'audio_response' ? 'active' : ''}
                        onClick={() => setQuestionFilter('audio_response')}
                      >
                        Jawab Audio ({activeAttempt.rows.filter((r) => r.status === 'audio_response').length})
                      </button>
                    )}
                    {activeAttempt.kind === 'draft' && (
                      <button
                        type="button"
                        className={questionFilter === 'unanswered' ? 'active' : ''}
                        onClick={() => setQuestionFilter('unanswered')}
                      >
                        Belum ({activeAttempt.rows.filter((r) => r.status === 'unanswered').length})
                      </button>
                    )}
                  </div>
                </div>

                {!activeAttempt.hasDetails && (
                  <div className="note-box">
                    <CircleHelp size={18} />
                    <p>
                      <b>Sesi versi lama</b>
                      <br />
                      Sesi ini diselesaikan sebelum pencatatan jawaban per soal diaktifkan, sehingga hanya daftar soal yang salah yang tersedia.
                    </p>
                  </div>
                )}

                {filteredRows.length === 0 ? (
                  <div className="admin-empty">
                    <Check size={22} />
                    <b>Tidak ada soal pada filter ini</b>
                    <p>Pilih filter lain untuk melihat soal yang dikerjakan peserta.</p>
                  </div>
                ) : (
                  <div className="admin-question-list">
                    {filteredRows.map((row) => {
                      const q = row.question;
                      if (!q) {
                        return (
                          <article key={`${row.id}-${row.number}`} className="admin-question-card">
                            <div className="admin-question-meta">
                              <span className="pill-badge">Soal #{row.number}</span>
                              <span className="chapter">ID: {row.id}</span>
                            </div>
                            <p className="muted">Data soal tidak ditemukan di bank soal saat ini.</p>
                          </article>
                        );
                      }

                      const audioResponseQuestion = isAudioResponseQuestion(q) || row.status === 'audio_response';
                      const essayQuestion = isEssayQuestion(q);
                      const promptRtl = isArabicDominant(q.prompt);
                      const essayAnsText = asText(row.selected);
                      const essayAnsRtl = essayAnsText ? isArabicDominant(essayAnsText) : false;
                      const audioAnswerUrl = audioResponseQuestion && isAudioAnswerRef(row.selected) ? getAudioAnswerUrl(row.selected) : '';
                      return (
                        <article key={`${row.id}-${row.number}`} className={`admin-question-card ${row.status}`}>
                          <div className="admin-question-meta">
                            <span className="pill-badge">
                              #{row.number} · {asText(q.title, q.id)}
                            </span>
                            <span
                              className={`pill-badge ${
                                row.status === 'correct'
                                  ? 'tone-success'
                                  : row.status === 'wrong'
                                  ? 'tone-danger'
                                  : row.status === 'essay' || row.status === 'audio_response'
                                  ? 'tone-warning'
                                  : 'tone-neutral'
                              }`}
                            >
                              {row.status === 'correct'
                                ? 'Benar'
                                : row.status === 'wrong'
                                ? 'Salah'
                                : row.status === 'audio_response'
                                ? 'Jawab Audio'
                                : row.status === 'essay'
                                ? 'Essay'
                                : 'Belum dijawab'}
                            </span>
                          </div>
                          <h3 className={promptRtl ? 'arabic-copy' : ''} dir={promptRtl ? 'rtl' : 'ltr'}>
                            {asText(q.prompt)}
                          </h3>
                          {q.arabic && (
                            <div className="arabic-question admin-arabic" dir="rtl">
                              {asText(q.arabic)}
                            </div>
                          )}
                          {audioResponseQuestion ? (
                            <div className="admin-essay-review">
                              <div className="admin-essay-box">
                                <span className="murajaah-label">
                                  <Mic size={13} aria-hidden="true" /> Jawaban suara peserta
                                </span>
                                {audioAnswerUrl ? (
                                  <audio className="audio-player" controls preload="metadata" src={audioAnswerUrl}>
                                    Browser tidak mendukung pemutar audio.
                                  </audio>
                                ) : (
                                  <p>— Belum ada rekaman suara —</p>
                                )}
                              </div>
                              {q.modelAnswer && (
                                <div className="admin-essay-box is-reference">
                                  <span className="murajaah-label">Kunci / jawaban rujukan</span>
                                  <p
                                    className={isArabicDominant(q.modelAnswer) ? 'arabic-copy' : ''}
                                    dir={isArabicDominant(q.modelAnswer) ? 'rtl' : 'ltr'}
                                  >
                                    {asText(q.modelAnswer)}
                                  </p>
                                </div>
                              )}
                              {activeAttempt.kind === 'session' && activeAttempt.sessionId != null && (
                                <AdminGradeForm
                                  userId={selectedParticipant.id}
                                  sessionId={activeAttempt.sessionId}
                                  questionId={row.id}
                                  review={row.review}
                                  onSaved={(updated) =>
                                    setDetailMap((prev) => ({ ...prev, [selectedParticipant.id]: updated }))
                                  }
                                />
                              )}
                            </div>
                          ) : essayQuestion ? (
                            <div className="admin-essay-review">
                              <div className="admin-essay-box">
                                <span className="murajaah-label">Jawaban peserta</span>
                                <p className={essayAnsRtl ? 'arabic-copy' : ''} dir={essayAnsText ? (essayAnsRtl ? 'rtl' : 'ltr') : 'ltr'}>
                                  {essayAnsText || '— Belum dijawab —'}
                                </p>
                              </div>
                              {q.modelAnswer && (
                                <div className="admin-essay-box is-reference">
                                  <span className="murajaah-label">Kunci / jawaban rujukan</span>
                                  <p
                                    className={isArabicDominant(q.modelAnswer) ? 'arabic-copy' : ''}
                                    dir={isArabicDominant(q.modelAnswer) ? 'rtl' : 'ltr'}
                                  >
                                    {asText(q.modelAnswer)}
                                  </p>
                                </div>
                              )}
                              {activeAttempt.kind === 'session' && activeAttempt.sessionId != null && (
                                <AdminGradeForm
                                  userId={selectedParticipant.id}
                                  sessionId={activeAttempt.sessionId}
                                  questionId={row.id}
                                  review={row.review}
                                  onSaved={(updated) =>
                                    setDetailMap((prev) => ({ ...prev, [selectedParticipant.id]: updated }))
                                  }
                                />
                              )}
                            </div>
                          ) : (
                            <div className="admin-options">
                              {(Array.isArray(q.options) ? q.options : []).map((opt, idx) => {
                                const optStr = asText(opt);
                                const isChosen = row.selected === idx;
                                const isAnswer = q.answer === idx;
                                const transcript = asText(q.optionTranscripts?.[idx]);
                                const displayText =
                                  q.type === 'mcq_audio' && transcript ? `${optStr} — ${transcript}` : optStr;
                                const optRtl = isArabicDominant(displayText);
                                const cls = [
                                  'admin-option',
                                  isAnswer ? 'is-answer' : '',
                                  isChosen && !isAnswer ? 'is-chosen-wrong' : '',
                                  isChosen && isAnswer ? 'is-chosen-correct' : '',
                                ]
                                  .filter(Boolean)
                                  .join(' ');
                                return (
                                  <div key={`${row.id}-${idx}`} className={cls}>
                                    <span className="option-letter">{String.fromCharCode(65 + idx)}</span>
                                    <span
                                      className={`admin-option-text ${optRtl ? 'arabic-option-text' : ''}`}
                                      dir={optRtl ? 'rtl' : 'ltr'}
                                    >
                                      {displayText}
                                    </span>
                                    {isChosen && (
                                      <span className="admin-option-tag">
                                        {isAnswer ? (
                                          <>
                                            <Check size={14} /> Jawaban peserta
                                          </>
                                        ) : (
                                          <>
                                            <X size={14} /> Pilihan peserta
                                          </>
                                        )}
                                      </span>
                                    )}
                                    {!isChosen && isAnswer && (
                                      <span className="admin-option-tag answer-tag">
                                        <Check size={14} /> Kunci jawaban
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="admin-page">
      <div className="admin-heading">
        <div>
          <p className="eyebrow">
            <ShieldCheck size={14} /> PANEL SUPERADMIN
          </p>
          <h1>Ringkasan kelas.</h1>
          <p>Pantau peserta dan tinjau soal-soal yang dikerjakan beserta jawabannya.</p>
        </div>
        <div className="admin-heading-actions">
          <button type="button" className="secondary-button" onClick={fetchParticipants} disabled={loading}>
            {loading ? <LoaderCircle className="saving-spinner" size={15} /> : <RotateCcw size={15} />} Muat ulang
          </button>
          <button type="button" className="secondary-button" onClick={onBack}>
            <ArrowLeft size={15} /> Lihat ruang belajar
          </button>
        </div>
      </div>

      <div className="admin-stats">
        <div className="admin-stat-card">
          <div className="admin-stat-top">
            <span>Total peserta</span>
            <Users size={18} />
          </div>
          <strong>{stats.totalParticipants}</strong>
        </div>
        <div className="admin-stat-card accent">
          <div className="admin-stat-top">
            <span>Peserta aktif</span>
            <Target size={18} />
          </div>
          <strong>{stats.activeCount}</strong>
        </div>
        <div className="admin-stat-card success">
          <div className="admin-stat-top">
            <span>Rata-rata nilai</span>
            <Trophy size={18} />
          </div>
          <strong>{stats.avgScore}</strong>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-top">
            <span>Total sesi selesai</span>
            <BookOpen size={18} />
          </div>
          <strong>{stats.totalSessions}</strong>
        </div>
      </div>

      {error && (
        <div className="database-status database-status-error" role="alert">
          <div className="database-status-content">
            <CircleHelp size={18} aria-hidden="true" />
            <div>
              <b>Gagal memuat data</b>
              <p>{error}</p>
            </div>
          </div>
        </div>
      )}

      <section className="admin-table-card">
        <div className="table-title">
          <div>
            <p className="eyebrow">PESERTA TERDAFTAR</p>
            <h2>Daftar peserta</h2>
          </div>
          <label className="admin-search">
            <Search size={16} />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama atau email…"
              aria-label="Cari peserta"
            />
          </label>
        </div>

        <div className="table-wrap">
          {loading ? (
            <div className="admin-empty">
              <LoaderCircle className="saving-spinner" size={22} />
              <b>Memuat data peserta…</b>
            </div>
          ) : filteredParticipants.length === 0 ? (
            <div className="admin-empty">
              <Users size={22} />
              <b>{search ? 'Peserta tidak ditemukan' : 'Belum ada peserta terdaftar'}</b>
              <p>{search ? 'Coba kata kunci pencarian lain.' : 'Peserta yang mendaftar akan muncul di sini.'}</p>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Peserta</th>
                  <th>Status</th>
                  <th>Soal dikerjakan</th>
                  <th>Rata-rata nilai</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filteredParticipants.map((learner) => {
                  const s = summarizeFromLearner(learner);
                  const avg = s.gradedTotal ? pct(s.totalCorrect, s.gradedTotal) : null;
                  const statusLabel =
                    s.sessionsCount > 0
                      ? `${s.sessionsCount} sesi selesai`
                      : s.draftsCount > 0
                      ? 'Sedang mengerjakan'
                      : 'Belum mulai';
                  const statusTone =
                    s.sessionsCount > 0 ? 'tone-success' : s.draftsCount > 0 ? '' : 'tone-neutral';

                  return (
                    <tr key={learner.id} className="admin-row-clickable" onClick={() => openParticipant(learner)}>
                      <td>
                        <b>{asText(learner.name, 'Peserta')}</b>
                        <small>{asText(learner.email)}</small>
                      </td>
                      <td>
                        <span className={`pill-badge ${statusTone}`}>{statusLabel}</span>
                      </td>
                      <td>
                        <b>{s.totalQuestions + s.draftAnswered} soal</b>
                        <small>
                          {s.draftsCount > 0
                            ? `${s.draftsCount} progres berlangsung`
                            : s.lastTopic
                            ? `Terakhir: ${s.lastTopic}`
                            : 'Belum ada latihan'}
                        </small>
                      </td>
                      <td>
                        {avg !== null ? (
                          <>
                            <div className="table-progress">
                              <span style={{ width: `${avg}%` }} />
                            </div>
                            <small>
                              {avg}% ({s.totalCorrect}/{s.gradedTotal})
                            </small>
                          </>
                        ) : (
                          <b>—</b>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="secondary-button small-button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openParticipant(learner);
                          }}
                        >
                          <Eye size={14} /> Lihat soal <ChevronRight size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
