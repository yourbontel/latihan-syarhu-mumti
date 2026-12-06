import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  CircleHelp,
  Flame,
  History,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Menu,
  PenLine,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  UserRound,
  Volume2,
  X,
} from 'lucide-react';
import {
  ALL_SECTION_ID,
  THAHARAH_SECTION_ID,
  getQuestionCount,
  getQuestionsForSection,
  getTopics,
  isRemoteSection,
  isRemoteSectionLoaded,
  loadRemoteSection,
  refreshDraftQuestions,
  sections,
} from './data';
import { authenticate, clearAuth, emptyProgress, loadAuth, loadProgress, updateProgress } from './storage';
import {
  buildQuizResult,
  goToQuestion,
  isAnswered,
  isEssayQuestion,
  nextUnansweredIndex,
  restoreQuizSession,
  selectQuizAnswer,
  submitQuizAnswer,
} from './quiz';
import QuestionNavigation from './QuestionNavigation';
import AdminPanel from './AdminPanel';
import './styles.css';

const shuffle = (items) => [...items].sort(() => Math.random() - 0.5);
const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);

const isArabicDominant = (text) => {
  if (typeof text !== 'string') return false;
  const arabicChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latinChars = (text.match(/[A-Za-z]/g) || []).length;
  return arabicChars > 0 && arabicChars >= latinChars;
};

const getSectionShortLabel = (id) => {
  if (id === THAHARAH_SECTION_ID) return 'Hal. 25–26';
  if (id === ALL_SECTION_ID) return 'Hal. 5–24';
  return sections.find((s) => s.id === id)?.title || id;
};

const TOPIC_META_DEFAULT = {
  Nahwu: {
    badge: '01 · نَحْوٌ',
    summary: "Latihan i'rab dan pemahaman struktur kalimat bahasa Arab hal. 5–24",
    cta: 'Mulai latihan Nahwu',
  },
  Shorof: {
    badge: '02 · صَرْفٌ',
    summary: 'Latihan akar kata, wazan, bina, dan perubahan bentuk kata hal. 5–24',
    cta: 'Mulai latihan Shorof',
  },
  'Pelajaran & Pemahaman': {
    badge: '03 · عِلْمٌ',
    summary: "Uji pelajaran, sejarah kitab, dan pemahaman materi Syarh al-Mumti'",
    cta: 'Mulai pemahaman',
  },
};

const TOPIC_META_THAHARAH = {
  Nahwu: {
    badge: '01 · نَحْوٌ',
    summary: "PG teks Arab, PG audio A–D, dan essay i'rab Kitab ath-Thaharah (hal. 25–26)",
    cta: 'Mulai Nahwu hal. 25–26',
  },
  Shorof: {
    badge: '02 · صَرْفٌ',
    summary: 'PG teks Arab, PG audio A–D, dan essay shorof Kitab ath-Thaharah (hal. 25–26)',
    cta: 'Mulai Shorof hal. 25–26',
  },
  'Pelajaran & Pemahaman': {
    badge: '03 · عِلْمٌ',
    summary: 'PG teks Arab, PG audio A–D, dan essay pemahaman Kitab ath-Thaharah',
    cta: 'Mulai pemahaman hal. 25–26',
  },
};

const getTopicMeta = (sectionId, topicName, index, count) => {
  const table = sectionId === THAHARAH_SECTION_ID ? TOPIC_META_THAHARAH : TOPIC_META_DEFAULT;
  return (
    table[topicName] || {
      badge: `0${index + 1}`,
      summary: count ? `${count} soal latihan terstruktur` : 'Latihan terstruktur',
      cta: `Mulai ${topicName}`,
    }
  );
};

const describeTopicBreakdown = (items) => {
  const audioCount = items.filter((q) => q.type === 'mcq_audio').length;
  const essayCount = items.filter((q) => q.type === 'essay').length;
  const textCount = items.length - audioCount - essayCount;
  if (!audioCount && !essayCount) return `${items.length} soal · latihan bertahap`;
  const parts = [`${items.length} soal`];
  if (textCount) parts.push(`${textCount} PG teks`);
  if (audioCount) parts.push(`${audioCount} PG audio`);
  if (essayCount) parts.push(`${essayCount} essay`);
  return parts.join(' · ');
};

function BrandLogo() {
  return (
    <span className="brand-row">
      <span className="brand-mark" aria-hidden="true">
        <BookOpen size={18} />
      </span>
      <span>Mumti Study</span>
    </span>
  );
}

function App() {
  const [screen, setScreen] = useState('login');
  const [activeNav, setActiveNav] = useState('home');
  const [highlightProgress, setHighlightProgress] = useState(false);
  const [user, setUser] = useState(null);
  const [sectionId, setSectionId] = useState(ALL_SECTION_ID);
  const [topic, setTopic] = useState(null);
  const [session, setSession] = useState(null);
  const [progress, setProgress] = useState(emptyProgress);
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState('');
  const [syncError, setSyncError] = useState('');
  const [draftDirty, setDraftDirty] = useState(false);
  const [saveNotification, setSaveNotification] = useState(null);
  const queue = useRef(Promise.resolve());
  const failed = useRef(null);
  const pending = useRef(0);
  const [sidebarOpen, setSidebarOpen] = useState(() => (typeof window === 'undefined' ? true : window.innerWidth > 860));
  const [confirmExit, setConfirmExit] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [draftToDelete, setDraftToDelete] = useState(null);
  const [remoteStatus, setRemoteStatus] = useState({ loading: false, error: '', version: 0 });
  const [startingTopicKey, setStartingTopicKey] = useState('');

  const ensureSectionLoaded = async (targetId, { force = false } = {}) => {
    if (!isRemoteSection(targetId)) return true;
    if (!force && isRemoteSectionLoaded(targetId)) return true;
    setRemoteStatus((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      await loadRemoteSection(targetId, { force });
      setRemoteStatus((prev) => ({ loading: false, error: '', version: prev.version + 1 }));
      return true;
    } catch (error) {
      setRemoteStatus((prev) => ({
        ...prev,
        loading: false,
        error: error.message || 'Gagal memuat modul latihan dari Google Drive.',
      }));
      return false;
    }
  };

  const persist = (action, value) => {
    pending.current += 1;
    setSyncStatus('Menyimpan ke database…');
    const task = queue.current.then(async () => {
      if (failed.current) throw new Error('Penyimpanan tertunda. Klik Coba simpan lagi sebelum melanjutkan.');
      try {
        const next = await updateProgress(action, value);
        setProgress(next);
        setSyncError('');
        return next;
      } catch (error) {
        failed.current = { action, value };
        throw error;
      }
    });
    queue.current = task
      .catch((error) => {
        setSyncError(error.message);
      })
      .finally(() => {
        pending.current -= 1;
        setSyncStatus(failed.current ? 'Belum tersimpan' : pending.current ? 'Menyimpan ke database…' : 'Tersimpan di database');
      });
    return task;
  };

  useEffect(() => {
    (async () => {
      try {
        const account = await loadAuth();
        if (account) {
          const next = await loadProgress();
          setUser(account);
          setProgress(next);
          const initialScreen = account.role === 'admin' ? 'admin' : 'home';
          setScreen(initialScreen);
          setActiveNav(initialScreen);
          setSyncStatus('Tersimpan di database');
        }
      } catch (error) {
        setSyncError(error.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!user || isRemoteSectionLoaded(THAHARAH_SECTION_ID)) return;
    loadRemoteSection(THAHARAH_SECTION_ID)
      .then(() => {
        setRemoteStatus((prev) => ({ ...prev, version: prev.version + 1 }));
      })
      .catch(() => {
        /* Handled explicitly when the user opens the remote module. */
      });
  }, [user]);

  useEffect(() => {
    const warn = (event) => {
      if (pending.current || failed.current || draftDirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [draftDirty]);

  const closeMobileSidebar = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 860) {
      setSidebarOpen(false);
    }
  };

  const startSelection = (id) => {
    setSectionId(id);
    setTopic(null);
    setActiveNav('home');
    setScreen('topics');
    closeMobileSidebar();
    if (isRemoteSection(id)) {
      ensureSectionLoaded(id);
    }
  };

  const startQuiz = async (selectedTopic, targetSectionId = sectionId) => {
    if (!selectedTopic || !targetSectionId) return;
    setSectionId(targetSectionId);
    const savedDraft = progress.drafts?.find((draft) => draft.sectionId === targetSectionId && draft.topic === selectedTopic);
    if (savedDraft) {
      await resumeDraft(savedDraft);
      return;
    }
    const key = `${targetSectionId}:${selectedTopic}`;
    if (isRemoteSection(targetSectionId) && !isRemoteSectionLoaded(targetSectionId)) {
      setStartingTopicKey(key);
      const loaded = await ensureSectionLoaded(targetSectionId);
      setStartingTopicKey('');
      if (!loaded) {
        setTopic(null);
        setScreen('topics');
        return;
      }
    }
    const pool = getQuestionsForSection(targetSectionId).filter((q) => q.topic === selectedTopic);
    if (!pool.length) {
      setRemoteStatus((prev) => ({ ...prev, error: 'Soal untuk topik ini belum tersedia.' }));
      setScreen('topics');
      return;
    }
    const nextSession = restoreQuizSession({
      sectionId: targetSectionId,
      topic: selectedTopic,
      questions: shuffle(pool),
      index: 0,
      answers: [],
      selected: null,
      submitted: false,
    });
    setSession(nextSession);
    setDraftDirty(true);
    setTopic(selectedTopic);
    setScreen('quiz');
  };

  const saveDraft = async (notify = true) => {
    if (!session || pending.current || failed.current) return false;
    if (notify) setSaveNotification(null);
    try {
      await persist('draft', session);
      setDraftDirty(false);
      if (notify) {
        setSaveNotification({
          title: 'Progres berhasil disimpan',
          description: 'Tersimpan di database. Kamu bisa melanjutkan latihan kapan saja.',
        });
      }
      return true;
    } catch {
      return false;
    }
  };

  const exitQuiz = async () => {
    if (draftDirty) {
      const saved = await saveDraft(false);
      if (!saved) return;
    }
    setConfirmExit(false);
    setActiveNav('home');
    setScreen('home');
    closeMobileSidebar();
  };

  const finishQuiz = async (answers, quizQuestions) => {
    const result = buildQuizResult({
      sectionId,
      topic,
      answers,
      questions: quizQuestions,
    });
    try {
      await persist('session', result);
      setDraftDirty(false);
      setSession({ ...session, result, correct: result.correct });
      setScreen('result');
    } catch {
      /* Keep the quiz available for retry. */
    }
  };

  const resumeDraft = async (draft) => {
    if (isRemoteSection(draft.sectionId) && !isRemoteSectionLoaded(draft.sectionId)) {
      try {
        await loadRemoteSection(draft.sectionId);
        setRemoteStatus((prev) => ({ ...prev, version: prev.version + 1 }));
      } catch {
        /* Fallback to questions already stored inside the saved draft. */
      }
    }
    setSectionId(draft.sectionId);
    setTopic(draft.topic);
    setSession(restoreQuizSession(refreshDraftQuestions(draft)));
    setDraftDirty(false);
    setScreen('quiz');
  };

  const answer = (value) => setSession((s) => selectQuizAnswer(s, value));
  const submitAnswer = () => setSession((s) => submitQuizAnswer(s));
  const navigateQuestion = (index) => {
    if (pending.current || failed.current) return;
    setSession((s) => goToQuestion(s, index));
    setDraftDirty(true);
  };

  const nextQuestion = () => {
    const index = nextUnansweredIndex(session);
    if (index === -1) finishQuiz(session.answers, session.questions);
    else navigateQuestion(index);
  };

  const reset = async () => {
    try {
      await persist('reset');
      setScreen('home');
      setActiveNav('home');
    } catch {}
  };

  const login = async (nextUser) => {
    const next = await loadProgress();
    setUser(nextUser);
    setProgress(next);
    setSyncError('');
    setSyncStatus('Tersimpan di database');
    const target = nextUser.role === 'admin' ? 'admin' : 'home';
    setScreen(target);
    setActiveNav(target);
  };

  const logout = async () => {
    await queue.current;
    if (failed.current) return setSyncError('Simpan progres yang tertunda sebelum keluar.');
    try {
      await clearAuth();
      setUser(null);
      setProgress(emptyProgress());
      setSession(null);
      setScreen('login');
    } catch (error) {
      setSyncError(error.message);
    }
  };

  const goHome = () => {
    setActiveNav('home');
    setScreen('home');
    closeMobileSidebar();
  };

  const goProgress = () => {
    setActiveNav('progress');
    setScreen('home');
    closeMobileSidebar();
    window.setTimeout(() => {
      const panel = document.getElementById('ringkasan-progres');
      if (panel) {
        panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setHighlightProgress(true);
        window.setTimeout(() => setHighlightProgress(false), 1200);
      }
    }, 50);
  };

  const goProfile = () => {
    setActiveNav('profile');
    setScreen('profile');
    closeMobileSidebar();
  };

  const goAdmin = () => {
    setActiveNav('admin');
    setScreen('admin');
    closeMobileSidebar();
  };

  if (loading) {
    return (
      <main className="loading-page" role="status" aria-live="polite" aria-atomic="true">
        <div className="loading-content">
          <span className="loading-mark" aria-hidden="true">
            <BookOpen size={28} />
            <span className="loading-ring" />
          </span>
          <h1>Menyiapkan ruang belajarmu…</h1>
          <p>
            Sedang memuat akun dan progres belajar.
            <br />
            Mohon tunggu sebentar.
          </p>
        </div>
      </main>
    );
  }

  const isFocusScreen = screen === 'quiz' || screen === 'result';
  const showSidebarShell = screen !== 'login' && !isFocusScreen;

  return (
    <div className={`app-shell ${screen === 'login' ? 'auth-shell' : ''}`}>
      {showSidebarShell && (
        <>
          <header className="mobile-topbar">
            <div className="mobile-topbar-left">
              <button
                type="button"
                className="mobile-menu-btn"
                onClick={() => setSidebarOpen((open) => !open)}
                aria-label={sidebarOpen ? 'Sembunyikan menu' : 'Buka menu'}
              >
                <Menu size={18} />
              </button>
              <BrandLogo />
            </div>
            <span className="avatar" aria-hidden="true">
              {(user?.name || 'P').slice(0, 1).toUpperCase()}
            </span>
          </header>

          {!sidebarOpen && (
            <button
              type="button"
              className="desktop-sidebar-toggle"
              onClick={() => setSidebarOpen(true)}
              aria-label="Tampilkan navigasi"
              title="Tampilkan navigasi"
            >
              <Menu size={18} />
            </button>
          )}

          <Sidebar
            open={sidebarOpen}
            activeNav={activeNav}
            user={user}
            onClose={() => setSidebarOpen(false)}
            onHome={goHome}
            onProgress={goProgress}
            onProfile={goProfile}
            onAdmin={goAdmin}
            onLogout={() => setConfirmLogout(true)}
          />
        </>
      )}

      <main
        className={
          screen === 'login'
            ? ''
            : isFocusScreen
            ? 'workspace-focus'
            : `workspace ${!sidebarOpen ? 'workspace-expanded' : ''}`
        }
      >
        {screen === 'login' && <Login onLogin={login} />}

        {(syncError || (user && pending.current > 0)) && screen !== 'login' && (
          <div className={`database-status ${syncError ? 'database-status-error' : ''}`} role={syncError ? 'alert' : 'status'}>
            {syncError ? (
              <>
                <div className="database-status-content">
                  <CircleHelp size={18} aria-hidden="true" />
                  <div>
                    <b>Belum tersimpan</b>
                    <p>{syncError}</p>
                  </div>
                </div>
                {failed.current && (
                  <button
                    type="button"
                    className="secondary-button small-button"
                    disabled={pending.current > 0}
                    onClick={async () => {
                      const operation = failed.current;
                      failed.current = null;
                      try {
                        await persist(operation.action, operation.value);
                        if (operation.action === 'draft') {
                          setDraftDirty(false);
                          setSaveNotification({
                            title: 'Progres berhasil disimpan',
                            description: 'Tersimpan di database. Kamu bisa melanjutkan latihan kapan saja.',
                          });
                        }
                      } catch {}
                    }}
                  >
                    Coba simpan lagi
                  </button>
                )}
              </>
            ) : (
              <>
                <LoaderCircle className="saving-spinner" size={16} aria-hidden="true" />
                <span>{syncStatus}</span>
              </>
            )}
          </div>
        )}

        {screen === 'home' && (
          <Home
            progress={progress}
            highlightProgress={highlightProgress}
            remoteVersion={remoteStatus.version}
            startingTopicKey={startingTopicKey}
            onSelect={startSelection}
            onStartTopic={(selectedTopic, targetId = ALL_SECTION_ID) => startQuiz(selectedTopic, targetId)}
            onReset={reset}
            onResume={resumeDraft}
            onDeleteDraft={setDraftToDelete}
          />
        )}

        {screen === 'profile' && <Profile user={user} progress={progress} onHome={goHome} />}

        {screen === 'admin' && <AdminPanel onBack={goHome} />}

        {screen === 'topics' && (
          <Topics
            sectionId={sectionId}
            progress={progress}
            remoteStatus={remoteStatus}
            onRetryLoad={() => ensureSectionLoaded(sectionId, { force: true })}
            onBack={goHome}
            onStart={(selectedTopic) => startQuiz(selectedTopic, sectionId)}
          />
        )}

        {screen === 'quiz' && (
          <Quiz
            session={session}
            draftDirty={draftDirty}
            saving={Boolean(pending.current)}
            onNavigate={navigateQuestion}
            onAnswer={(value) => {
              if (!pending.current && !failed.current) {
                answer(value);
                setDraftDirty(true);
              }
            }}
            onSubmit={() => {
              if (!pending.current && !failed.current) {
                submitAnswer();
                setDraftDirty(true);
              }
            }}
            onNext={() => {
              if (!pending.current && !failed.current) nextQuestion();
            }}
            onSave={() => saveDraft()}
            onBack={() => setConfirmExit(true)}
          />
        )}

        {screen === 'result' && (
          <Result
            session={session}
            onHome={goHome}
            onRetry={() => startQuiz(topic, sectionId)}
          />
        )}
      </main>

      {saveNotification && <SaveNotification notification={saveNotification} onClose={() => setSaveNotification(null)} />}

      {confirmExit && (
        <div
          className="confirm-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirmExit(false);
          }}
        >
          <section
            className="confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-exit-title"
            aria-describedby="confirm-exit-description"
          >
            <span className="confirm-icon">
              <LogOut size={20} />
            </span>
            <h2 id="confirm-exit-title">Keluar dari latihan?</h2>
            <p id="confirm-exit-description">Progres yang belum disimpan akan disimpan sebelum kamu keluar.</p>
            <div className="confirm-actions">
              <button type="button" className="secondary-button" onClick={() => setConfirmExit(false)}>
                Tetap belajar
              </button>
              <button type="button" className="exit-confirm-button" onClick={exitQuiz}>
                Keluar
              </button>
            </div>
          </section>
        </div>
      )}

      {confirmLogout && (
        <div
          className="confirm-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirmLogout(false);
          }}
        >
          <section
            className="confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-logout-title"
            aria-describedby="confirm-logout-description"
          >
            <span className="confirm-icon">
              <LogOut size={20} />
            </span>
            <h2 id="confirm-logout-title">Keluar dari akun?</h2>
            <p id="confirm-logout-description">Kamu perlu masuk kembali untuk melanjutkan belajar.</p>
            <div className="confirm-actions">
              <button type="button" className="secondary-button" onClick={() => setConfirmLogout(false)}>
                Batal
              </button>
              <button
                type="button"
                className="exit-confirm-button"
                onClick={() => {
                  setConfirmLogout(false);
                  logout();
                }}
              >
                Keluar
              </button>
            </div>
          </section>
        </div>
      )}

      {draftToDelete && (
        <div
          className="confirm-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDraftToDelete(null);
          }}
        >
          <section
            className="confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-delete-title"
            aria-describedby="confirm-delete-description"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setDraftToDelete(null);
            }}
          >
            <span className="confirm-icon">
              <X size={20} />
            </span>
            <h2 id="confirm-delete-title">Hapus progres tersimpan?</h2>
            <p id="confirm-delete-description">
              Yakin ingin menghapus progres latihan <b>{draftToDelete.topic}</b>? Progres yang dihapus tidak dapat dikembalikan.
            </p>
            <div className="confirm-actions">
              <button type="button" className="secondary-button" autoFocus onClick={() => setDraftToDelete(null)}>
                Batal
              </button>
              <button
                type="button"
                className="exit-confirm-button"
                onClick={() => {
                  const draft = draftToDelete;
                  setDraftToDelete(null);
                  persist('deleteDraft', { sectionId: draft.sectionId, topic: draft.topic }).catch(() => {});
                }}
              >
                Ya, hapus
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function SaveNotification({ notification, onClose }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => close.current(), 4000);
    return () => window.clearTimeout(timer);
  }, [notification]);

  return (
    <aside className="save-notification" aria-label="Notifikasi penyimpanan">
      <span className="save-notification-icon" aria-hidden="true">
        <Check size={18} />
      </span>
      <div className="save-notification-copy" role="status" aria-live="polite" aria-atomic="true">
        <b>{notification.title}</b>
        <p>{notification.description}</p>
      </div>
      <button type="button" className="save-notification-close" onClick={onClose} aria-label="Tutup notifikasi">
        <X size={16} />
      </button>
      <span key={notification.title} className="save-notification-timer" aria-hidden="true" />
    </aside>
  );
}

function Sidebar({ open, activeNav, user, onClose, onHome, onProgress, onProfile, onAdmin, onLogout }) {
  return (
    <>
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <BrandLogo />
          <button type="button" className="sidebar-close" onClick={onClose} aria-label="Tutup menu">
            <X size={18} />
          </button>
        </div>

        <div className="sidebar-label">Workspace</div>
        <nav className="sidebar-nav">
          <button type="button" className={activeNav === 'home' ? 'active' : ''} onClick={onHome}>
            <LayoutDashboard size={17} /> Beranda
          </button>
          <button type="button" className={activeNav === 'progress' ? 'active' : ''} onClick={onProgress}>
            <History size={17} /> Progres belajar
          </button>
          <button type="button" className={activeNav === 'profile' ? 'active' : ''} onClick={onProfile}>
            <UserRound size={17} /> Profil pelajar
          </button>
          {user?.role === 'admin' && (
            <button type="button" className={activeNav === 'admin' ? 'active' : ''} onClick={onAdmin}>
              <ShieldCheck size={17} /> Superadmin
            </button>
          )}
        </nav>

        <div className="sidebar-spacer" />

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <span className="avatar">{(user?.name || 'P').slice(0, 1).toUpperCase()}</span>
            <span className="sidebar-user-meta">
              <b>{user?.name || 'Peserta'}</b>
              <small>{user?.role === 'admin' ? 'Administrator' : 'Peserta belajar'}</small>
            </span>
          </div>
          <button type="button" className="secondary-button small-button sidebar-logout" onClick={onLogout}>
            <LogOut size={15} /> Keluar akun
          </button>
        </div>
      </aside>
      {open && <button type="button" className="sidebar-overlay" onClick={onClose} aria-label="Tutup menu" />}
    </>
  );
}

function Profile({ user, progress, onHome }) {
  const gradedSessions = progress.sessions.filter((s) => s.mcqTotal !== 0);
  const gradedTotal = gradedSessions.reduce((sum, s) => sum + s.total, 0);
  const correct = gradedSessions.reduce((sum, s) => sum + s.correct, 0);
  const totalAnswered = progress.sessions.reduce((sum, s) => sum + (s.totalQuestions || s.total), 0);
  const last = progress.sessions[0];
  const initials = (user?.name || 'Peserta')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

  return (
    <div className="profile-page">
      <div className="profile-heading">
        <div>
          <p className="eyebrow">
            <UserRound size={14} /> AKUN PELAJAR
          </p>
          <h1>Profil pelajar</h1>
          <p>Identitas akun dan perjalanan belajarmu di Mumti Study.</p>
        </div>
        <button type="button" className="secondary-button" onClick={onHome}>
          <ArrowLeft size={16} /> Beranda
        </button>
      </div>

      <section className="profile-card">
        <div className="profile-avatar">{initials}</div>
        <div className="profile-identity">
          <h2>{user?.name || 'Peserta belajar'}</h2>
          <p>{user?.email || 'Email tidak tersedia'}</p>
          <span className="pill-badge">
            <BookOpen size={13} /> {user?.role === 'admin' ? 'Administrator' : 'Peserta belajar'}
          </span>
        </div>
      </section>

      <section className="profile-progress">
        <div className="profile-section-title">
          <p className="eyebrow">PERJALANAN BELAJAR</p>
          <h2>Ringkasan progres</h2>
        </div>

        <div className="profile-stats">
          <div className="stat-tile">
            <strong>{progress.sessions.length}</strong>
            <span>Sesi selesai</span>
          </div>
          <div className="stat-tile accent">
            <strong>{gradedTotal ? `${pct(correct, gradedTotal)}%` : '—'}</strong>
            <span>Rata-rata benar</span>
          </div>
          <div className="stat-tile">
            <strong>{progress.wrongIds.length || '—'}</strong>
            <span>Soal perlu diulang</span>
          </div>
          <div className="stat-tile">
            <strong>{totalAnswered}</strong>
            <span>Total soal dijawab</span>
          </div>
        </div>

        <div className="profile-last">
          <History size={16} />
          <span>
            {last ? (
              <>
                Latihan terakhir: <b>{last.topic}</b> ·{' '}
                {new Date(last.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
              </>
            ) : (
              'Belum ada sesi latihan. Mulai latihan pertamamu dari beranda.'
            )}
          </span>
        </div>
      </section>
    </div>
  );
}

function Login({ onLogin }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isAdmin = mode === 'admin';
  const isRegister = mode === 'register';

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (isRegister && password !== confirmPassword) return setError('Konfirmasi kata sandi belum sama.');
    setBusy(true);
    setError('');
    try {
      const account = await authenticate({
        action: isRegister ? 'register' : 'login',
        name,
        email,
        password,
      });
      await onLogin(account);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setPassword('');
    setConfirmPassword('');
  };

  return (
    <div className="auth-page">
      <div className="auth-visual">
        <BrandLogo />

        <div className="auth-hero-copy">
          <span className="pill-badge">
            <Sparkles size={13} /> RUANG BELAJAR DIGITAL
          </span>
          <h1>Ilmu yang tumbuh setiap hari</h1>
          <p>
            {isRegister
              ? 'Buat akun untuk mulai latihan dan menjaga ritme belajarmu.'
              : 'Masuk untuk melanjutkan latihan bahasa Arab dan Syarhu Mumti Zadul Mustaqni dengan ritme belajar yang terarah.'}
          </p>

          <div className="auth-quote-card">
            <div className="auth-quote-ar" dir="rtl">
              طَلَبُ الْعِلْمِ
            </div>
            <span className="auth-quote-sub">
              adalah perjalanan yang mulia — 112 soal Nahwu, Shorof, dan Pemahaman
            </span>
          </div>
        </div>

        <div className="auth-metrics">
          <div className="auth-metric">
            <strong>112 Soal</strong>
            <span>Hal. 5–24 &amp; 25–26</span>
          </div>
          <div className="auth-metric">
            <strong>3 Topik Inti</strong>
            <span>Nahwu · Shorof · Ilmu</span>
          </div>
          <div className="auth-metric">
            <strong>Auto Simpan</strong>
            <span>Draft & riwayat DB</span>
          </div>
        </div>
      </div>

      <div className="auth-form-panel">
        <form className="auth-card" onSubmit={submit}>
          <div className="auth-tabs" role="tablist" aria-label="Mode akses akun">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={mode === 'login' ? 'active' : ''}
              onClick={() => switchMode('login')}
            >
              Masuk
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={mode === 'register' ? 'active' : ''}
              onClick={() => switchMode('register')}
            >
              Daftar
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'admin'}
              className={mode === 'admin' ? 'active' : ''}
              onClick={() => switchMode('admin')}
            >
              Superadmin
            </button>
          </div>

          <div className="auth-card-header">
            <h2>{isRegister ? 'Daftar sebagai peserta' : isAdmin ? 'Portal superadmin' : 'Masuk sebagai peserta'}</h2>
            <p className="auth-muted">
              {isRegister
                ? 'Buat akun gratis untuk menyimpan progres latihan.'
                : isAdmin
                ? 'Kelola ruang belajar dari satu tempat.'
                : 'Gunakan akunmu untuk mengakses latihan.'}
            </p>
          </div>

          <div className="auth-fields">
            {isRegister && (
              <label>
                Nama lengkap
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama kamu" />
              </label>
            )}
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={isAdmin ? 'admin@mumti.study' : 'nama@email.com'}
              />
            </label>
            <label>
              Kata sandi
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
              />
            </label>
            {isRegister && (
              <label>
                Konfirmasi kata sandi
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi"
                />
              </label>
            )}
          </div>

          {error && <p className="auth-error">{error}</p>}

          <button className="primary-button auth-submit" type="submit" disabled={busy}>
            {isRegister ? 'Buat akun' : 'Masuk'} <ArrowRight size={16} />
          </button>

          {!isAdmin && (
            <div className="auth-switch-row">
              <button
                className="auth-switch"
                type="button"
                onClick={() => switchMode(isRegister ? 'login' : 'register')}
              >
                {isRegister ? 'Sudah punya akun? Masuk' : 'Belum punya akun? Daftar peserta'}
              </button>
            </div>
          )}

          <p className="demo-hint">
            <ShieldCheck size={14} /> Akun dan progres disimpan aman di database.
          </p>
        </form>
      </div>
    </div>
  );
}

function Home({ progress, highlightProgress, startingTopicKey, onSelect, onStartTopic, onReset, onResume, onDeleteDraft }) {
  const last = progress.sessions[0];
  const gradedSessions = progress.sessions.filter((s) => s.mcqTotal !== 0);
  const total = gradedSessions.reduce((a, s) => a + s.correct, 0);
  const attempted = gradedSessions.reduce((a, s) => a + s.total, 0);
  const mainSection = sections.find((section) => section.id === ALL_SECTION_ID);
  const thaharahSection = sections.find((section) => section.id === THAHARAH_SECTION_ID);
  const mainQuestions = getQuestionsForSection(ALL_SECTION_ID);
  const thaharahQuestions = getQuestionsForSection(THAHARAH_SECTION_ID);
  const totalBankCount = getQuestionCount(ALL_SECTION_ID) + getQuestionCount(THAHARAH_SECTION_ID);

  return (
    <div className="home-page">
      <section className="hero">
        <div className="hero-copy">
          <div>
            <span className="pill-badge">
              <Sparkles size={13} /> LATIHAN TERARAH
            </span>
          </div>
          <h1>Menuntut ilmu, satu soal setiap waktu</h1>
          <p className="hero-text">
            Latih pemahaman bahasa Arab dan Syarhu Mumti Zadul Mustaqni dengan cara yang tenang, terarah, dan konsisten.
          </p>
          <div className="hero-meta">
            <span>
              <Check size={15} /> PG Teks, Audio &amp; Essay · {totalBankCount} Soal
            </span>
            <span>
              <Target size={15} /> Progres tersimpan di database
            </span>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <span className="hero-art-ar" dir="rtl">
            طَلَبُ الْعِلْمِ
          </span>
          <span className="hero-art-sub" dir="rtl">
            طَرِيقٌ إِلَى الْجَنَّةِ
          </span>
        </div>
      </section>

      <section id="ringkasan-progres" className={`progress-panel ${highlightProgress ? 'highlighted' : ''}`}>
        <div className="panel-header">
          <div className="panel-title-group">
            <span className="icon-box">
              <Flame size={18} />
            </span>
            <div>
              <p className="eyebrow">RINGKASAN PROGRES</p>
              <h2>Perjalananmu</h2>
            </div>
          </div>
          <div className="panel-header-actions">
            <span className="pill-badge">
              {progress.sessions.length ? `${progress.sessions.length} sesi selesai` : 'Belum ada sesi'}
            </span>
            {progress.sessions.length > 0 && (
              <button type="button" className="text-button" onClick={onReset}>
                <RotateCcw size={14} /> Reset progres
              </button>
            )}
          </div>
        </div>

        <div className="stats">
          <div className="stat-tile">
            <strong>{progress.sessions.length}</strong>
            <span>Sesi selesai</span>
          </div>
          <div className="stat-tile accent">
            <strong>{attempted ? `${pct(total, attempted)}%` : '—'}</strong>
            <span>Rata-rata benar</span>
          </div>
          <div className="stat-tile">
            <strong>{progress.wrongIds.length || '—'}</strong>
            <span>Perlu diulang</span>
          </div>
          <div className="stat-tile last-session">
            {last ? (
              <>
                <b>
                  {last.topic}{' '}
                  <small>· {new Date(last.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}</small>
                </b>
                <span>Terakhir latihan</span>
              </>
            ) : (
              <>
                <b>
                  Mulai 5 soal pertama <ChevronRight size={15} />
                </b>
                <span>Tips hari ini</span>
              </>
            )}
          </div>
        </div>
      </section>

      {progress.drafts?.length > 0 && (
        <section className="resume-list">
          <div className="resume-heading">
            <p className="eyebrow">PROGRES TERSIMPAN</p>
            <h2>Lanjutkan pelajaran</h2>
          </div>
          {progress.drafts.map((draft) => {
            const checkedCount = draft.answers?.filter((ans, idx) => isAnswered(ans, draft.questions?.[idx])).length || 0;
            return (
              <div className="resume-card" key={`${draft.sectionId}-${draft.topic}`}>
                <div className="resume-card-info">
                  <span className="resume-icon">{String(draft.index + 1).padStart(2, '0')}</span>
                  <span className="resume-card-copy">
                    <b>
                      Lanjutkan {draft.topic}{' '}
                      <span className="resume-section-tag">{getSectionShortLabel(draft.sectionId)}</span>
                    </b>
                    <small>
                      Soal {draft.index + 1} dari {draft.questions.length} · {checkedCount} sudah diperiksa · progres tersimpan
                    </small>
                  </span>
                </div>
                <div className="resume-card-actions">
                  <button type="button" className="primary-button small-button" onClick={() => onResume(draft)}>
                    Lanjutkan sesi <ArrowRight size={15} />
                  </button>
                  <button
                    type="button"
                    className="secondary-button small-button"
                    onClick={() => onDeleteDraft(draft)}
                    aria-label={`Hapus sesi ${draft.topic}`}
                    title="Hapus sesi"
                  >
                    Hapus
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      <section className="rooms-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">MULAI DARI SINI</p>
            <h2>Pilih ruang latihan</h2>
          </div>
          <p className="muted">Tersedia modul Muqoddimah (hal. 5–24) dan Kitab ath-Thaharah (hal. 25–26).</p>
        </div>

        {thaharahSection && (
          <div className="module-group">
            <div className="featured-room-card featured-room-card-highlight">
              <div className="featured-room-copy">
                <div className="featured-room-meta">
                  <span className="pill-badge">{thaharahSection.eyebrow}</span>
                  <span className="pill-badge tone-warning">PG Teks · Audio · Essay</span>
                  <span className="muted">
                    {getQuestionCount(thaharahSection.id)} soal · {thaharahSection.topics.length} topik
                  </span>
                </div>
                <h3>{thaharahSection.title}</h3>
                <p>{thaharahSection.description}</p>
              </div>
              <button type="button" className="primary-button" onClick={() => onSelect(thaharahSection.id)}>
                Buka daftar topik <ArrowRight size={16} />
              </button>
            </div>

            <div className="topic-shortcuts-grid">
              {(thaharahSection.topics || []).map((topicName, index) => {
                const topicItems = thaharahQuestions.filter((q) => q.topic === topicName);
                const count = topicItems.length;
                const meta = getTopicMeta(THAHARAH_SECTION_ID, topicName, index, count);
                const hasDraft = progress.drafts?.some((d) => d.sectionId === THAHARAH_SECTION_ID && d.topic === topicName);
                const isStarting = startingTopicKey === `${THAHARAH_SECTION_ID}:${topicName}`;
                return (
                  <button
                    key={`${THAHARAH_SECTION_ID}-${topicName}`}
                    type="button"
                    className="topic-shortcut-card"
                    disabled={isStarting}
                    onClick={() => onStartTopic(topicName, THAHARAH_SECTION_ID)}
                  >
                    <div className="topic-shortcut-top">
                      <span className="pill-badge">{meta.badge}</span>
                      <span className="muted">{count ? `${count} soal` : 'Hal. 25–26'}</span>
                    </div>
                    <div className="topic-shortcut-body">
                      <h4>{topicName}</h4>
                      <p>{meta.summary}</p>
                    </div>
                    <span className="topic-shortcut-cta">
                      {isStarting ? (
                        <>
                          <LoaderCircle className="saving-spinner" size={15} /> Memuat soal…
                        </>
                      ) : (
                        <>
                          {hasDraft ? `Lanjutkan ${topicName}` : meta.cta} <ArrowRight size={15} />
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {mainSection && (
          <div className="module-group">
            <div className="featured-room-card">
              <div className="featured-room-copy">
                <div className="featured-room-meta">
                  <span className="pill-badge">{mainSection.eyebrow}</span>
                  <span className="muted">
                    {getQuestionCount(mainSection.id)} soal · {mainSection.topics.length} topik
                  </span>
                </div>
                <h3>{mainSection.title}</h3>
                <p>{mainSection.description}</p>
              </div>
              <button type="button" className="secondary-button" onClick={() => onSelect(mainSection.id)}>
                Buka daftar topik <ArrowRight size={16} />
              </button>
            </div>

            <div className="topic-shortcuts-grid">
              {(mainSection.topics || []).map((topicName, index) => {
                const count = mainQuestions.filter((q) => q.topic === topicName).length;
                const meta = getTopicMeta(ALL_SECTION_ID, topicName, index, count);
                const hasDraft = progress.drafts?.some((d) => d.sectionId === ALL_SECTION_ID && d.topic === topicName);
                return (
                  <button
                    key={`${ALL_SECTION_ID}-${topicName}`}
                    type="button"
                    className="topic-shortcut-card"
                    onClick={() => onStartTopic(topicName, ALL_SECTION_ID)}
                  >
                    <div className="topic-shortcut-top">
                      <span className="pill-badge">{meta.badge}</span>
                      <span className="muted">{count} soal</span>
                    </div>
                    <div className="topic-shortcut-body">
                      <h4>{topicName}</h4>
                      <p>{meta.summary}</p>
                    </div>
                    <span className="topic-shortcut-cta">
                      {hasDraft ? `Lanjutkan ${topicName}` : meta.cta} <ArrowRight size={15} />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function Topics({ sectionId, progress, remoteStatus, onRetryLoad, onBack, onStart }) {
  const section = sections.find((s) => s.id === sectionId) || sections[0];
  const remote = isRemoteSection(section.id);
  const remoteLoaded = !remote || isRemoteSectionLoaded(section.id);
  const sectionQuestions = getQuestionsForSection(section.id);
  const topics = getTopics(section.id);

  return (
    <div className="flow-page">
      <div>
        <button type="button" className="back-button" onClick={onBack}>
          <ArrowLeft size={16} /> Kembali ke beranda
        </button>
      </div>

      <div className="flow-intro">
        <div>
          <span className="pill-badge">{section.eyebrow}</span>
        </div>
        <h1>{section.title}</h1>
        <p>Pilih satu pelajaran untuk mulai. Kamu bebas menentukan urutannya.</p>
      </div>

      {remote && !remoteLoaded && remoteStatus.loading ? (
        <div className="remote-state-card" role="status" aria-live="polite">
          <LoaderCircle className="saving-spinner" size={22} />
          <div>
            <b>Memuat soal dari Google Drive…</b>
            <p className="muted">Menyiapkan 22 soal Halaman 25–26 (PG teks, PG audio, dan essay).</p>
          </div>
        </div>
      ) : remote && !remoteLoaded && remoteStatus.error ? (
        <div className="remote-state-card remote-state-error" role="alert">
          <CircleHelp size={22} />
          <div className="remote-state-copy">
            <b>Gagal memuat modul latihan</b>
            <p>{remoteStatus.error}</p>
          </div>
          <button type="button" className="secondary-button small-button" onClick={onRetryLoad}>
            <RotateCcw size={15} /> Coba muat ulang
          </button>
        </div>
      ) : (
        <div className="topic-list">
          {topics.map((t, index) => {
            const topicItems = sectionQuestions.filter((q) => q.topic === t);
            const savedDraft = progress.drafts?.find((d) => d.sectionId === section.id && d.topic === t);
            return (
              <button type="button" className="topic-card" key={t} onClick={() => onStart(t)}>
                <div className="topic-card-left">
                  <span className="topic-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="topic-card-copy">
                    <b>{t}</b>
                    <small>
                      {describeTopicBreakdown(topicItems)}
                      {savedDraft ? ` · Draft aktif (soal ${savedDraft.index + 1}/${savedDraft.questions.length})` : ''}
                    </small>
                  </span>
                </div>
                <span className={savedDraft ? 'primary-button small-button' : 'secondary-button small-button'}>
                  {savedDraft ? 'Lanjutkan' : 'Mulai latihan'} <ArrowRight size={15} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="note-box">
        <CircleHelp size={18} />
        <p>
          <b>Tips belajar</b>
          <br />
          {section.id === THAHARAH_SECTION_ID
            ? "Modul ini memuat soal PG teks bahasa Arab, PG audio (A–D dengan transkrip muraja'ah setelah kirim), dan essay dengan kunci rujukan untuk evaluasi mandiri."
            : 'Kerjakan dengan tenang. Setelah menjawab, baca penjelasan agar setiap soal menjadi bekal baru.'}
        </p>
      </div>
    </div>
  );
}

function Quiz({ session, draftDirty, saving, onNavigate, onAnswer, onSubmit, onNext, onSave, onBack }) {
  const q = session.questions[session.index];
  const questionType = q.type || 'mcq_text';
  const isAudio = questionType === 'mcq_audio';
  const isEssay = isEssayQuestion(q);
  const isCorrect = !isEssay && session.selected === q.answer;
  const answeredCount = session.answers.filter((ans, idx) => isAnswered(ans, session.questions[idx])).length;
  const canSubmit = isAnswered(session.selected, q);
  const progressPct = (answeredCount / session.questions.length) * 100;
  const promptRtl = isArabicDominant(q.prompt);
  const explanationRtl = isArabicDominant(q.explanation);
  const modelAnswerRtl = isArabicDominant(q.modelAnswer);
  const [audioError, setAudioError] = useState(false);

  useEffect(() => {
    setAudioError(false);
  }, [q.id]);

  return (
    <>
      <header className="focus-topbar">
        <div className="focus-topbar-inner">
          <div className="focus-topbar-left">
            <button type="button" className="secondary-button small-button" onClick={onBack}>
              <ArrowLeft size={15} /> Keluar
            </button>
            <span className="quiz-label">
              {getSectionShortLabel(session.sectionId)} · {session.questions.length} soal · {q.topic}
            </span>
          </div>
          <div className="focus-topbar-right">
            <div className="progress-line" aria-hidden="true">
              <span style={{ width: `${progressPct}%` }} />
            </div>
            <span className="quiz-count">
              {String(session.index + 1).padStart(2, '0')} <small>/ {String(session.questions.length).padStart(2, '0')}</small>
            </span>
          </div>
        </div>
        <div className="mobile-progress-strip" aria-hidden="true">
          <span style={{ width: `${progressPct}%` }} />
        </div>
      </header>

      <div className="quiz-page">
        <div className="quiz-focus-grid">
          <div className="question-wrap">
            <div className="question-meta">
              <span className="pill-badge">{q.title}</span>
              {q.type === 'mcq_audio' && (
                <span className="pill-badge tone-neutral">
                  <Volume2 size={13} /> PG Audio
                </span>
              )}
              {q.type === 'essay' && (
                <span className="pill-badge tone-warning">
                  <PenLine size={13} /> Essay
                </span>
              )}
              {q.type === 'mcq_text' && <span className="pill-badge tone-neutral">PG Teks</span>}
              {q.chapter && <span className="chapter">{q.chapter}</span>}
            </div>

            <h1 className={promptRtl ? 'prompt-rtl' : ''} dir={promptRtl ? 'rtl' : 'ltr'}>
              {q.prompt}
            </h1>

            {q.arabic && q.arabic.trim() && (
              <div className="arabic-question" dir="rtl">
                {q.arabic}
              </div>
            )}

            {isAudio && (
              <div className="audio-card">
                <div className="audio-card-head">
                  <span className="audio-card-label">
                    <Volume2 size={16} aria-hidden="true" />
                    Rekaman Soal &amp; Pilihan (A–D)
                  </span>
                  <span className="muted">Putar audio lalu pilih A, B, C, atau D</span>
                </div>
                <audio
                  key={q.id}
                  className="audio-player"
                  controls
                  preload="none"
                  src={`/api/drive-audio?id=${encodeURIComponent(q.audioDriveId || '')}`}
                  onError={() => setAudioError(true)}
                >
                  Browser kamu tidak mendukung pemutar audio.
                </audio>
                {audioError && (
                  <p className="audio-error" role="alert">
                    Audio tidak dapat dimuat saat ini. Periksa koneksi lalu coba putar ulang.
                  </p>
                )}
              </div>
            )}

            {isEssay ? (
              <div className="essay-box">
                <label className="essay-label" htmlFor={`essay-input-${q.id}`}>
                  Jawaban uraian
                </label>
                <textarea
                  id={`essay-input-${q.id}`}
                  className={`essay-input ${session.submitted ? 'submitted' : ''}`}
                  dir="rtl"
                  rows={5}
                  value={typeof session.selected === 'string' ? session.selected : ''}
                  onChange={(event) => !session.submitted && onAnswer(event.target.value)}
                  readOnly={session.submitted}
                  placeholder="اُكْتُبْ إِجَابَتَكَ هُنَا…"
                />
              </div>
            ) : isAudio ? (
              <div className="options options-audio-grid" role="group" aria-label="Pilihan jawaban A sampai D">
                {(q.options?.length ? q.options : ['A', 'B', 'C', 'D']).map((option, i) => {
                  let state = '';
                  if (session.submitted && i === q.answer) state = 'correct';
                  if (session.submitted && i === session.selected && i !== q.answer) state = 'wrong';
                  const letter = String.fromCharCode(65 + i);
                  return (
                    <button
                      type="button"
                      className={`option option-audio ${state} ${session.selected === i ? 'selected' : ''}`}
                      key={`${q.id}-${letter}`}
                      onClick={() => !session.submitted && onAnswer(i)}
                      disabled={session.submitted}
                      aria-pressed={session.selected === i}
                    >
                      <span className="option-audio-letter">{option || letter}</span>
                      {state === 'correct' && <Check className="option-state-inline" size={18} />}
                      {state === 'wrong' && <X className="option-state-inline" size={18} />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="options">
                {(q.options || []).map((option, i) => {
                  let state = '';
                  if (session.submitted && i === q.answer) state = 'correct';
                  if (session.submitted && i === session.selected && i !== q.answer) state = 'wrong';
                  const optionRtl = isArabicDominant(option);
                  return (
                    <button
                      type="button"
                      className={`option ${optionRtl ? 'option-rtl' : ''} ${state} ${session.selected === i ? 'selected' : ''}`}
                      key={`${q.id}-${i}`}
                      onClick={() => !session.submitted && onAnswer(i)}
                      disabled={session.submitted}
                    >
                      <span className="option-letter">{String.fromCharCode(65 + i)}</span>
                      <span
                        className={`option-text ${optionRtl ? 'arabic-option-text' : ''}`}
                        dir={optionRtl ? 'rtl' : 'ltr'}
                      >
                        {option}
                      </span>
                      {state === 'correct' && <Check className="option-state" size={18} />}
                      {state === 'wrong' && <X className="option-state" size={18} />}
                    </button>
                  );
                })}
              </div>
            )}

            {session.submitted ? (
              isEssay ? (
                <section className="model-answer-card" aria-label="Kunci atau jawaban rujukan">
                  <div className="model-answer-head">
                    <span className="feedback-icon model-answer-icon">
                      <BookOpen size={17} />
                    </span>
                    <div>
                      <b>Kunci / Jawaban Rujukan</b>
                      <p className="muted">Bandingkan jawabanmu dengan rujukan berikut untuk evaluasi mandiri.</p>
                    </div>
                  </div>
                  <div
                    className={`model-answer-body ${modelAnswerRtl ? 'arabic-copy' : ''}`}
                    dir={modelAnswerRtl ? 'rtl' : 'ltr'}
                  >
                    {q.modelAnswer}
                  </div>
                </section>
              ) : (
                <>
                  <div className={`feedback ${isCorrect ? 'positive' : 'negative'}`}>
                    <span className="feedback-icon">{isCorrect ? <Check size={17} /> : <CircleHelp size={17} />}</span>
                    <div className="feedback-body">
                      <b>{isCorrect ? 'Jawaban benar.' : 'Belum tepat.'}</b>
                      <p className={explanationRtl ? 'arabic-copy' : ''} dir={explanationRtl ? 'rtl' : 'ltr'}>
                        {q.explanation}
                      </p>
                    </div>
                  </div>

                  {isAudio && (q.audioScript || (Array.isArray(q.optionTranscripts) && q.optionTranscripts.length > 0)) && (
                    <section className="murajaah-card" aria-label="Transkrip muraja'ah">
                      <div className="murajaah-header">
                        <p className="eyebrow">
                          <BookOpen size={13} /> TRANSKRIP MURAJA'AH
                        </p>
                        <span className="muted">Teks rekaman soal &amp; opsi A–D</span>
                      </div>
                      {q.audioScript && (
                        <div className="murajaah-script">
                          <span className="murajaah-label">Naskah soal</span>
                          <p className="arabic-copy" dir="rtl">
                            {q.audioScript}
                          </p>
                        </div>
                      )}
                      {Array.isArray(q.optionTranscripts) && q.optionTranscripts.length > 0 && (
                        <div className="murajaah-options">
                          <span className="murajaah-label">Transkrip pilihan</span>
                          <div className="murajaah-option-list">
                            {q.optionTranscripts.map((transcript, idx) => {
                              const isAnswer = idx === q.answer;
                              const isChosenWrong = idx === session.selected && !isAnswer;
                              return (
                                <div
                                  key={`${q.id}-transcript-${idx}`}
                                  className={`murajaah-option ${isAnswer ? 'is-answer' : ''} ${isChosenWrong ? 'is-chosen-wrong' : ''}`}
                                >
                                  <span className="option-letter">{String.fromCharCode(65 + idx)}</span>
                                  <span className="arabic-copy" dir="rtl">
                                    {transcript}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </section>
                  )}
                </>
              )
            ) : (
              <p className="answer-hint">
                {isEssay
                  ? 'Ketik jawaban uraianmu, lalu kirim untuk melihat kunci rujukan.'
                  : isAudio
                  ? 'Putar rekaman audio lalu pilih satu huruf jawaban (A, B, C, atau D).'
                  : 'Pilih satu jawaban yang paling tepat.'}
              </p>
            )}

            <div className="quiz-actions">
              <button
                type="button"
                className="save-draft-button"
                onClick={onSave}
                disabled={!draftDirty || saving}
                title="Simpan progres ke database"
              >
                {saving ? <LoaderCircle className="saving-spinner" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                {saving ? 'Menyimpan…' : 'Simpan progres'}
              </button>

              {!session.submitted ? (
                <button type="button" className="primary-button" disabled={!canSubmit} onClick={onSubmit}>
                  {isEssay ? 'Kirim jawaban' : 'Periksa jawaban'} <ArrowRight size={16} />
                </button>
              ) : (
                <button type="button" className="primary-button" onClick={onNext}>
                  {answeredCount === session.questions.length ? 'Lihat hasil' : 'Soal berikutnya'} <ArrowRight size={16} />
                </button>
              )}
            </div>
          </div>

          <QuestionNavigation session={session} saving={saving} onNavigate={onNavigate} />
        </div>
      </div>
    </>
  );
}

function Result({ session, onHome, onRetry }) {
  const result = session.result;
  const mcqTotal = typeof result.mcqTotal === 'number' ? result.mcqTotal : result.total;
  const essayTotal = typeof result.essayTotal === 'number' ? result.essayTotal : 0;
  const essayCompleted = typeof result.essayCompleted === 'number' ? result.essayCompleted : 0;
  const score = mcqTotal > 0 ? pct(result.correct, mcqTotal) : 100;

  const essayReviews = (session.questions || [])
    .map((question, index) => ({
      question,
      answer: session.answers?.[index] || '',
    }))
    .filter(({ question }) => isEssayQuestion(question));

  return (
    <>
      <header className="focus-topbar">
        <div className="focus-topbar-inner">
          <BrandLogo />
          <button type="button" className="secondary-button small-button" onClick={onHome}>
            Kembali ke beranda
          </button>
        </div>
      </header>

      <div className="result-page">
        <div className="result-card">
          <div className="result-icon">
            <Trophy size={26} />
          </div>
          <span className="pill-badge">SESI SELESAI</span>
          <h1>Barakallahu fiik.</h1>
          <p className="result-sub">Satu langkah kecil yang berarti dalam perjalanan belajar.</p>

          {mcqTotal > 0 && (
            <div className="score-card">
              <div className="score-ring" style={{ '--score': `${score * 3.6}deg` }}>
                <div>
                  <strong>{score}</strong>
                  <small>%</small>
                </div>
              </div>
              <div className="score-copy">
                <p className="eyebrow">
                  {getSectionShortLabel(result.section)} · {result.topic}
                </p>
                <h2>
                  {result.correct} dari {mcqTotal} {essayTotal > 0 ? 'soal PG benar' : 'jawaban benar'}
                </h2>
                <p>
                  {score >= 80
                    ? 'Pemahamanmu terlihat semakin kuat. Pertahankan ritmenya.'
                    : 'Tidak apa-apa. Tinjau kembali penjelasan dan coba lagi.'}
                </p>
              </div>
            </div>
          )}

          {essayTotal > 0 && (
            <div className="essay-summary-card">
              <div className="essay-summary-head">
                <span className="essay-summary-icon">
                  <PenLine size={18} />
                </span>
                <div>
                  <p className="eyebrow">SOAL ESSAY (EVALUASI MANDIRI)</p>
                  <h3>
                    {essayCompleted} dari {essayTotal} soal essay selesai dikerjakan
                  </h3>
                  <p className="muted">
                    Soal essay tidak dinilai otomatis. Tinjau perbandingan jawabanmu dengan kunci rujukan di bawah ini.
                  </p>
                </div>
              </div>

              {essayReviews.length > 0 && (
                <div className="essay-review-list">
                  {essayReviews.map(({ question, answer }, index) => {
                    const qPromptRtl = isArabicDominant(question.prompt);
                    const modelRtl = isArabicDominant(question.modelAnswer);
                    return (
                      <article key={question.id} className="essay-review-item">
                        <div className="essay-review-meta">
                          <span className="pill-badge tone-warning">
                            Essay {index + 1} · {question.title}
                          </span>
                        </div>
                        <h4 className={qPromptRtl ? 'arabic-copy' : ''} dir={qPromptRtl ? 'rtl' : 'ltr'}>
                          {question.prompt}
                        </h4>
                        {question.arabic && question.arabic.trim() && (
                          <div className="arabic-question essay-review-arabic" dir="rtl">
                            {question.arabic}
                          </div>
                        )}
                        <div className="essay-review-columns">
                          <div className="essay-review-pane">
                            <span className="murajaah-label">Jawabanmu</span>
                            <p className="arabic-copy" dir="rtl">
                              {answer || '— Tidak diisi —'}
                            </p>
                          </div>
                          <div className="essay-review-pane is-reference">
                            <span className="murajaah-label">Kunci / Jawaban Rujukan</span>
                            <p className={modelRtl ? 'arabic-copy' : ''} dir={modelRtl ? 'rtl' : 'ltr'}>
                              {question.modelAnswer}
                            </p>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="result-actions">
            <button type="button" className="primary-button" onClick={onRetry}>
              <RotateCcw size={16} /> Ulangi latihan
            </button>
            <button type="button" className="secondary-button" onClick={onHome}>
              <History size={16} /> Kembali ke beranda
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
