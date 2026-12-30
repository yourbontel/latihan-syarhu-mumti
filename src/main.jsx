import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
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
  Mic,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Sun,
  Target,
  Trophy,
  UserRound,
  Volume2,
  X,
} from 'lucide-react';
import {
  ALL_SECTION_ID,
  REVIEW_WRONG_SECTION_ID,
  THAHARAH_27_30_SECTION_ID,
  THAHARAH_31_35_SECTION_ID,
  THAHARAH_36_40_SECTION_ID,
  THAHARAH_41_45_SECTION_ID,
  THAHARAH_SECTION_ID,
  getAllLoadedQuestions,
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
  buildSessionFromResult,
  cancelEditQuizAnswer,
  getAudioAnswerUrl,
  goToQuestion,
  isAnswered,
  isAudioAnswerRef,
  isAudioResponseQuestion,
  isEssayQuestion,
  isOpenResponseQuestion,
  nextUnansweredIndex,
  reopenQuizAnswer,
  restoreQuizSession,
  selectQuizAnswer,
  submitQuizAnswer,
} from './quiz';
import AudioResponseRecorder from './AudioResponseRecorder';
import QuestionNavigation from './QuestionNavigation';
import { clearMemoryAnnotationCache } from './kitabAnnotations';
import './styles.css';

const AdminPanel = lazy(() => import('./AdminPanel'));
const KitabLibrary = lazy(() => import('./KitabLibrary'));
const REVIEW_WRONG_TOPIC = 'Soal Salah';
const SIDEBAR_PREF_KEY = 'mumti_sidebar_open_v1';
const THEME_PREF_KEY = 'mumti_theme_v1';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  try {
    const savedTheme = window.localStorage.getItem(THEME_PREF_KEY);
    if (savedTheme === 'dark' || savedTheme === 'light') {
      document.documentElement.dataset.theme = savedTheme;
    }
  } catch {
    // ignore storage errors
  }
}

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'Terjadi kendala saat menampilkan halaman ini.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="loading-page" role="alert">
          <div className="loading-content">
            <h1>Halaman perlu dimuat ulang</h1>
            <p>{this.state.message}</p>
            <div style={{ marginTop: 18, display: 'flex', justifyContent: 'center', gap: 10 }}>
              <button
                type="button"
                className="primary-button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  if (typeof window !== 'undefined') window.location.reload();
                }}
              >
                <RotateCcw size={16} /> Muat ulang aplikasi
              </button>
            </div>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

const shuffle = (items) => {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};
const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);

const isArabicDominant = (text) => {
  if (typeof text !== 'string') return false;
  const arabicChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latinChars = (text.match(/[A-Za-z]/g) || []).length;
  return arabicChars > 0 && arabicChars >= latinChars;
};

const getSectionShortLabel = (id) => {
  if (id === REVIEW_WRONG_SECTION_ID) return 'Ulangi Salah';
  if (id === THAHARAH_41_45_SECTION_ID) return 'Hal. 41–45';
  if (id === THAHARAH_36_40_SECTION_ID) return 'Hal. 36–40';
  if (id === THAHARAH_31_35_SECTION_ID) return 'Hal. 31–35';
  if (id === THAHARAH_27_30_SECTION_ID) return 'Hal. 27–30';
  if (id === THAHARAH_SECTION_ID) return 'Hal. 25–26';
  if (id === ALL_SECTION_ID) return 'Hal. 5–24';
  return sections.find((s) => s.id === id)?.title || id;
};

function buildRouteHash(screen, activeNav, sectionId) {
  if (screen === 'login') return '#/masuk';
  if (screen === 'profile') return '#/profil';
  if (screen === 'admin') return '#/admin';
  if (screen === 'kitab') return '#/kitab';
  if (screen === 'topics') return `#/modul/${encodeURIComponent(sectionId || ALL_SECTION_ID)}`;
  if (screen === 'quiz') return '#/latihan';
  if (screen === 'result') return '#/hasil';
  return activeNav === 'progress' ? '#/progres' : '#/beranda';
}

function parseRouteHash(rawHash) {
  const cleaned = String(rawHash || '').replace(/^#\/?/, '').trim();
  if (!cleaned || cleaned === 'beranda') return { screen: 'home', activeNav: 'home' };
  if (cleaned === 'masuk') return { screen: 'login', activeNav: 'home' };
  if (cleaned === 'progres') return { screen: 'home', activeNav: 'progress' };
  if (cleaned === 'profil') return { screen: 'profile', activeNav: 'profile' };
  if (cleaned === 'admin') return { screen: 'admin', activeNav: 'admin' };
  if (cleaned === 'kitab') return { screen: 'kitab', activeNav: 'kitab' };
  if (cleaned === 'latihan') return { screen: 'quiz', activeNav: 'home' };
  if (cleaned === 'hasil') return { screen: 'result', activeNav: 'home' };
  if (cleaned.startsWith('modul/')) {
    const id = decodeURIComponent(cleaned.slice('modul/'.length));
    if (sections.some((s) => s.id === id)) {
      return { screen: 'topics', activeNav: 'home', sectionId: id };
    }
  }
  return { screen: 'home', activeNav: 'home' };
}

const TOPIC_META_DEFAULT = {
  Nahwu: {
    num: '01',
    arabic: 'نَحْوٌ',
    summary: "Latihan i'rab dan struktur kalimat bahasa Arab hal. 5–24.",
    cta: 'Mulai Nahwu',
  },
  Shorof: {
    num: '02',
    arabic: 'صَرْفٌ',
    summary: 'Latihan akar kata, wazan, bina, dan perubahan bentuk kata hal. 5–24.',
    cta: 'Mulai Shorof',
  },
  'Pelajaran & Pemahaman': {
    num: '03',
    arabic: 'عِلْمٌ',
    summary: "Uji pelajaran, sejarah kitab, dan pemahaman materi Syarh al-Mumti'.",
    cta: 'Mulai Pemahaman',
  },
};

const TOPIC_META_THAHARAH = {
  Nahwu: {
    num: '01',
    arabic: 'نَحْوٌ',
    summary: "Latihan i'rab dan kaidah kalimat pada teks Kitab ath-Thaharah.",
    cta: 'Mulai Nahwu',
  },
  Shorof: {
    num: '02',
    arabic: 'صَرْفٌ',
    summary: 'Latihan tasrif, wazan, dan perubahan bentuk kata bab ath-Thaharah.',
    cta: 'Mulai Shorof',
  },
  'Pelajaran & Pemahaman': {
    num: '03',
    arabic: 'عِلْمٌ',
    summary: 'Uji pemahaman fikih bersuci, hukum air, dan faedah syarah hal. 25–26.',
    cta: 'Mulai Pemahaman',
  },
};

const TOPIC_META_THAHARAH_27_30 = {
  Nahwu: {
    num: '01',
    arabic: 'نَحْوٌ',
    summary: "Latihan i'rab, jazm, dan struktur kalimat pada Bab al-Miyah (hal. 27–30).",
    cta: 'Mulai Nahwu',
  },
  Shorof: {
    num: '02',
    arabic: 'صَرْفٌ',
    summary: 'Latihan wazan fa\'ul, isim manqus, masdar, dan musytaq hal. 27–30.',
    cta: 'Mulai Shorof',
  },
  'Pelajaran & Pemahaman': {
    num: '03',
    arabic: 'عِلْمٌ',
    summary: 'Uji pemahaman definisi najis, air thahur, tayammum, dan hal. 27–30.',
    cta: 'Mulai Pemahaman',
  },
};

const makeThaharahTopicMeta = (nahwuSummary, shorofSummary, pemahamanSummary) => ({
  Nahwu: {
    num: '01',
    arabic: 'نَحْوٌ',
    summary: nahwuSummary,
    cta: 'Mulai Nahwu',
  },
  Shorof: {
    num: '02',
    arabic: 'صَرْفٌ',
    summary: shorofSummary,
    cta: 'Mulai Shorof',
  },
  'Pelajaran & Pemahaman': {
    num: '03',
    arabic: 'عِلْمٌ',
    summary: pemahamanSummary,
    cta: 'Mulai Pemahaman',
  },
});

const TOPIC_META_THAHARAH_31_35 = makeThaharahTopicMeta(
  "Latihan khabar laisa, la nafiyah lil-jinsi, tamyiz 'adad, & maf'ul li-ajlih (hal. 31–35).",
  "Latihan isim fa'il, isim makan, ajwaf wawi, & ya' nisbah (hal. 31–35).",
  "Uji pemahaman istihalah, ta'lil bil-khilaf, garam air/mineral, & air berubah (hal. 31–35)."
);

const TOPIC_META_THAHARAH_36_40 = makeThaharahTopicMeta(
  "Latihan jumlah mu'taridhah, tamyiz rithl, fi'il taukid, & i'rab hadis air (hal. 36–40).",
  'Latihan isim marrah, majhul khumasi, mitsal wawi, & masdar mimi (hal. 36–40).',
  "Uji pemahaman air musta'mal, kadar dua qullah, & mazhab mutaqaddimin/muta'akhkhirin (hal. 36–40)."
);

const TOPIC_META_THAHARAH_41_45 = makeThaharahTopicMeta(
  "Latihan fa'il mu'akhkhar, mamnu' minash-sharf, jazm mu'tal, & maf'ul muthlaq (hal. 41–45).",
  "Latihan isim maf'ul, isim makan ajwaf, shighah muntahal jumu', & tafa'ul (hal. 41–45).",
  "Uji tarjih Ibnu Taimiyah, mashani' Makkah, 7 syarat khalwah, & hadis Maimunah (hal. 41–45)."
);

const getTopicMeta = (sectionId, topicName, index, count) => {
  const table =
    sectionId === THAHARAH_41_45_SECTION_ID
      ? TOPIC_META_THAHARAH_41_45
      : sectionId === THAHARAH_36_40_SECTION_ID
      ? TOPIC_META_THAHARAH_36_40
      : sectionId === THAHARAH_31_35_SECTION_ID
      ? TOPIC_META_THAHARAH_31_35
      : sectionId === THAHARAH_27_30_SECTION_ID
      ? TOPIC_META_THAHARAH_27_30
      : sectionId === THAHARAH_SECTION_ID
      ? TOPIC_META_THAHARAH
      : TOPIC_META_DEFAULT;
  return (
    table[topicName] || {
      num: String(index + 1).padStart(2, '0'),
      arabic: '',
      summary: count ? `${count} soal latihan terstruktur.` : 'Latihan terstruktur.',
      cta: `Mulai ${topicName}`,
    }
  );
};

const formatDateShort = (iso) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
};

const describeTopicBreakdown = (items) => {
  const audioCount = items.filter((q) => q.type === 'mcq_audio').length;
  const audioResponseCount = items.filter((q) => q.type === 'audio_response').length;
  const essayCount = items.filter((q) => q.type === 'essay').length;
  const textCount = items.length - audioCount - audioResponseCount - essayCount;
  if (!audioCount && !audioResponseCount && !essayCount) return `${items.length} soal · latihan bertahap`;
  const parts = [`${items.length} soal`];
  if (textCount) parts.push(`${textCount} PG teks`);
  if (audioCount) parts.push(`${audioCount} PG audio`);
  if (audioResponseCount) parts.push(`${audioResponseCount} jawab audio`);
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
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window === 'undefined') return true;
    if (window.innerWidth <= 860) return false;
    try {
      const saved = window.localStorage.getItem(SIDEBAR_PREF_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // ignore storage errors
    }
    return true;
  });

  const [theme, setTheme] = useState(() => {
    if (typeof window === 'undefined') return 'light';
    try {
      const saved = window.localStorage.getItem(THEME_PREF_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.theme = theme;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#171A21' : '#EBE8E1');
    }
    try {
      window.localStorage.setItem(THEME_PREF_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth <= 860) return;
    try {
      window.localStorage.setItem(SIDEBAR_PREF_KEY, String(sidebarOpen));
    } catch {
      // ignore storage errors
    }
  }, [sidebarOpen]);
  const [confirmExit, setConfirmExit] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [draftToDelete, setDraftToDelete] = useState(null);
  const [remoteStatus, setRemoteStatus] = useState({ loading: false, error: '', version: 0 });
  const [startingTopicKey, setStartingTopicKey] = useState('');
  const routingFromHash = useRef(false);
  const hashInitialized = useRef(false);
  const latestRouteState = useRef({ screen: 'login', user: null, session: null });
  latestRouteState.current = { screen, user, session };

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
          const parsed = typeof window !== 'undefined' ? parseRouteHash(window.location.hash) : { screen: 'home', activeNav: 'home' };
          let initialScreen = account.role === 'admin' ? 'admin' : 'home';
          let initialNav = initialScreen;
          let initialSection = ALL_SECTION_ID;
          if (parsed.screen === 'profile') {
            initialScreen = 'profile';
            initialNav = 'profile';
          } else if (parsed.screen === 'kitab') {
            initialScreen = 'kitab';
            initialNav = 'kitab';
          } else if (parsed.screen === 'admin' && account.role === 'admin') {
            initialScreen = 'admin';
            initialNav = 'admin';
          } else if (parsed.screen === 'topics' && parsed.sectionId) {
            initialScreen = 'topics';
            initialNav = 'home';
            initialSection = parsed.sectionId;
            setSectionId(parsed.sectionId);
            if (isRemoteSection(parsed.sectionId)) ensureSectionLoaded(parsed.sectionId);
          } else if (parsed.screen === 'home' && parsed.activeNav === 'progress') {
            initialScreen = 'home';
            initialNav = 'progress';
          }
          setScreen(initialScreen);
          setActiveNav(initialNav);
          setSyncStatus('Tersimpan di database');
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', buildRouteHash(initialScreen, initialNav, initialSection));
          }
        } else if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', '#/masuk');
        }
      } catch (error) {
        setSyncError(error.message);
      } finally {
        hashInitialized.current = true;
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || loading || !hashInitialized.current) return;
    if (routingFromHash.current) {
      routingFromHash.current = false;
      return;
    }
    const targetHash = buildRouteHash(screen, activeNav, sectionId);
    if (window.location.hash !== targetHash) {
      window.history.pushState(null, '', targetHash);
    }
  }, [screen, activeNav, sectionId, loading]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onHashChange = () => {
      const current = latestRouteState.current;
      if (!current.user) {
        if (window.location.hash !== '#/masuk') {
          window.history.replaceState(null, '', '#/masuk');
        }
        return;
      }
      const parsed = parseRouteHash(window.location.hash);
      if (current.screen === 'quiz' && parsed.screen !== 'quiz') {
        window.history.pushState(null, '', '#/latihan');
        setConfirmExit(true);
        return;
      }
      routingFromHash.current = true;
      if (parsed.screen === 'profile') {
        setActiveNav('profile');
        setScreen('profile');
      } else if (parsed.screen === 'kitab') {
        setActiveNav('kitab');
        setScreen('kitab');
      } else if (parsed.screen === 'admin' && current.user.role === 'admin') {
        setActiveNav('admin');
        setScreen('admin');
      } else if (parsed.screen === 'topics' && parsed.sectionId) {
        setSectionId(parsed.sectionId);
        setTopic(null);
        setActiveNav('home');
        setScreen('topics');
        if (isRemoteSection(parsed.sectionId)) ensureSectionLoaded(parsed.sectionId);
      } else if (parsed.screen === 'result' && current.session?.result) {
        setScreen('result');
      } else if (parsed.screen === 'home' && parsed.activeNav === 'progress') {
        setActiveNav('progress');
        setScreen('home');
        window.setTimeout(() => {
          const panel = document.getElementById('ringkasan-progres');
          if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 50);
      } else {
        setActiveNav('home');
        setScreen('home');
        if (window.location.hash !== '#/beranda') {
          window.history.replaceState(null, '', '#/beranda');
        }
      }
      closeMobileSidebar();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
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

  const startReviewWrong = async () => {
    const wrongIds = progress.wrongIds || [];
    if (!wrongIds.length) return;
    const savedDraft = progress.drafts?.find(
      (draft) => draft.sectionId === REVIEW_WRONG_SECTION_ID && draft.topic === REVIEW_WRONG_TOPIC
    );
    if (savedDraft) {
      await resumeDraft(savedDraft);
      return;
    }
    const loadedIds = new Set(getAllLoadedQuestions().map((q) => q.id));
    const needsRemote = wrongIds.some((id) => !loadedIds.has(id));
    if (needsRemote && !isRemoteSectionLoaded(THAHARAH_SECTION_ID)) {
      setStartingTopicKey('review-wrong');
      await ensureSectionLoaded(THAHARAH_SECTION_ID);
      setStartingTopicKey('');
    }
    const wrongSet = new Set(wrongIds);
    const pool = getAllLoadedQuestions().filter((q) => wrongSet.has(q.id));
    if (!pool.length) {
      setSyncError('Daftar soal yang perlu diulang tidak ditemukan pada bank soal saat ini.');
      return;
    }
    setSectionId(REVIEW_WRONG_SECTION_ID);
    setTopic(REVIEW_WRONG_TOPIC);
    setSession(
      restoreQuizSession({
        sectionId: REVIEW_WRONG_SECTION_ID,
        topic: REVIEW_WRONG_TOPIC,
        questions: shuffle(pool),
        index: 0,
        answers: [],
        selected: null,
        submitted: false,
      })
    );
    setDraftDirty(true);
    setScreen('quiz');
    closeMobileSidebar();
  };

  const saveDraft = async (notify = true) => {
    if (!session || session.editingSessionId || pending.current || failed.current) return false;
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
    if (session?.editingSessionId) {
      setConfirmExit(false);
      setDraftDirty(false);
      setActiveNav('home');
      setScreen('home');
      closeMobileSidebar();
      return;
    }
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
    const isEditingSaved = Boolean(session?.editingSessionId);
    const result = buildQuizResult({
      sectionId: session?.sectionId || sectionId,
      topic: session?.topic || topic,
      answers,
      questions: quizQuestions,
      ...(isEditingSaved
        ? {
            id: session.editingSessionId,
            date: session.originalDate || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }
        : {}),
    });
    try {
      await persist('session', result);
      setDraftDirty(false);
      setSession({
        ...session,
        answers,
        editing: false,
        editingSessionId: result.id,
        originalDate: result.date,
        result,
        correct: result.correct,
      });
      setSaveNotification({
        title: isEditingSaved ? 'Perubahan jawaban tersimpan' : 'Hasil latihan tersimpan',
        description: isEditingSaved
          ? 'Jawaban terbaru dan skor sudah diperbarui di database.'
          : 'Jawabanmu tersimpan di database dan tetap bisa diedit kapan saja.',
      });
      setScreen('result');
    } catch {
      /* Keep the quiz available for retry. */
    }
  };

  const editSavedSession = async (savedResult, initialIndex = 0, openForEdit = false) => {
    if (!savedResult || !Array.isArray(savedResult.items) || !savedResult.items.length) return;
    const loadedIds = new Set(getAllLoadedQuestions().map((q) => q.id));
    const needsRemote =
      savedResult.section === THAHARAH_SECTION_ID ||
      savedResult.section === REVIEW_WRONG_SECTION_ID ||
      savedResult.items.some((item) => !loadedIds.has(item.id));
    if (needsRemote && !isRemoteSectionLoaded(THAHARAH_SECTION_ID)) {
      setStartingTopicKey(`edit-${savedResult.id}`);
      await ensureSectionLoaded(THAHARAH_SECTION_ID);
      setStartingTopicKey('');
    }
    let nextSession = buildSessionFromResult(savedResult, getAllLoadedQuestions(), initialIndex);
    if (!nextSession) {
      setSyncError('Detail soal untuk sesi ini tidak ditemukan pada bank soal saat ini.');
      return;
    }
    if (openForEdit) {
      nextSession = reopenQuizAnswer(nextSession);
    }
    setSectionId(savedResult.section);
    setTopic(savedResult.topic);
    setSession(nextSession);
    setDraftDirty(false);
    setScreen('quiz');
    closeMobileSidebar();
  };

  const resumeDraft = async (draft) => {
    const needsThaharah =
      (isRemoteSection(draft.sectionId) || draft.sectionId === REVIEW_WRONG_SECTION_ID) &&
      !isRemoteSectionLoaded(THAHARAH_SECTION_ID);
    if (needsThaharah) {
      try {
        await loadRemoteSection(THAHARAH_SECTION_ID);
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
  const reopenAnswer = () => {
    if (pending.current || failed.current) return;
    setSession((s) => reopenQuizAnswer(s));
  };
  const cancelEditAnswer = () => {
    if (pending.current || failed.current) return;
    setSession((s) => cancelEditQuizAnswer(s));
  };
  const navigateQuestion = (index) => {
    if (pending.current || failed.current) return;
    setSession((s) => goToQuestion(s, index));
    if (!session?.editingSessionId) setDraftDirty(true);
  };

  const nextQuestion = () => {
    const index = nextUnansweredIndex(session);
    if (index === -1) finishQuiz(session.answers, session.questions);
    else navigateQuestion(index);
  };

  const reset = async () => {
    setConfirmReset(false);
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
      clearMemoryAnnotationCache();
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

  const goKitab = () => {
    setActiveNav('kitab');
    setScreen('kitab');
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
      <a href="#main-workspace" className="skip-link">
        Loncat ke konten utama
      </a>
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
            <div className="mobile-topbar-right">
              <button
                type="button"
                className="mobile-menu-btn"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Mode terang' : 'Mode malam'}
                title={theme === 'dark' ? 'Mode terang' : 'Mode malam'}
              >
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              </button>
              <span className="avatar" aria-hidden="true">
                {(user?.name || 'P').slice(0, 1).toUpperCase()}
              </span>
            </div>
          </header>

          {!sidebarOpen && (
            <button
              type="button"
              className="desktop-sidebar-toggle"
              onClick={() => setSidebarOpen(true)}
              aria-label="Tampilkan menu"
              title="Tampilkan menu"
            >
              <PanelLeftOpen size={18} />
            </button>
          )}

          <Sidebar
            open={sidebarOpen}
            activeNav={activeNav}
            user={user}
            theme={theme}
            onToggleTheme={toggleTheme}
            onClose={() => setSidebarOpen(false)}
            onHome={goHome}
            onKitab={goKitab}
            onProgress={goProgress}
            onProfile={goProfile}
            onAdmin={goAdmin}
            onLogout={() => setConfirmLogout(true)}
          />
        </>
      )}

      <main
        id="main-workspace"
        className={
          screen === 'login'
            ? ''
            : isFocusScreen
            ? 'workspace-focus'
            : `workspace ${!sidebarOpen ? 'workspace-expanded' : ''}`
        }
      >
        {screen === 'login' && (
          <Login onLogin={login} initialError={syncError} theme={theme} onToggleTheme={toggleTheme} />
        )}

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
                        } else if (operation.action === 'session') {
                          setDraftDirty(false);
                          setSession((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  editing: false,
                                  editingSessionId: operation.value.id,
                                  originalDate: operation.value.date,
                                  result: operation.value,
                                  correct: operation.value.correct,
                                }
                              : {
                                  sectionId: operation.value.section,
                                  topic: operation.value.topic,
                                  questions: [],
                                  answers: [],
                                  editingSessionId: operation.value.id,
                                  originalDate: operation.value.date,
                                  result: operation.value,
                                  correct: operation.value.correct,
                                }
                          );
                          setScreen('result');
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
            onReviewWrong={startReviewWrong}
            onEditSession={(savedResult) => editSavedSession(savedResult)}
            onReset={() => setConfirmReset(true)}
            onResume={resumeDraft}
            onDeleteDraft={setDraftToDelete}
          />
        )}

        {screen === 'profile' && (
          <Profile
            user={user}
            progress={progress}
            startingTopicKey={startingTopicKey}
            onReviewWrong={startReviewWrong}
            onEditSession={(savedResult) => editSavedSession(savedResult)}
            onHome={goHome}
          />
        )}

        {screen === 'admin' && (
          <Suspense
            fallback={
              <div className="lazy-panel-fallback" role="status" aria-live="polite">
                <LoaderCircle className="saving-spinner" size={20} aria-hidden="true" />
                <span>Memuat panel superadmin…</span>
              </div>
            }
          >
            <AdminPanel onBack={goHome} />
          </Suspense>
        )}

        {screen === 'kitab' && (
          <Suspense
            fallback={
              <div className="lazy-panel-fallback" role="status" aria-live="polite">
                <LoaderCircle className="saving-spinner" size={20} aria-hidden="true" />
                <span>Memuat Pustaka & Pembaca Kitab…</span>
              </div>
            }
          >
            <KitabLibrary
              user={user}
              theme={theme}
              onToggleTheme={toggleTheme}
              onBack={goHome}
              onOpenQuizSection={startSelection}
            />
          </Suspense>
        )}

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
            theme={theme}
            onToggleTheme={toggleTheme}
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
            onReopen={reopenAnswer}
            onCancelEdit={cancelEditAnswer}
            onNext={() => {
              if (!pending.current && !failed.current) nextQuestion();
            }}
            onSave={() => saveDraft()}
            onSaveEdited={() => {
              if (!pending.current && !failed.current) finishQuiz(session.answers, session.questions);
            }}
            onViewResult={() => {
              if (!pending.current && !failed.current && session?.result) setScreen('result');
            }}
            onBack={() => {
              if (session?.editingSessionId && !draftDirty && !session.editing) {
                exitQuiz();
              } else {
                setConfirmExit(true);
              }
            }}
          />
        )}

        {screen === 'result' && (
          <Result
            session={session}
            remainingWrongCount={progress.wrongIds?.length || 0}
            startingTopicKey={startingTopicKey}
            theme={theme}
            onToggleTheme={toggleTheme}
            onHome={goHome}
            onEditAnswers={(questionIndex = 0, openForEdit = false) => {
              if (session?.result) editSavedSession(session.result, questionIndex, openForEdit);
            }}
            onRetry={() => {
              if (session?.sectionId === REVIEW_WRONG_SECTION_ID) startReviewWrong();
              else startQuiz(topic, sectionId);
            }}
          />
        )}
      </main>

      {saveNotification && <SaveNotification notification={saveNotification} onClose={() => setSaveNotification(null)} />}

      {confirmExit && (
        <ConfirmDialog
          id="confirm-exit"
          icon={<LogOut size={20} />}
          title={session?.editingSessionId ? 'Keluar dari mode edit?' : 'Keluar dari latihan?'}
          description={
            session?.editingSessionId
              ? 'Perubahan jawaban yang belum disimpan ke database akan dibatalkan.'
              : 'Progres yang belum disimpan akan disimpan sebelum kamu keluar.'
          }
          cancelLabel={session?.editingSessionId ? 'Lanjutkan edit' : 'Tetap belajar'}
          confirmLabel={session?.editingSessionId ? 'Keluar tanpa simpan' : 'Keluar'}
          onCancel={() => setConfirmExit(false)}
          onConfirm={exitQuiz}
        />
      )}

      {confirmLogout && (
        <ConfirmDialog
          id="confirm-logout"
          icon={<LogOut size={20} />}
          title="Keluar dari akun?"
          description="Kamu perlu masuk kembali untuk melanjutkan belajar."
          cancelLabel="Batal"
          confirmLabel="Keluar"
          onCancel={() => setConfirmLogout(false)}
          onConfirm={() => {
            setConfirmLogout(false);
            logout();
          }}
        />
      )}

      {confirmReset && (
        <ConfirmDialog
          id="confirm-reset"
          icon={<RotateCcw size={20} />}
          title="Reset seluruh progres belajar?"
          description="Semua riwayat sesi, draft tersimpan, dan daftar soal perlu diulang akan dihapus permanen dari akunmu."
          cancelLabel="Batal"
          confirmLabel="Ya, reset semua"
          onCancel={() => setConfirmReset(false)}
          onConfirm={reset}
        />
      )}

      {draftToDelete && (
        <ConfirmDialog
          id="confirm-delete"
          icon={<X size={20} />}
          title="Hapus progres tersimpan?"
          description={
            <>
              Yakin ingin menghapus progres latihan <b>{draftToDelete.topic}</b>? Progres yang dihapus tidak dapat dikembalikan.
            </>
          }
          cancelLabel="Batal"
          confirmLabel="Ya, hapus"
          onCancel={() => setDraftToDelete(null)}
          onConfirm={() => {
            const draft = draftToDelete;
            setDraftToDelete(null);
            persist('deleteDraft', { sectionId: draft.sectionId, topic: draft.topic }).catch(() => {});
          }}
        />
      )}
    </div>
  );
}

function ConfirmDialog({ id, icon, title, description, cancelLabel, confirmLabel, onCancel, onConfirm }) {
  const cancelRef = useRef(onCancel);
  const dialogRef = useRef(null);
  cancelRef.current = onCancel;
  useEffect(() => {
    const previousFocus = typeof document !== 'undefined' ? document.activeElement : null;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelRef.current();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    };
  }, []);

  return (
    <div
      className="confirm-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
      >
        <span className="confirm-icon" aria-hidden="true">
          {icon}
        </span>
        <h2 id={`${id}-title`}>{title}</h2>
        <p id={`${id}-description`}>{description}</p>
        <div className="confirm-actions">
          <button type="button" className="secondary-button" autoFocus onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="exit-confirm-button" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </section>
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

function Sidebar({
  open,
  activeNav,
  user,
  theme,
  onToggleTheme,
  onClose,
  onHome,
  onKitab,
  onProgress,
  onProfile,
  onAdmin,
  onLogout,
}) {
  return (
    <>
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-hidden={!open} inert={!open}>
        <div className="sidebar-brand">
          <BrandLogo />
          <button
            type="button"
            className="sidebar-close"
            onClick={onClose}
            aria-label="Sembunyikan menu"
            title="Sembunyikan menu"
          >
            <PanelLeftClose size={18} className="sidebar-close-icon-desktop" aria-hidden="true" />
            <X size={18} className="sidebar-close-icon-mobile" aria-hidden="true" />
          </button>
        </div>

        <div className="sidebar-label">Workspace</div>
        <nav className="sidebar-nav" aria-label="Navigasi utama">
          <button
            type="button"
            className={activeNav === 'home' ? 'active' : ''}
            aria-current={activeNav === 'home' ? 'page' : undefined}
            onClick={onHome}
          >
            <LayoutDashboard size={17} /> Beranda
          </button>
          <button
            type="button"
            className={activeNav === 'kitab' ? 'active' : ''}
            aria-current={activeNav === 'kitab' ? 'page' : undefined}
            onClick={onKitab}
          >
            <BookOpen size={17} /> Pustaka Kitab
          </button>
          <button
            type="button"
            className={activeNav === 'progress' ? 'active' : ''}
            aria-current={activeNav === 'progress' ? 'page' : undefined}
            onClick={onProgress}
          >
            <History size={17} /> Progres belajar
          </button>
          <button
            type="button"
            className={activeNav === 'profile' ? 'active' : ''}
            aria-current={activeNav === 'profile' ? 'page' : undefined}
            onClick={onProfile}
          >
            <UserRound size={17} /> Profil pelajar
          </button>
          {user?.role === 'admin' && (
            <button
              type="button"
              className={activeNav === 'admin' ? 'active' : ''}
              aria-current={activeNav === 'admin' ? 'page' : undefined}
              onClick={onAdmin}
            >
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
          <button
            type="button"
            className="secondary-button small-button sidebar-theme-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Baca Malam'}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            {theme === 'dark' ? 'Mode Terang' : 'Mode Baca Malam'}
          </button>
          <button type="button" className="secondary-button small-button sidebar-logout" onClick={onLogout}>
            <LogOut size={15} /> Keluar akun
          </button>
        </div>
      </aside>
      {open && <button type="button" className="sidebar-overlay" onClick={onClose} aria-label="Tutup menu" />}
    </>
  );
}

function SessionHistoryList({ sessions, startingTopicKey, onEditSession, initialLimit = 5 }) {
  const [expanded, setExpanded] = useState(false);
  if (!sessions?.length) return null;

  const visibleSessions = expanded || !initialLimit ? sessions : sessions.slice(0, initialLimit);
  const hiddenCount = sessions.length - visibleSessions.length;

  return (
    <div className="history-cards">
      {visibleSessions.map((item) => {
        const mcqTotal = typeof item.mcqTotal === 'number' ? item.mcqTotal : item.total;
        const essayTotal = typeof item.essayTotal === 'number' ? item.essayTotal : 0;
        const hasEditableItems = Array.isArray(item.items) && item.items.length > 0;
        const isLoading = startingTopicKey === `edit-${item.id}`;
        const scoreLabel = mcqTotal > 0 ? `${pct(item.correct, mcqTotal)}%` : null;
        const detailParts = [];
        if (mcqTotal > 0) detailParts.push(`${item.correct}/${mcqTotal} ${essayTotal > 0 ? 'PG benar' : 'benar'}`);
        if (essayTotal > 0) detailParts.push(`${item.essayCompleted ?? essayTotal}/${essayTotal} essay`);
        const savedDate = formatDateShort(item.date);
        if (savedDate) detailParts.push(savedDate);
        if (item.updatedAt) {
          const editedDate = formatDateShort(item.updatedAt);
          if (editedDate) detailParts.push(`diedit ${editedDate}`);
        }

        return (
          <div className="history-card" key={item.id}>
            <div className="resume-card-info">
              <span className={`history-score-box ${mcqTotal > 0 && pct(item.correct, mcqTotal) >= 80 ? 'is-high' : ''}`}>
                {scoreLabel || <PenLine size={17} aria-hidden="true" />}
              </span>
              <span className="resume-card-copy">
                <b>
                  {item.topic}{' '}
                  <span className="resume-section-tag">{getSectionShortLabel(item.section)}</span>
                  {item.updatedAt && <span className="history-edited-tag">Diedit</span>}
                </b>
                <small>{detailParts.join(' · ')}</small>
              </span>
            </div>
            <div className="resume-card-actions">
              {hasEditableItems ? (
                <button
                  type="button"
                  className="secondary-button small-button"
                  disabled={isLoading}
                  onClick={() => onEditSession(item)}
                >
                  {isLoading ? (
                    <>
                      <LoaderCircle className="saving-spinner" size={14} aria-hidden="true" /> Memuat…
                    </>
                  ) : (
                    <>
                      <PenLine size={14} aria-hidden="true" /> Edit jawaban
                    </>
                  )}
                </button>
              ) : (
                <span className="pill-badge tone-neutral">Versi lama</span>
              )}
            </div>
          </div>
        );
      })}

      {hiddenCount > 0 && (
        <div className="history-more-row">
          <button type="button" className="secondary-button small-button" onClick={() => setExpanded(true)}>
            Tampilkan semua riwayat ({sessions.length} sesi)
          </button>
        </div>
      )}
    </div>
  );
}

function Profile({ user, progress, startingTopicKey, onReviewWrong, onEditSession, onHome }) {
  const startingReview = startingTopicKey === 'review-wrong';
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
          {progress.wrongIds.length > 0 ? (
            <button
              type="button"
              className="stat-tile stat-tile-action"
              disabled={startingReview}
              onClick={onReviewWrong}
            >
              <strong>{progress.wrongIds.length}</strong>
              <span>Soal perlu diulang</span>
              <span className="stat-tile-cta">
                {startingReview ? 'Memuat…' : 'Latih ulang'} <ChevronRight size={14} aria-hidden="true" />
              </span>
            </button>
          ) : (
            <div className="stat-tile">
              <strong>—</strong>
              <span>Soal perlu diulang</span>
            </div>
          )}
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
                {new Date(last.updatedAt || last.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
              </>
            ) : (
              'Belum ada sesi latihan. Mulai latihan pertamamu dari beranda.'
            )}
          </span>
        </div>
      </section>

      {progress.sessions.length > 0 && (
        <section className="history-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">TERSIMPAN DI DATABASE</p>
              <h2>Riwayat jawaban</h2>
            </div>
            <p className="muted">Klik Edit jawaban untuk membuka dan memperbarui jawaban yang sudah dikirim.</p>
          </div>
          <SessionHistoryList
            sessions={progress.sessions}
            startingTopicKey={startingTopicKey}
            onEditSession={onEditSession}
            initialLimit={0}
          />
        </section>
      )}
    </div>
  );
}

function Login({ onLogin, initialError = '', theme = 'light', onToggleTheme }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isAdmin = mode === 'admin';
  const isRegister = mode === 'register';
  const totalBankCount =
    getQuestionCount(ALL_SECTION_ID) +
    getQuestionCount(THAHARAH_SECTION_ID) +
    getQuestionCount(THAHARAH_27_30_SECTION_ID) +
    getQuestionCount(THAHARAH_31_35_SECTION_ID) +
    getQuestionCount(THAHARAH_36_40_SECTION_ID) +
    getQuestionCount(THAHARAH_41_45_SECTION_ID);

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
      if (isAdmin && account.role !== 'admin') {
        await clearAuth().catch(() => {});
        setError('Akun ini terdaftar sebagai peserta, bukan Superadmin. Gunakan tab Masuk.');
        return;
      }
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
              adalah perjalanan yang mulia — {totalBankCount} soal Nahwu, Shorof, Pemahaman &amp; Pustaka Kitab
            </span>
          </div>
        </div>

        <div className="auth-metrics">
          <div className="auth-metric">
            <strong>{totalBankCount} Soal</strong>
            <span>Hal. 5–30</span>
          </div>
          <div className="auth-metric">
            <strong>544 Hlm</strong>
            <span>Pustaka Kitab Jilid 1</span>
          </div>
          <div className="auth-metric">
            <strong>Auto Simpan</strong>
            <span>Draft &amp; riwayat DB</span>
          </div>
        </div>
      </div>

      <div className="auth-form-panel">
        <div className="auth-panel-topbar">
          <div className="auth-mobile-brand">
            <BrandLogo />
          </div>
          {onToggleTheme && (
            <button
              type="button"
              className="secondary-button small-button theme-toggle-btn"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Baca Malam'}
            >
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              <span>{theme === 'dark' ? 'Mode Terang' : 'Mode Malam'}</span>
            </button>
          )}
        </div>

        {initialError && (
          <div className="database-status database-status-error auth-sync-banner" role="alert">
            <div className="database-status-content">
              <CircleHelp size={18} aria-hidden="true" />
              <div>
                <b>Kendala koneksi server</b>
                <p>{initialError}</p>
              </div>
            </div>
          </div>
        )}

        <form className="auth-card" onSubmit={submit}>
          <div className="auth-tabs" role="tablist" aria-label="Mode akses akun">
            <button
              id="auth-tab-login"
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              aria-controls="auth-tabpanel"
              className={mode === 'login' ? 'active' : ''}
              onClick={() => switchMode('login')}
            >
              Masuk
            </button>
            <button
              id="auth-tab-register"
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              aria-controls="auth-tabpanel"
              className={mode === 'register' ? 'active' : ''}
              onClick={() => switchMode('register')}
            >
              Daftar
            </button>
            <button
              id="auth-tab-admin"
              type="button"
              role="tab"
              aria-selected={mode === 'admin'}
              aria-controls="auth-tabpanel"
              className={mode === 'admin' ? 'active' : ''}
              onClick={() => switchMode('admin')}
            >
              Superadmin
            </button>
          </div>

          <div
            id="auth-tabpanel"
            role="tabpanel"
            aria-labelledby={`auth-tab-${mode}`}
            className="auth-fields"
          >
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

            {isRegister && (
              <label htmlFor="auth-name">
                Nama lengkap
                <input
                  id="auth-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  maxLength={120}
                  aria-invalid={Boolean(error)}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nama kamu"
                />
              </label>
            )}
            <label htmlFor="auth-email">
              Email
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                aria-invalid={Boolean(error)}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={isAdmin ? 'admin@mumti.study' : 'nama@email.com'}
              />
            </label>
            <label htmlFor="auth-password">
              Kata sandi
              <input
                id="auth-password"
                name="password"
                type="password"
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                required
                minLength={6}
                maxLength={256}
                aria-invalid={Boolean(error)}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
              />
            </label>
            {isRegister && (
              <label htmlFor="auth-confirm-password">
                Konfirmasi kata sandi
                <input
                  id="auth-confirm-password"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={6}
                  maxLength={256}
                  aria-invalid={Boolean(error)}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi"
                />
              </label>
            )}
          </div>

          {error && (
            <p className="auth-error" role="alert" aria-live="assertive">
              {error}
            </p>
          )}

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

function Home({
  progress,
  highlightProgress,
  startingTopicKey,
  onSelect,
  onStartTopic,
  onReviewWrong,
  onEditSession,
  onReset,
  onResume,
  onDeleteDraft,
}) {
  const last = progress.sessions[0];
  const gradedSessions = progress.sessions.filter((s) => s.mcqTotal !== 0);
  const total = gradedSessions.reduce((a, s) => a + s.correct, 0);
  const attempted = gradedSessions.reduce((a, s) => a + s.total, 0);
  const mainSection = sections.find((section) => section.id === ALL_SECTION_ID);
  const featuredThaharahSections = [
    THAHARAH_41_45_SECTION_ID,
    THAHARAH_36_40_SECTION_ID,
    THAHARAH_31_35_SECTION_ID,
    THAHARAH_27_30_SECTION_ID,
    THAHARAH_SECTION_ID,
  ]
    .map((id) => sections.find((section) => section.id === id))
    .filter(Boolean);
  const mainQuestions = getQuestionsForSection(ALL_SECTION_ID);
  const totalBankCount =
    getQuestionCount(ALL_SECTION_ID) +
    featuredThaharahSections.reduce((sum, s) => sum + getQuestionCount(s.id), 0);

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
          {progress.wrongIds.length > 0 ? (
            <button
              type="button"
              className="stat-tile stat-tile-action"
              disabled={startingTopicKey === 'review-wrong'}
              onClick={onReviewWrong}
            >
              <strong>{progress.wrongIds.length}</strong>
              <span>Perlu diulang</span>
              <span className="stat-tile-cta">
                {startingTopicKey === 'review-wrong' ? 'Memuat…' : 'Latih ulang'} <ChevronRight size={14} aria-hidden="true" />
              </span>
            </button>
          ) : (
            <div className="stat-tile">
              <strong>—</strong>
              <span>Perlu diulang</span>
            </div>
          )}
          {last ? (
            Array.isArray(last.items) && last.items.length > 0 ? (
              <button
                type="button"
                className="stat-tile stat-tile-action last-session"
                disabled={startingTopicKey === `edit-${last.id}`}
                onClick={() => onEditSession(last)}
              >
                <b>
                  {last.topic}{' '}
                  <small>· {new Date(last.updatedAt || last.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}</small>
                </b>
                <span>Terakhir latihan</span>
                <span className="stat-tile-cta">
                  {startingTopicKey === `edit-${last.id}` ? 'Memuat…' : 'Edit jawaban'} <ChevronRight size={14} aria-hidden="true" />
                </span>
              </button>
            ) : (
              <div className="stat-tile last-session">
                <b>
                  {last.topic}{' '}
                  <small>· {new Date(last.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}</small>
                </b>
                <span>Terakhir latihan</span>
              </div>
            )
          ) : (
            <button
              type="button"
              className="stat-tile stat-tile-action last-session"
              onClick={() => onSelect(THAHARAH_SECTION_ID)}
            >
              <b>
                Mulai latihan pertama <ChevronRight size={15} aria-hidden="true" />
              </b>
              <span>Tips hari ini</span>
            </button>
          )}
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
          <p className="muted">
            Tersedia modul Muqoddimah (hal. 5–24) serta Kitab ath-Thaharah (hal. 25–45).
          </p>
        </div>

        {featuredThaharahSections.map((sec) => {
          const secQuestions = getQuestionsForSection(sec.id);
          return (
            <div key={sec.id} className="module-card module-card-highlight">
              <div className="module-card-header">
                <div className="featured-room-copy">
                  <div className="featured-room-meta">
                    <span className="pill-badge">{sec.eyebrow}</span>
                    <span className="pill-badge tone-warning">
                      {sec.hasAudioResponse ? 'PG Teks · PG Audio · Jawab Audio · Essay' : 'PG Teks · Audio · Essay'}
                    </span>
                    <span className="muted">
                      {getQuestionCount(sec.id)} soal · {sec.topics.length} topik
                    </span>
                  </div>
                  <h3>{sec.title}</h3>
                  <p>{sec.description}</p>
                </div>
                <button
                  type="button"
                  className="primary-button featured-room-action"
                  onClick={() => onSelect(sec.id)}
                >
                  Buka daftar topik <ArrowRight size={16} />
                </button>
              </div>

              <div className="topic-shortcuts-grid">
                {(sec.topics || []).map((topicName, index) => {
                  const topicItems = secQuestions.filter((q) => q.topic === topicName);
                  const count = topicItems.length;
                  const meta = getTopicMeta(sec.id, topicName, index, count);
                  const hasDraft = progress.drafts?.some(
                    (d) => d.sectionId === sec.id && d.topic === topicName
                  );
                  const isStarting = startingTopicKey === `${sec.id}:${topicName}`;
                  return (
                    <button
                      key={`${sec.id}-${topicName}`}
                      type="button"
                      className="topic-shortcut-card"
                      disabled={isStarting}
                      onClick={() => onStartTopic(topicName, sec.id)}
                    >
                      <div className="topic-shortcut-top">
                        <span className="pill-badge topic-badge">
                          <span className="topic-badge-num">{meta.num}</span>
                          {meta.arabic && (
                            <>
                              <span className="topic-badge-sep" aria-hidden="true">·</span>
                              <span className="topic-badge-ar" lang="ar" dir="rtl">{meta.arabic}</span>
                            </>
                          )}
                        </span>
                        <span className="muted">{count ? `${count} soal` : getSectionShortLabel(sec.id)}</span>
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
          );
        })}

        {mainSection && (
          <div className="module-card">
            <div className="module-card-header">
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
              <button type="button" className="secondary-button featured-room-action" onClick={() => onSelect(mainSection.id)}>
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
                      <span className="pill-badge topic-badge">
                        <span className="topic-badge-num">{meta.num}</span>
                        {meta.arabic && (
                          <>
                            <span className="topic-badge-sep" aria-hidden="true">·</span>
                            <span className="topic-badge-ar" lang="ar" dir="rtl">{meta.arabic}</span>
                          </>
                        )}
                      </span>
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

      {progress.sessions.length > 0 && (
        <section id="riwayat-jawaban" className="history-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">TERSIMPAN DI DATABASE</p>
              <h2>Riwayat jawaban</h2>
            </div>
            <p className="muted">Semua hasil latihan tersimpan aman dan jawabannya tetap bisa diedit kembali.</p>
          </div>
          <SessionHistoryList
            sessions={progress.sessions}
            startingTopicKey={startingTopicKey}
            onEditSession={onEditSession}
            initialLimit={5}
          />
        </section>
      )}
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
          {section.id === THAHARAH_SECTION_ID || section.id === THAHARAH_27_30_SECTION_ID
            ? "Modul ini memuat soal PG teks bahasa Arab, PG audio (A–D dengan transkrip muraja'ah setelah kirim), dan essay dengan kunci rujukan untuk evaluasi mandiri."
            : 'Kerjakan dengan tenang. Setelah menjawab, baca penjelasan agar setiap soal menjadi bekal baru.'}
        </p>
      </div>
    </div>
  );
}

function Quiz({
  session,
  draftDirty,
  saving,
  theme = 'light',
  onToggleTheme,
  onNavigate,
  onAnswer,
  onSubmit,
  onReopen,
  onCancelEdit,
  onNext,
  onSave,
  onSaveEdited,
  onViewResult,
  onBack,
}) {
  const q = session.questions[session.index];
  const questionType = q.type || 'mcq_text';
  const isAudio = questionType === 'mcq_audio';
  const isAudioResponse = isAudioResponseQuestion(q);
  const isEssay = isEssayQuestion(q);
  const isOpenResponse = isOpenResponseQuestion(q);
  const hasPromptAudio = isAudio || isAudioResponse;
  const directAudioUrl = typeof q.audioUrl === 'string' ? q.audioUrl.trim() : '';
  const hasDriveAudio = Boolean(typeof q.audioDriveId === 'string' && q.audioDriveId.trim());
  const resolvedAudioSrc = directAudioUrl || (hasDriveAudio ? `/api/drive-audio?id=${encodeURIComponent(q.audioDriveId.trim())}` : '');
  const hasAudioSource = Boolean(resolvedAudioSrc);
  const isEditingSaved = Boolean(session.editingSessionId);
  const isCorrect = !isOpenResponse && session.selected === q.answer;
  const answeredCount = session.answers.filter((ans, idx) => isAnswered(ans, session.questions[idx])).length;
  const canSubmit = isAnswered(session.selected, q);
  const progressPct = (answeredCount / session.questions.length) * 100;
  const promptRtl = isArabicDominant(q.prompt);
  const explanationRtl = isArabicDominant(q.explanation);
  const modelAnswerRtl = isArabicDominant(q.modelAnswer);
  const essayValue = typeof session.selected === 'string' ? session.selected : '';
  const essayDir = !essayValue.trim() ? 'auto' : isArabicDominant(essayValue) ? 'rtl' : 'ltr';
  const [audioError, setAudioError] = useState(false);

  useEffect(() => {
    setAudioError(false);
  }, [q.id, resolvedAudioSrc]);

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
            {isEditingSaved && (
              <span className="pill-badge tone-warning topbar-edit-pill">
                <PenLine size={12} aria-hidden="true" /> Mode edit
              </span>
            )}
          </div>
          <div className="focus-topbar-right">
            {onToggleTheme && (
              <button
                type="button"
                className="secondary-button small-button theme-toggle-btn"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'Mode terang' : 'Mode malam'}
                title={theme === 'dark' ? 'Mode terang' : 'Mode malam'}
              >
                {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              </button>
            )}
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
            {isEditingSaved && (
              <div className="edit-session-banner" role="status">
                <PenLine size={16} aria-hidden="true" />
                <span>
                  <b>Mode edit jawaban</b> — Pilih nomor soal yang ingin diubah, klik <b>Edit jawaban</b>, lalu tekan{' '}
                  <b>Simpan perubahan</b> agar tersimpan di database.
                </span>
              </div>
            )}

            <div className="question-meta">
              <span className="pill-badge">{q.title}</span>
              {q.type === 'mcq_audio' && (
                <span className="pill-badge tone-neutral">
                  <Volume2 size={13} /> PG Audio
                </span>
              )}
              {q.type === 'audio_response' && (
                <span className="pill-badge tone-warning">
                  <Mic size={13} /> Jawab Audio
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

            {hasPromptAudio && (
              <div className="audio-card">
                <div className="audio-card-head">
                  <span className="audio-card-label">
                    <Volume2 size={16} aria-hidden="true" />
                    {isAudioResponse ? 'Rekaman Soal Audio' : 'Rekaman Soal & Pilihan (A–D)'}
                  </span>
                  <span className="muted">
                    {isAudioResponse
                      ? 'Dengarkan soal lalu rekam jawaban suaramu'
                      : 'Putar audio lalu pilih A, B, C, atau D'}
                  </span>
                </div>
                {hasAudioSource ? (
                  <>
                    <audio
                      key={q.id}
                      className="audio-player"
                      controls
                      preload="none"
                      src={resolvedAudioSrc}
                      onError={() => setAudioError(true)}
                    >
                      Browser kamu tidak mendukung pemutar audio.
                    </audio>
                    {audioError && (
                      <p className="audio-error" role="alert">
                        Audio tidak dapat dimuat saat ini. Periksa koneksi lalu coba putar ulang.
                      </p>
                    )}
                  </>
                ) : (
                  <div className="audio-script-fallback">
                    <span className="murajaah-label">Naskah soal audio (file audio belum ditautkan)</span>
                    {q.audioScript && (
                      <p className="arabic-copy" dir="rtl">
                        {q.audioScript}
                      </p>
                    )}
                    {isAudio && Array.isArray(q.optionTranscripts) && q.optionTranscripts.length > 0 && (
                      <div className="murajaah-option-list">
                        {q.optionTranscripts.map((transcript, idx) => (
                          <div key={`${q.id}-fallback-${idx}`} className="murajaah-option">
                            <span className="option-letter">{String.fromCharCode(65 + idx)}</span>
                            <span className="arabic-copy" dir="rtl">
                              {transcript}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {isAudioResponse ? (
              <AudioResponseRecorder
                key={q.id}
                questionId={q.id}
                value={essayValue}
                submitted={session.submitted}
                onChange={(ref) => !session.submitted && onAnswer(ref)}
              />
            ) : isEssay ? (
              <div className="essay-box">
                <label className="essay-label" htmlFor={`essay-input-${q.id}`}>
                  Jawaban uraian
                </label>
                <textarea
                  id={`essay-input-${q.id}`}
                  className={`essay-input ${essayDir === 'ltr' ? 'is-ltr' : ''} ${session.submitted ? 'submitted' : ''}`}
                  dir={essayDir}
                  rows={5}
                  value={essayValue}
                  onChange={(event) => !session.submitted && onAnswer(event.target.value)}
                  readOnly={session.submitted}
                  placeholder="اُكْتُبْ إِجَابَتَكَ هُنَا… / Ketik jawaban uraianmu di sini…"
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
                      aria-pressed={session.selected === i}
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
              isOpenResponse ? (
                <>
                  <section className="model-answer-card" aria-label="Kunci atau jawaban rujukan">
                    <div className="model-answer-head">
                      <span className="feedback-icon model-answer-icon">
                        <BookOpen size={17} />
                      </span>
                      <div>
                        <b>Kunci / Jawaban Rujukan</b>
                        <p className="muted">
                          {isAudioResponse
                            ? 'Bandingkan rekaman jawabanmu dengan rujukan berikut untuk evaluasi mandiri.'
                            : 'Bandingkan jawabanmu dengan rujukan berikut untuk evaluasi mandiri.'}
                        </p>
                      </div>
                    </div>
                    <div
                      className={`model-answer-body ${modelAnswerRtl ? 'arabic-copy' : ''}`}
                      dir={modelAnswerRtl ? 'rtl' : 'ltr'}
                    >
                      {q.modelAnswer}
                    </div>
                  </section>
                  {isAudioResponse && hasAudioSource && q.audioScript && (
                    <section className="murajaah-card" aria-label="Transkrip muraja'ah">
                      <div className="murajaah-header">
                        <p className="eyebrow">
                          <BookOpen size={13} /> TRANSKRIP MURAJA'AH
                        </p>
                        <span className="muted">Naskah rekaman soal</span>
                      </div>
                      <div className="murajaah-script">
                        <span className="murajaah-label">Naskah soal</span>
                        <p className="arabic-copy" dir="rtl">
                          {q.audioScript}
                        </p>
                      </div>
                    </section>
                  )}
                </>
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
                {isAudioResponse
                  ? 'Putar soal audio, rekam jawaban suaramu, lalu kirim untuk melihat kunci rujukan.'
                  : isEssay
                  ? 'Ketik jawaban uraianmu, lalu kirim untuk melihat kunci rujukan.'
                  : isAudio
                  ? 'Putar rekaman audio lalu pilih satu huruf jawaban (A, B, C, atau D).'
                  : 'Pilih satu jawaban yang paling tepat.'}
              </p>
            )}

            <div className="quiz-actions">
              {isEditingSaved ? (
                <>
                  <div className="quiz-actions-left">
                    {!session.submitted ? (
                      session.editing && (
                        <button type="button" className="secondary-button" disabled={saving} onClick={onCancelEdit}>
                          Batal edit
                        </button>
                      )
                    ) : (
                      <button type="button" className="secondary-button" disabled={saving} onClick={onReopen}>
                        <PenLine size={15} aria-hidden="true" /> Edit jawaban
                      </button>
                    )}
                  </div>
                  <div className="quiz-actions-right">
                    {!session.submitted ? (
                      <button type="button" className="primary-button" disabled={!canSubmit || saving} onClick={onSubmit}>
                        {session.editing ? 'Simpan jawaban' : isOpenResponse ? 'Kirim jawaban' : 'Periksa jawaban'} <ArrowRight size={16} />
                      </button>
                    ) : (
                      <>
                        {session.index < session.questions.length - 1 && (
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={saving}
                            onClick={() => onNavigate(session.index + 1)}
                          >
                            Berikutnya <ChevronRight size={15} aria-hidden="true" />
                          </button>
                        )}
                        {draftDirty ? (
                          <button type="button" className="primary-button" disabled={saving} onClick={onSaveEdited}>
                            {saving ? (
                              <LoaderCircle className="saving-spinner" size={16} aria-hidden="true" />
                            ) : (
                              <Save size={16} aria-hidden="true" />
                            )}
                            {saving ? 'Menyimpan…' : 'Simpan perubahan'}
                          </button>
                        ) : (
                          <button type="button" className="primary-button" disabled={saving} onClick={onViewResult}>
                            Kembali ke hasil <ArrowRight size={16} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </>
              ) : (
                <>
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

                  <div className="quiz-actions-right">
                    {!session.submitted ? (
                      <>
                        {session.editing && (
                          <button type="button" className="secondary-button" disabled={saving} onClick={onCancelEdit}>
                            Batal edit
                          </button>
                        )}
                        <button type="button" className="primary-button" disabled={!canSubmit || saving} onClick={onSubmit}>
                          {session.editing ? 'Simpan jawaban' : isOpenResponse ? 'Kirim jawaban' : 'Periksa jawaban'} <ArrowRight size={16} />
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="secondary-button" disabled={saving} onClick={onReopen}>
                          <PenLine size={15} aria-hidden="true" /> Edit jawaban
                        </button>
                        <button type="button" className="primary-button" disabled={saving} onClick={onNext}>
                          {answeredCount === session.questions.length ? 'Simpan & lihat hasil' : 'Soal berikutnya'} <ArrowRight size={16} />
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          <QuestionNavigation session={session} saving={saving} onNavigate={onNavigate} />
        </div>
      </div>
    </>
  );
}

function Result({
  session,
  remainingWrongCount = 0,
  startingTopicKey = '',
  theme = 'light',
  onToggleTheme,
  onHome,
  onEditAnswers,
  onRetry,
}) {
  const result = session.result;
  const isReviewWrong = session.sectionId === REVIEW_WRONG_SECTION_ID;
  const mcqTotal = typeof result.mcqTotal === 'number' ? result.mcqTotal : result.total;
  const essayTotal = typeof result.essayTotal === 'number' ? result.essayTotal : 0;
  const essayCompleted = typeof result.essayCompleted === 'number' ? result.essayCompleted : 0;
  const score = mcqTotal > 0 ? pct(result.correct, mcqTotal) : 100;
  const canEdit = Array.isArray(result.items) && result.items.length > 0;
  const isLoadingEdit = startingTopicKey === `edit-${result.id}`;

  const essayReviews = (session.questions || [])
    .map((question, questionIndex) => ({
      question,
      questionIndex,
      answer: session.answers?.[questionIndex] || '',
    }))
    .filter(({ question }) => isOpenResponseQuestion(question));
  const hasAudioResponseReviews = essayReviews.some(({ question }) => isAudioResponseQuestion(question));

  return (
    <>
      <header className="focus-topbar">
        <div className="focus-topbar-inner">
          <BrandLogo />
          <div className="focus-topbar-right">
            {onToggleTheme && (
              <button
                type="button"
                className="secondary-button small-button theme-toggle-btn"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'Mode terang' : 'Mode malam'}
                title={theme === 'dark' ? 'Mode terang' : 'Mode malam'}
              >
                {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              </button>
            )}
            <button type="button" className="secondary-button small-button" onClick={onHome}>
              Kembali ke beranda
            </button>
          </div>
        </div>
      </header>

      <div className="result-page">
        <div className="result-card">
          <div className="result-icon">
            <Trophy size={26} />
          </div>
          <div className="result-badges">
            <span className="pill-badge tone-success">
              <Check size={13} aria-hidden="true" /> {result.updatedAt ? 'PERUBAHAN TERSIMPAN' : 'TERSIMPAN DI DATABASE'}
            </span>
          </div>
          <h1>Barakallahu fiik.</h1>
          <p className="result-sub">
            {result.updatedAt
              ? `Jawaban terbaru sudah disimpan pada ${formatDateShort(result.updatedAt)} dan tetap bisa diedit lagi.`
              : 'Semua jawabanmu telah tersimpan di database dan tetap bisa diedit kembali kapan saja.'}
          </p>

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
                    : 'Tidak apa-apa. Tinjau kembali penjelasan atau edit jawabanmu kapan saja.'}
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
                  <p className="eyebrow">
                    {hasAudioResponseReviews ? 'SOAL URAIAN & JAWAB AUDIO (EVALUASI MANDIRI)' : 'SOAL ESSAY (EVALUASI MANDIRI)'}
                  </p>
                  <h3>
                    {essayCompleted} dari {essayTotal}{' '}
                    {hasAudioResponseReviews ? 'soal uraian & jawab audio selesai dikerjakan' : 'soal essay selesai dikerjakan'}
                  </h3>
                  <p className="muted">
                    Soal ini tidak dinilai otomatis. Tinjau perbandingan jawabanmu dengan kunci rujukan di bawah ini.
                  </p>
                </div>
              </div>

              {essayReviews.length > 0 && (
                <div className="essay-review-list">
                  {essayReviews.map(({ question, questionIndex, answer }, index) => {
                    const qPromptRtl = isArabicDominant(question.prompt);
                    const modelRtl = isArabicDominant(question.modelAnswer);
                    const isAudioResp = isAudioResponseQuestion(question);
                    const audioUrl = isAudioResp && isAudioAnswerRef(answer) ? getAudioAnswerUrl(answer) : '';
                    const adminReview =
                      result.openReviews &&
                      typeof result.openReviews === 'object' &&
                      result.openReviews[question.id] &&
                      typeof result.openReviews[question.id] === 'object'
                        ? result.openReviews[question.id]
                        : null;
                    const noteRtl = adminReview?.note ? isArabicDominant(adminReview.note) : false;
                    return (
                      <article key={question.id} className="essay-review-item">
                        <div className="essay-review-meta">
                          <div className="essay-review-badges">
                            <span className="pill-badge tone-warning">
                              {isAudioResp ? `Jawab Audio · ${question.title}` : `Essay ${index + 1} · ${question.title}`}
                            </span>
                            {adminReview?.status === 'correct' && (
                              <span className="pill-badge tone-success">
                                <Check size={12} aria-hidden="true" /> Dinilai: Benar
                              </span>
                            )}
                            {adminReview?.status === 'needs_revision' && (
                              <span className="pill-badge tone-danger">
                                <X size={12} aria-hidden="true" /> Perlu Perbaikan
                              </span>
                            )}
                            {!adminReview?.status && (
                              <span className="pill-badge tone-neutral">Menunggu koreksi ustadz</span>
                            )}
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              className="secondary-button small-button"
                              disabled={isLoadingEdit}
                              onClick={() => onEditAnswers(questionIndex, true)}
                            >
                              <PenLine size={13} aria-hidden="true" /> Edit jawaban ini
                            </button>
                          )}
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
                            <span className="murajaah-label">{isAudioResp ? 'Rekaman jawabanmu' : 'Jawabanmu'}</span>
                            {isAudioResp ? (
                              audioUrl ? (
                                <audio className="audio-player" controls preload="metadata" src={audioUrl}>
                                  Browser kamu tidak mendukung pemutar audio.
                                </audio>
                              ) : (
                                <p>— Tidak diisi —</p>
                              )
                            ) : (
                              <p
                                className={isArabicDominant(answer) ? 'arabic-copy' : ''}
                                dir={answer ? (isArabicDominant(answer) ? 'rtl' : 'ltr') : 'ltr'}
                              >
                                {answer || '— Tidak diisi —'}
                              </p>
                            )}
                          </div>
                          <div className="essay-review-pane is-reference">
                            <span className="murajaah-label">Kunci / Jawaban Rujukan</span>
                            <p className={modelRtl ? 'arabic-copy' : ''} dir={modelRtl ? 'rtl' : 'ltr'}>
                              {question.modelAnswer}
                            </p>
                          </div>
                        </div>
                        {adminReview?.status && (
                          <div className={`student-grade-feedback is-${adminReview.status}`}>
                            <div className="student-grade-head">
                              <span className="murajaah-label">
                                Koreksi {adminReview.gradedBy || 'Ustadz'} ·{' '}
                                {adminReview.status === 'correct' ? 'Benar' : 'Perlu Perbaikan'}
                              </span>
                              {adminReview.gradedAt && (
                                <span className="muted">{formatDateShort(adminReview.gradedAt)}</span>
                              )}
                            </div>
                            {adminReview.note ? (
                              <p className={noteRtl ? 'arabic-copy' : ''} dir={noteRtl ? 'rtl' : 'ltr'}>
                                {adminReview.note}
                              </p>
                            ) : (
                              <p className="muted">Tidak ada catatan tambahan.</p>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="result-actions">
            {canEdit && (
              <button
                type="button"
                className="primary-button"
                disabled={isLoadingEdit}
                onClick={() => onEditAnswers(0, false)}
              >
                {isLoadingEdit ? (
                  <>
                    <LoaderCircle className="saving-spinner" size={16} aria-hidden="true" /> Memuat…
                  </>
                ) : (
                  <>
                    <PenLine size={16} aria-hidden="true" /> Edit jawaban
                  </>
                )}
              </button>
            )}
            {(!isReviewWrong || remainingWrongCount > 0) && (
              <button type="button" className={canEdit ? 'secondary-button' : 'primary-button'} onClick={onRetry}>
                <RotateCcw size={16} />{' '}
                {isReviewWrong ? `Latih ulang sisa (${remainingWrongCount})` : 'Ulangi latihan'}
              </button>
            )}
            <button type="button" className="secondary-button" onClick={onHome}>
              <History size={16} /> Kembali ke beranda
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
