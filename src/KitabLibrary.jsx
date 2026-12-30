import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  Highlighter,
  List,
  LoaderCircle,
  Minus,
  Moon,
  NotebookPen,
  PenTool,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Undo2,
  Volume2,
  X,
} from 'lucide-react';
import KitabInkOverlay from './KitabInkOverlay';
import {
  fetchServerAnnotation,
  loadLocalAnnotation,
  saveLocalAnnotation,
  saveServerAnnotation,
} from './kitabAnnotations';
import './kitab.css';

const MANIFEST_URL = '/data/kitab/jilid-01/book-manifest.json';
const STORAGE_PREFIX = 'mumti_kitab_v1';

const PEN_COLORS = [
  { id: 'ink', label: 'Hitam', hex: '#1f2937' },
  { id: 'red', label: 'Merah', hex: '#dc2626' },
  { id: 'blue', label: 'Biru', hex: '#2563eb' },
  { id: 'green', label: 'Hijau', hex: '#15803d' },
];

const HIGHLIGHT_COLORS = [
  { id: 'yellow', label: 'Kuning', hex: '#facc15' },
  { id: 'mint', label: 'Hijau Muda', hex: '#4ade80' },
  { id: 'pink', label: 'Merah Muda', hex: '#fb7185' },
];

const PEN_SIZES = [
  { label: 'Tipis', value: 2 },
  { label: 'Sedang', value: 3.5 },
  { label: 'Tebal', value: 6 },
];

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
const toArabicNum = (n) => String(n).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]);

function formatChapterLabel(ch) {
  if (!ch) return '';
  if (ch.code === '00a') return 'Bagian Awal';
  if (ch.code === '00b') return 'Muqaddimah';
  if (ch.code === 'Fihris') return 'Al-Fihris';
  return `Bab ${ch.code}`;
}

function loadJsonStorage(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export default function KitabLibrary({ user, theme = 'light', onToggleTheme, onBack, onOpenQuizSection }) {
  const [manifest, setManifest] = useState(null);
  const [manifestError, setManifestError] = useState('');
  const [loadingManifest, setLoadingManifest] = useState(true);

  const [subView, setSubView] = useState('overview'); // 'overview' | 'toc' | 'reader'
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('all'); // 'all' | 'thaharah' | 'quiz' | 'pending'

  // Local bookmarks, notes & last read keyed per user
  const userKey = user?.id || user?.email || 'guest';
  const bookmarksKey = `${STORAGE_PREFIX}_bookmarks_${userKey}`;
  const notesKey = `${STORAGE_PREFIX}_notes_${userKey}`;
  const lastReadKey = `${STORAGE_PREFIX}_lastread_${userKey}`;

  const [lastRead, setLastRead] = useState(() => loadJsonStorage(lastReadKey, null));
  const [activeChapterId, setActiveChapterId] = useState(
    () => loadJsonStorage(lastReadKey, null)?.chapterId || 'j1-01-bab-al-miyah'
  );
  const [chapterData, setChapterData] = useState(null);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [chapterError, setChapterError] = useState('');
  const [pageIdx, setPageIdx] = useState(0);
  const [jumpInput, setJumpInput] = useState('');

  // Reader preferences (persisted locally)
  const [fontSize, setFontSize] = useState(() => {
    const saved = Number(loadJsonStorage(`${STORAGE_PREFIX}_fontsize`, 22));
    return Number.isFinite(saved) ? Math.max(16, Math.min(32, saved)) : 22;
  });
  const [readerFont, setReaderFont] = useState(() => {
    const saved = loadJsonStorage(`${STORAGE_PREFIX}_reader_font`, 'naskh');
    return saved === 'sans' ? 'sans' : 'naskh';
  });
  const [showHarakat, setShowHarakat] = useState(() =>
    Boolean(loadJsonStorage(`${STORAGE_PREFIX}_harakat`, true))
  );
  const [activePanel, setActivePanel] = useState('none'); // 'none' | 'toc' | 'study'

  useEffect(() => {
    saveJsonStorage(`${STORAGE_PREFIX}_fontsize`, fontSize);
  }, [fontSize]);

  useEffect(() => {
    saveJsonStorage(`${STORAGE_PREFIX}_reader_font`, readerFont);
  }, [readerFont]);

  useEffect(() => {
    saveJsonStorage(`${STORAGE_PREFIX}_harakat`, showHarakat);
  }, [showHarakat]);

  // Stylus / Ink annotation state (per student, per page)
  const [inkMode, setInkMode] = useState(false);
  const [inkVisible, setInkVisible] = useState(true);
  const [inkTool, setInkTool] = useState('pen'); // 'pen' | 'highlighter' | 'eraser'
  const [penColor, setPenColor] = useState(PEN_COLORS[0].hex);
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0].hex);
  const [penSize, setPenSize] = useState(3.5);
  const [stylusOnly, setStylusOnly] = useState(false);
  const [pageStrokes, setPageStrokes] = useState([]);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [inkSyncState, setInkSyncState] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'local'
  const inkSyncTimerRef = useRef(null);
  const pendingInkSaveRef = useRef(null);
  const activePageKeyRef = useRef('');
  const latestUserRef = useRef(user);
  const latestUserKeyRef = useRef(userKey);
  latestUserRef.current = user;
  latestUserKeyRef.current = userKey;

  const [bookmarks, setBookmarks] = useState(() => loadJsonStorage(bookmarksKey, []));
  const [notesByPage, setNotesByPage] = useState(() => loadJsonStorage(notesKey, {}));
  const [noteDraft, setNoteDraft] = useState('');

  const chapterCacheRef = useRef(new Map());
  const readerTopRef = useRef(null);

  const fetchManifest = async () => {
    setLoadingManifest(true);
    setManifestError('');
    try {
      const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setManifest(data);
    } catch {
      setManifestError('Gagal memuat manifest kitab. Pastikan file JSON berada di public/data/kitab/jilid-01/.');
    } finally {
      setLoadingManifest(false);
    }
  };

  useEffect(() => {
    fetchManifest();
  }, []);

  const resolvePageIndex = (data, targetPage) => {
    const pages = data?.pages || [];
    if (!pages.length) return 0;
    if (targetPage === 'last') return pages.length - 1;
    if (typeof targetPage === 'number') {
      const foundIdx = pages.findIndex((p) => p.pageNumber === targetPage);
      return foundIdx >= 0 ? foundIdx : 0;
    }
    return 0;
  };

  const scrollReaderToTop = () => {
    if (readerTopRef.current && typeof readerTopRef.current.scrollIntoView === 'function') {
      readerTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const loadChapter = async (chapter, targetPage = 'first') => {
    if (!chapter) return;
    setActiveChapterId(chapter.id);
    setChapterError('');

    const cached = chapterCacheRef.current.get(chapter.id);
    if (cached) {
      setChapterData(cached);
      setPageIdx(resolvePageIndex(cached, targetPage));
      return;
    }

    setLoadingChapter(true);
    try {
      const res = await fetch(`/data/kitab/jilid-01/${chapter.file}`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      chapterCacheRef.current.set(chapter.id, data);
      setChapterData(data);
      setPageIdx(resolvePageIndex(data, targetPage));
    } catch {
      setChapterError(`Gagal memuat data ${chapter.titleId}.`);
      setChapterData(null);
      setPageIdx(0);
    } finally {
      setLoadingChapter(false);
    }
  };

  const openChapterInReader = (chapter, targetPage = 'first') => {
    setSubView('reader');
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      setActivePanel('none');
    }
    loadChapter(chapter, targetPage);
  };

  const chapters = manifest?.chapters || [];
  const activeChapterMeta = useMemo(
    () => chapters.find((c) => c.id === activeChapterId) || chapters[2] || chapters[0] || null,
    [chapters, activeChapterId]
  );

  const jumpToPageNumber = (rawNum) => {
    const num = Number(rawNum);
    if (!Number.isFinite(num) || !manifest) return false;
    const clamped = Math.max(1, Math.min(manifest.totalPages, Math.floor(num)));
    const targetChapter = chapters.find((c) => clamped >= c.pageStart && clamped <= c.pageEnd);
    if (!targetChapter) return false;
    if (targetChapter.id === activeChapterId && chapterData) {
      setSubView('reader');
      setPageIdx(resolvePageIndex(chapterData, clamped));
      scrollReaderToTop();
    } else {
      openChapterInReader(targetChapter, clamped);
    }
    return true;
  };

  const handleJumpSubmit = (e) => {
    e.preventDefault();
    if (jumpToPageNumber(jumpInput)) {
      setJumpInput('');
    }
  };

  const pendingCount = useMemo(
    () => chapters.filter((c) => c.status !== 'verified').length,
    [chapters]
  );

  const filteredChapters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return chapters.filter((ch) => {
      if (groupFilter === 'thaharah' && ch.group !== 'thaharah') return false;
      if (groupFilter === 'quiz' && !ch.linkedQuizModule) return false;
      if (groupFilter === 'pending' && ch.status === 'verified') return false;
      if (!q) return true;
      return (
        ch.titleId.toLowerCase().includes(q) ||
        ch.titleAr.includes(searchQuery.trim()) ||
        ch.code.toLowerCase().includes(q) ||
        `${ch.pageStart}-${ch.pageEnd}`.includes(q)
      );
    });
  }, [chapters, searchQuery, groupFilter]);

  const currentPage = chapterData?.pages?.[pageIdx] || null;
  const pageKey = currentPage ? `j1-p${currentPage.pageNumber}` : '';
  const isBookmarked = pageKey ? bookmarks.includes(pageKey) : false;
  const currentPageNotes = pageKey ? notesByPage[pageKey] || [] : [];

  // Save last read position whenever reader displays a page
  useEffect(() => {
    if (subView === 'reader' && currentPage && activeChapterMeta) {
      const nextLastRead = {
        chapterId: activeChapterMeta.id,
        chapterTitleId: activeChapterMeta.titleId,
        pageNumber: currentPage.pageNumber,
      };
      setLastRead(nextLastRead);
      saveJsonStorage(lastReadKey, nextLastRead);
    }
  }, [subView, currentPage?.pageNumber, activeChapterMeta?.id, lastReadKey]);

  const flushPendingInkSave = () => {
    if (inkSyncTimerRef.current) {
      clearTimeout(inkSyncTimerRef.current);
      inkSyncTimerRef.current = null;
    }
    const pending = pendingInkSaveRef.current;
    pendingInkSaveRef.current = null;
    if (!pending || !latestUserRef.current) return;
    const targetUserKey = latestUserKeyRef.current;
    saveServerAnnotation(pending.pageKey, pending.strokes)
      .then((saved) => {
        if (saved?.updatedAt) {
          saveLocalAnnotation(targetUserKey, pending.pageKey, pending.strokes, saved.updatedAt);
        }
      })
      .catch(() => {
        // Offline; local timestamp already recorded in IndexedDB
      });
  };

  useEffect(() => {
    return () => {
      flushPendingInkSave();
    };
  }, []);

  // Load per-student ink annotations (IndexedDB instant + server sync)
  useEffect(() => {
    flushPendingInkSave();
    activePageKeyRef.current = pageKey;
    setUndoStack([]);
    setRedoStack([]);
    setInkSyncState('idle');

    if (subView !== 'reader' || !pageKey) {
      setPageStrokes([]);
      return undefined;
    }

    let cancelled = false;
    (async () => {
      const local = await loadLocalAnnotation(userKey, pageKey);
      if (cancelled) return;
      setPageStrokes(local.strokes || []);

      if (!user) return;
      try {
        const remote = await fetchServerAnnotation(pageKey);
        if (cancelled) return;
        const remoteTime = remote.updatedAt ? Date.parse(remote.updatedAt) : 0;
        const localTime = local.updatedAt ? Date.parse(local.updatedAt) : 0;
        const shouldUseRemote =
          remoteTime > localTime || (localTime === 0 && (remote.strokes?.length || 0) > 0);
        if (shouldUseRemote) {
          setPageStrokes(remote.strokes || []);
          if (remote.updatedAt || (remote.strokes?.length || 0) > 0) {
            await saveLocalAnnotation(
              userKey,
              pageKey,
              remote.strokes || [],
              remote.updatedAt || new Date().toISOString()
            );
          }
        } else if (localTime > remoteTime) {
          // Push newer local offline state (including empty [] after clearPage) to server
          const saved = await saveServerAnnotation(pageKey, local.strokes || []).catch(() => null);
          if (!cancelled && saved?.updatedAt) {
            await saveLocalAnnotation(userKey, pageKey, local.strokes || [], saved.updatedAt);
          }
        }
      } catch {
        // Offline or server unavailable; keep local IndexedDB strokes silently
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [subView, pageKey, userKey, user]);

  const persistStrokes = (targetPageKey, nextStrokes) => {
    const nowIso = new Date().toISOString();
    saveLocalAnnotation(userKey, targetPageKey, nextStrokes, nowIso);
    if (!user) {
      setInkSyncState('local');
      return;
    }
    setInkSyncState('saving');
    if (inkSyncTimerRef.current) clearTimeout(inkSyncTimerRef.current);
    pendingInkSaveRef.current = { pageKey: targetPageKey, strokes: nextStrokes };
    inkSyncTimerRef.current = setTimeout(async () => {
      inkSyncTimerRef.current = null;
      pendingInkSaveRef.current = null;
      try {
        const saved = await saveServerAnnotation(targetPageKey, nextStrokes);
        if (saved?.updatedAt) {
          saveLocalAnnotation(userKey, targetPageKey, nextStrokes, saved.updatedAt);
        }
        if (activePageKeyRef.current === targetPageKey) {
          setInkSyncState('saved');
        }
      } catch {
        if (activePageKeyRef.current === targetPageKey) {
          setInkSyncState('local');
        }
      }
    }, 600);
  };

  const commitPageStrokes = (nextStrokes) => {
    if (!pageKey) return;
    setUndoStack((prev) => [...prev.slice(-29), pageStrokes]);
    setRedoStack([]);
    setPageStrokes(nextStrokes);
    persistStrokes(pageKey, nextStrokes);
  };

  const handleInkUndo = () => {
    if (!pageKey || undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-29), pageStrokes]);
    setPageStrokes(previous);
    persistStrokes(pageKey, previous);
  };

  const handleInkRedo = () => {
    if (!pageKey || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-29), pageStrokes]);
    setPageStrokes(next);
    persistStrokes(pageKey, next);
  };

  const handleInkClearPage = () => {
    if (!pageKey || pageStrokes.length === 0) return;
    commitPageStrokes([]);
  };

  const parsedBookmarks = useMemo(() => {
    return bookmarks
      .map((key) => {
        const m = /^j1-p(\d+)$/.exec(key);
        return m ? { key, pageNumber: Number(m[1]) } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.pageNumber - b.pageNumber);
  }, [bookmarks]);

  const toggleBookmark = () => {
    if (!pageKey) return;
    const next = isBookmarked ? bookmarks.filter((k) => k !== pageKey) : [...bookmarks, pageKey];
    setBookmarks(next);
    saveJsonStorage(bookmarksKey, next);
  };

  const removeBookmarkByKey = (key) => {
    const next = bookmarks.filter((k) => k !== key);
    setBookmarks(next);
    saveJsonStorage(bookmarksKey, next);
  };

  const addNote = (e) => {
    e.preventDefault();
    const text = noteDraft.trim();
    if (!text || !pageKey) return;
    const item = {
      id: `${Date.now()}`,
      text,
      createdAt: new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }),
    };
    const next = { ...notesByPage, [pageKey]: [item, ...(notesByPage[pageKey] || [])] };
    setNotesByPage(next);
    saveJsonStorage(notesKey, next);
    setNoteDraft('');
  };

  const deleteNote = (noteId) => {
    if (!pageKey) return;
    const nextList = (notesByPage[pageKey] || []).filter((n) => n.id !== noteId);
    const next = { ...notesByPage, [pageKey]: nextList };
    setNotesByPage(next);
    saveJsonStorage(notesKey, next);
  };

  const activeChapterIdx = chapters.findIndex((c) => c.id === activeChapterId);
  const goPrevPage = () => {
    if (pageIdx > 0) {
      setPageIdx((i) => i - 1);
      scrollReaderToTop();
    } else if (activeChapterIdx > 0) {
      loadChapter(chapters[activeChapterIdx - 1], 'last');
      scrollReaderToTop();
    }
  };
  const goNextPage = () => {
    if (chapterData?.pages && pageIdx < chapterData.pages.length - 1) {
      setPageIdx((i) => i + 1);
      scrollReaderToTop();
    } else if (activeChapterIdx >= 0 && activeChapterIdx < chapters.length - 1) {
      loadChapter(chapters[activeChapterIdx + 1], 'first');
      scrollReaderToTop();
    }
  };

  const scrollToFootnote = (fnNumber) => {
    const el = document.getElementById(`kitab-fn-${fnNumber}`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  // Keyboard shortcuts for reader pagination & ink undo/redo
  const kbHandlersRef = useRef({ goPrevPage, goNextPage, handleInkUndo, handleInkRedo });
  kbHandlersRef.current = { goPrevPage, goNextPage, handleInkUndo, handleInkRedo };

  useEffect(() => {
    if (subView !== 'reader' || typeof window === 'undefined') return undefined;
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'AUDIO' || e.target?.isContentEditable) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && inkMode) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          kbHandlersRef.current.handleInkUndo();
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          kbHandlersRef.current.handleInkRedo();
          return;
        }
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          kbHandlersRef.current.goPrevPage();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          kbHandlersRef.current.goNextPage();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [subView, inkMode]);

  if (loadingManifest) {
    return (
      <section className="kitab-page">
        <div className="lazy-panel-fallback" role="status" aria-live="polite">
          <LoaderCircle className="saving-spinner" size={20} aria-hidden="true" />
          <span>Memuat Pustaka Kitab Asy-Syarh al-Mumti'…</span>
        </div>
      </section>
    );
  }

  if (manifestError || !manifest) {
    return (
      <section className="kitab-page">
        <div className="kitab-error-card">
          <h2>Pustaka Kitab belum dapat dimuat</h2>
          <p>{manifestError || 'Data manifest kitab tidak ditemukan.'}</p>
          <div className="kitab-error-actions">
            <button type="button" className="primary-button" onClick={fetchManifest}>
              <RotateCcw size={15} /> Coba lagi
            </button>
            <button type="button" className="secondary-button" onClick={onBack}>
              <ArrowLeft size={15} /> Kembali ke Beranda
            </button>
          </div>
        </div>
      </section>
    );
  }

  const totalMapped = chapters.length;
  const totalDigitized = chapters.reduce((acc, c) => acc + (c.digitizedPages || 0), 0);
  const verifiedChaptersCount = chapters.filter((c) => c.status === 'verified').length;
  const isFullyVerified = verifiedChaptersCount === totalMapped && totalDigitized >= manifest.totalPages;
  const progressPct = Math.min(100, Math.round((totalDigitized / Math.max(1, manifest.totalPages)) * 100));
  const hasyiyahFontSize = Math.max(15, Math.round(fontSize * 0.78));

  const tocFilters = [
    ['all', `Semua Bagian (${chapters.length})`],
    ['thaharah', 'Kitab ath-Thaharah (11 Bab)'],
    ['quiz', `Ada Kuis Terkait (${chapters.filter((c) => c.linkedQuizModule).length})`],
    ...(pendingCount > 0 ? [['pending', `Teks Menyusul (${pendingCount})`]] : []),
  ];

  return (
    <section className="kitab-page">
      {/* Top Sub-Navigation */}
      <div className="kitab-topbar">
        <div className="kitab-topbar-left">
          <button type="button" className="secondary-button small-button" onClick={onBack}>
            <ArrowLeft size={15} /> Beranda
          </button>
          <div className="kitab-subtabs" role="tablist" aria-label="Tampilan Pustaka Kitab">
            <button
              id="kitab-tab-overview"
              type="button"
              role="tab"
              aria-selected={subView === 'overview'}
              aria-controls="kitab-tabpanel"
              className={`kitab-subtab ${subView === 'overview' ? 'active' : ''}`}
              onClick={() => setSubView('overview')}
            >
              <BookOpen size={15} /> Katalog & Sampul
            </button>
            <button
              id="kitab-tab-toc"
              type="button"
              role="tab"
              aria-selected={subView === 'toc'}
              aria-controls="kitab-tabpanel"
              className={`kitab-subtab ${subView === 'toc' ? 'active' : ''}`}
              onClick={() => setSubView('toc')}
            >
              <List size={15} /> Daftar Isi ({totalMapped})
            </button>
            <button
              id="kitab-tab-reader"
              type="button"
              role="tab"
              aria-selected={subView === 'reader'}
              aria-controls="kitab-tabpanel"
              className={`kitab-subtab ${subView === 'reader' ? 'active' : ''}`}
              onClick={() => {
                setSubView('reader');
                if (!chapterData && activeChapterMeta) {
                  loadChapter(activeChapterMeta, lastRead?.chapterId === activeChapterMeta.id ? lastRead.pageNumber : 'first');
                }
              }}
            >
              <FileText size={15} /> Pembaca Kitab
            </button>
          </div>
        </div>
        <div className="kitab-topbar-right">
          {onToggleTheme && (
            <button
              type="button"
              className="secondary-button small-button theme-toggle-btn"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode baca malam'}
              title={theme === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Baca Malam'}
            >
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              <span>{theme === 'dark' ? 'Terang' : 'Malam'}</span>
            </button>
          )}
          <span className="pill-badge">Jilid 1 · {manifest.totalPages} Halaman</span>
        </div>
      </div>

      <div id="kitab-tabpanel" role="tabpanel" aria-labelledby={`kitab-tab-${subView}`}>

      {/* VIEW 1: CATALOG & COVER */}
      {subView === 'overview' && (
        <div className="kitab-overview">
          <header className="kitab-section-head">
            <p className="eyebrow">PUSTAKA DIGITAL MUMTI STUDY</p>
            <h1>Asy-Syarh al-Mumti' 'ala Zadil Mustaqni' — Jilid 1</h1>
            <p className="kitab-lead">
              Edisi digital teks Arab terverifikasi berbasis {manifest.publisher.edition} {manifest.publisher.nameId} (
              {manifest.totalPages} halaman) — mencakup Matan, Syarh, dan Hasyiyah Takhrij Hadits untuk 11 bab Kitab
              ath-Thaharah serta terhubung dengan modul kuis Mumti Study.
            </p>
          </header>

          <div className="kitab-hero-card">
            <div className="kitab-cover-frame" aria-label="Sampul Digital Asy-Syarh al-Mumti Jilid 1">
              <div className="kitab-cover-inner">
                <span className="kitab-cover-badge" dir="rtl" lang="ar">
                  المجلد الأول · كتاب الطهارة
                </span>
                <div className="kitab-cover-titles" dir="rtl" lang="ar">
                  <span className="kitab-cover-main">الشَّرْحُ الْمُمْتِعُ</span>
                  <span className="kitab-cover-sub">عَلَى زَادِ الْمُسْتَقْنِعِ</span>
                  <span className="kitab-cover-rule" aria-hidden="true" />
                  <span className="kitab-cover-author">
                    لفضيلة الشيخ العلامة
                    <br />
                    محمد بن صالح العثيمين
                  </span>
                </div>
                <div className="kitab-cover-footer">
                  <span dir="rtl" lang="ar">
                    دار ابن الجوزي — الدمام
                  </span>
                  <small>
                    {manifest.publisher.edition} · {manifest.publisher.hijriDate} · {manifest.totalPages} Hlm
                  </small>
                </div>
              </div>
            </div>

            <div className="kitab-hero-meta">
              <div className="kitab-pill-row">
                <span className="pill-badge">Jilid 1 · Kitab ath-Thaharah</span>
                <span className="pill-badge tone-neutral">11 Bab + Muqaddimah</span>
                {isFullyVerified ? (
                  <span className="pill-badge tone-success">
                    <CheckCircle2 size={13} /> 100% Terverifikasi
                  </span>
                ) : (
                  <span className="pill-badge tone-warning">
                    {totalDigitized} / {manifest.totalPages} Halaman
                  </span>
                )}
              </div>

              <div>
                <h2>{manifest.titleId}</h2>
                <p className="kitab-author-line">
                  {manifest.authorId} · Takhrij Hadits: {manifest.takhrijId}
                </p>
              </div>

              <div className="kitab-specs-grid">
                <div>
                  <span className="muted">Penerbit & Edisi</span>
                  <strong>
                    {manifest.publisher.nameId}, {manifest.publisher.edition} ({manifest.publisher.hijriDate})
                  </strong>
                </div>
                <div>
                  <span className="muted">ISBN Jilid 1</span>
                  <strong>
                    {manifest.publisher.isbnVolume} (Set: {manifest.publisher.isbnSet})
                  </strong>
                </div>
                <div>
                  <span className="muted">Status Teks Arab</span>
                  <strong>
                    {totalDigitized} / {manifest.totalPages} halaman ({verifiedChaptersCount}/{totalMapped} bagian
                    terverifikasi)
                  </strong>
                </div>
              </div>

              <div className="kitab-progress-wrap">
                <div className="kitab-progress-labels">
                  <span>Progres Verifikasi Teks Arab Jilid 1</span>
                  <strong>
                    {totalDigitized} / {manifest.totalPages} Halaman ({progressPct}%)
                  </strong>
                </div>
                <div className="kitab-progress-track">
                  <div className="kitab-progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
              </div>

              <div className="kitab-cta-row">
                {lastRead?.pageNumber ? (
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => jumpToPageNumber(lastRead.pageNumber)}
                  >
                    <BookOpen size={16} /> Lanjutkan Membaca (Hlm. {lastRead.pageNumber})
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => openChapterInReader(chapters.find((c) => c.code === '01') || chapters[0])}
                  >
                    <BookOpen size={16} /> Mulai Membaca Kitab
                  </button>
                )}
                <button type="button" className="secondary-button" onClick={() => setSubView('toc')}>
                  <List size={16} /> Jelajahi Daftar Isi ({totalMapped} Bagian)
                </button>
                {onOpenQuizSection && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => onOpenQuizSection('halaman-25-26')}
                  >
                    <GraduationCap size={16} /> Latihan Kuis Terkait
                  </button>
                )}
              </div>

              {parsedBookmarks.length > 0 && (
                <div className="kitab-overview-bookmarks">
                  <span className="muted">
                    <BookmarkCheck size={13} /> Halaman Ditandai:
                  </span>
                  <div className="kitab-bookmarks-pills">
                    {parsedBookmarks.map((bm) => (
                      <button
                        key={bm.key}
                        type="button"
                        className="pill-badge tone-warning kitab-action-pill"
                        onClick={() => jumpToPageNumber(bm.pageNumber)}
                      >
                        Hlm. {bm.pageNumber}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="kitab-parts-section">
            <div className="kitab-parts-head">
              <h3>Peta Bagian Jilid 1 (Total {manifest.totalPages} Halaman)</h3>
              <span className="muted">Klik kartu untuk langsung membuka bagian terkait</span>
            </div>
            <div className="kitab-parts-grid">
              {[
                {
                  eyebrow: 'BAGIAN 1 · HLM 1–4',
                  title: 'Sampul & Data Kitab',
                  ar: 'الغلاف والبيانات',
                  desc: '4 halaman · Sampul, Basmalah, hak cipta & katalog penerbit.',
                  tone: 'tone-neutral',
                  targetCode: '00a',
                },
                {
                  eyebrow: 'BAGIAN 2 · HLM 5–24',
                  title: 'Muqaddimah Kitab',
                  ar: 'مقدمة الشارح والمؤلف',
                  desc: '20 halaman · Pengantar Syaikh al-Utsaimin & syarh muqaddimah Zad.',
                  tone: 'tone-success',
                  targetCode: '00b',
                },
                {
                  eyebrow: 'BAGIAN 3 · HLM 25–520',
                  title: 'Kitab ath-Thaharah (11 Bab)',
                  ar: 'كتاب الطهارة (١١ باباً)',
                  desc: '496 halaman · Dari Bab al-Miyah hingga Bab al-Haidh.',
                  tone: '',
                  targetCode: '01',
                },
                {
                  eyebrow: 'BAGIAN 4 · HLM 521–544',
                  title: 'Al-Fihris Lengkap',
                  ar: 'الفهرس العام للكتاب',
                  desc: '24 halaman · Indeks lengkap bab dan sub-masalah Jilid 1.',
                  tone: 'tone-neutral',
                  targetCode: 'Fihris',
                },
              ].map((part) => (
                <button
                  key={part.targetCode}
                  type="button"
                  className="kitab-part-card"
                  onClick={() => {
                    const found = chapters.find((c) => c.code === part.targetCode);
                    if (found) openChapterInReader(found);
                  }}
                >
                  <span className={`pill-badge ${part.tone}`}>{part.eyebrow}</span>
                  <strong>{part.title}</strong>
                  <span className="kitab-part-ar" dir="rtl" lang="ar">
                    {part.ar}
                  </span>
                  <p>{part.desc}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: COMPLETE TABLE OF CONTENTS (FIHRIS) */}
      {subView === 'toc' && (
        <div className="kitab-toc">
          <div className="kitab-toc-head">
            <div>
              <p className="eyebrow">PUSTAKA KITAB / JILID 1 / AL-FIHRIS</p>
              <h2>Daftar Isi Lengkap — 11 Bab Kitab ath-Thaharah</h2>
            </div>
            <label className="kitab-search-box">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari bab, judul Arab, atau halaman..."
                aria-label="Cari bab di daftar isi"
              />
            </label>
          </div>

          <div className="kitab-filter-row">
            <div className="kitab-filter-pills">
              {tocFilters.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`pill-badge kitab-filter-btn ${groupFilter === id ? 'is-active' : 'tone-neutral'}`}
                  onClick={() => setGroupFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="muted">
              Menampilkan {filteredChapters.length} dari {chapters.length} bagian · {manifest.totalPages} halaman
            </span>
          </div>

          <div className="kitab-toc-table">
            <div className="kitab-toc-row kitab-toc-th" aria-hidden="true">
              <span>BAB</span>
              <span>JUDUL BAGIAN / BAB</span>
              <span className="kitab-align-right">JUDUL ARAB (FIHRIS)</span>
              <span className="kitab-align-center">HALAMAN</span>
              <span className="kitab-align-right">STATUS & AKSI</span>
            </div>

            {filteredChapters.map((ch) => {
              const isSelected = ch.id === activeChapterId;
              return (
                <div
                  key={ch.id}
                  className={`kitab-toc-row ${isSelected ? 'is-selected' : ''}`}
                >
                  <span className={`kitab-code-badge ${isSelected ? 'is-selected' : ''}`}>{ch.code}</span>
                  <div className="kitab-toc-title-cell">
                    <strong>{ch.titleId}</strong>
                    <span className="kitab-toc-mobile-ar" dir="rtl" lang="ar">
                      {ch.titleAr}
                    </span>
                  </div>
                  <span className="kitab-toc-ar-cell" dir="rtl" lang="ar">
                    {ch.titleAr}
                  </span>
                  <div className="kitab-toc-pages-cell">
                    <strong>
                      hlm. {ch.pageStart}–{ch.pageEnd}
                    </strong>
                    <small>{ch.pageCount} halaman</small>
                  </div>
                  <div className="kitab-toc-actions-cell">
                    {ch.linkedQuizModule && onOpenQuizSection && (
                      <button
                        type="button"
                        className="pill-badge tone-success kitab-action-pill"
                        onClick={() => onOpenQuizSection(ch.linkedQuizModule)}
                        title="Buka modul kuis terkait"
                      >
                        Ada Kuis
                      </button>
                    )}
                    <button
                      type="button"
                      className={`pill-badge kitab-action-pill ${
                        ch.status === 'verified' ? 'tone-success' : ''
                      }`}
                      onClick={() => openChapterInReader(ch)}
                    >
                      {ch.digitizedPages > 0 ? `Baca (${ch.digitizedPages} hlm) →` : 'Buka Bab →'}
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredChapters.length === 0 && (
              <div className="kitab-empty-row">
                {searchQuery.trim()
                  ? `Tidak ada bab yang cocok dengan pencarian “${searchQuery.trim()}”.`
                  : 'Tidak ada bagian pada filter ini.'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: READER WORKSPACE */}
      {subView === 'reader' && (
        <div className="kitab-reader-shell" ref={readerTopRef}>
          {/* Reader Toolbar */}
          <div className="kitab-reader-toolbar">
            <div className="kitab-rt-left">
              <button
                type="button"
                className={`secondary-button small-button kitab-panel-toggle ${
                  activePanel === 'toc' ? 'is-active' : ''
                }`}
                onClick={() => setActivePanel((p) => (p === 'toc' ? 'none' : 'toc'))}
                aria-expanded={activePanel === 'toc'}
              >
                <List size={15} /> Daftar Bab
              </button>
              <button
                type="button"
                className="secondary-button small-button"
                onClick={() => setSubView('toc')}
              >
                <ChevronLeft size={15} /> Fihris
              </button>
              <span className="kitab-rt-crumb">
                Jilid 1 /{' '}
                {activeChapterMeta
                  ? `${formatChapterLabel(activeChapterMeta)}: ${activeChapterMeta.titleId}`
                  : ''}
              </span>
            </div>

            <div className="kitab-rt-controls">
              <form className="kitab-jump-form" onSubmit={handleJumpSubmit}>
                <input
                  type="number"
                  min={1}
                  max={manifest.totalPages}
                  value={jumpInput}
                  onChange={(e) => setJumpInput(e.target.value)}
                  placeholder={`Hlm 1–${manifest.totalPages}`}
                  aria-label="Loncat ke nomor halaman"
                />
                <button type="submit" disabled={!jumpInput.trim()}>
                  Buka
                </button>
              </form>

              <div className="kitab-font-ctrl" role="group" aria-label="Ukuran huruf Arab">
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.max(16, s - 2))}
                  aria-label="Perkecil huruf Arab"
                >
                  <Minus size={14} />
                </button>
                <span>{fontSize}px</span>
                <button
                  type="button"
                  onClick={() => setFontSize((s) => Math.min(32, s + 2))}
                  aria-label="Perbesar huruf Arab"
                >
                  <Plus size={14} />
                </button>
              </div>

              <button
                type="button"
                className={`pill-badge kitab-action-pill ${readerFont === 'naskh' ? '' : 'tone-neutral'}`}
                onClick={() => setReaderFont((f) => (f === 'naskh' ? 'sans' : 'naskh'))}
                title="Ganti gaya tipografi Arab (Naskh klasik vs Sans modern)"
              >
                <Type size={13} /> {readerFont === 'naskh' ? 'Naskh' : 'Modern'}
              </button>

              <button
                type="button"
                className={`pill-badge kitab-action-pill ${showHarakat ? '' : 'tone-neutral'}`}
                onClick={() => setShowHarakat((v) => !v)}
              >
                Harakat: {showHarakat ? 'Aktif' : 'Nonaktif'}
              </button>

              <button
                type="button"
                className={`pill-badge kitab-action-pill ${isBookmarked ? 'tone-warning' : 'tone-neutral'}`}
                onClick={toggleBookmark}
                disabled={!currentPage}
              >
                {isBookmarked ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
                {isBookmarked ? 'Ditandai' : 'Tandai'}
              </button>

              <button
                type="button"
                className={`secondary-button small-button kitab-panel-toggle ${inkMode ? 'is-active' : ''}`}
                onClick={() => {
                  setInkMode((v) => !v);
                  if (!inkVisible) setInkVisible(true);
                }}
                aria-expanded={inkMode}
                disabled={!currentPage}
                title="Coret halaman kitab dengan stylus atau mouse"
              >
                <PenTool size={15} /> Coret
                {pageStrokes.length > 0 && (
                  <span className="kitab-toggle-count">{pageStrokes.length}</span>
                )}
              </button>

              <button
                type="button"
                className={`secondary-button small-button kitab-panel-toggle ${
                  activePanel === 'study' ? 'is-active' : ''
                }`}
                onClick={() => setActivePanel((p) => (p === 'study' ? 'none' : 'study'))}
                aria-expanded={activePanel === 'study'}
              >
                <NotebookPen size={15} /> Catatan
                {currentPageNotes.length + parsedBookmarks.length > 0 && (
                  <span className="kitab-toggle-count">
                    {currentPageNotes.length + parsedBookmarks.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {inkMode && (
            <div className="kitab-ink-bar" role="toolbar" aria-label="Alat coretan stylus">
              <div className="kitab-ink-group">
                <button
                  type="button"
                  className={`kitab-ink-btn ${inkTool === 'pen' ? 'is-active' : ''}`}
                  onClick={() => setInkTool('pen')}
                  title="Pena"
                >
                  <PenTool size={14} /> Pena
                </button>
                <button
                  type="button"
                  className={`kitab-ink-btn ${inkTool === 'highlighter' ? 'is-active' : ''}`}
                  onClick={() => setInkTool('highlighter')}
                  title="Stabilo"
                >
                  <Highlighter size={14} /> Stabilo
                </button>
                <button
                  type="button"
                  className={`kitab-ink-btn ${inkTool === 'eraser' ? 'is-active' : ''}`}
                  onClick={() => setInkTool('eraser')}
                  title="Penghapus per goresan"
                >
                  <Eraser size={14} /> Hapus
                </button>
              </div>

              {inkTool !== 'eraser' && (
                <div className="kitab-ink-group" role="group" aria-label="Warna coretan">
                  {(inkTool === 'highlighter' ? HIGHLIGHT_COLORS : PEN_COLORS).map((c) => {
                    const selected =
                      inkTool === 'highlighter' ? highlightColor === c.hex : penColor === c.hex;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`kitab-swatch ${selected ? 'is-active' : ''}`}
                        style={{ backgroundColor: c.hex }}
                        onClick={() =>
                          inkTool === 'highlighter' ? setHighlightColor(c.hex) : setPenColor(c.hex)
                        }
                        aria-label={`Warna ${c.label}`}
                        title={c.label}
                      />
                    );
                  })}
                </div>
              )}

              {inkTool === 'pen' && (
                <div className="kitab-ink-group" role="group" aria-label="Ketebalan pena">
                  {PEN_SIZES.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      className={`kitab-ink-btn ${penSize === s.value ? 'is-active' : ''}`}
                      onClick={() => setPenSize(s.value)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="kitab-ink-group">
                <button
                  type="button"
                  className={`kitab-ink-btn ${stylusOnly ? 'is-active' : ''}`}
                  onClick={() => setStylusOnly((v) => !v)}
                  title="Jika aktif, hanya ujung stylus yang mencoret dan jari tetap bisa menggulir halaman"
                >
                  Khusus Stylus: {stylusOnly ? 'Aktif' : 'Semua'}
                </button>
              </div>

              <div className="kitab-ink-group kitab-ink-actions">
                <button
                  type="button"
                  className="kitab-ink-icon-btn"
                  onClick={handleInkUndo}
                  disabled={undoStack.length === 0}
                  aria-label="Urungkan coretan"
                  title="Undo"
                >
                  <Undo2 size={14} />
                </button>
                <button
                  type="button"
                  className="kitab-ink-icon-btn"
                  onClick={handleInkRedo}
                  disabled={redoStack.length === 0}
                  aria-label="Ulangi coretan"
                  title="Redo"
                >
                  <Redo2 size={14} />
                </button>
                <button
                  type="button"
                  className="kitab-ink-icon-btn"
                  onClick={() => setInkVisible((v) => !v)}
                  aria-label={inkVisible ? 'Sembunyikan coretan' : 'Tampilkan coretan'}
                  title={inkVisible ? 'Sembunyikan coretan' : 'Tampilkan coretan'}
                >
                  {inkVisible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                <button
                  type="button"
                  className="kitab-ink-icon-btn is-danger"
                  onClick={handleInkClearPage}
                  disabled={pageStrokes.length === 0}
                  aria-label="Hapus semua coretan di halaman ini"
                  title="Bersihkan halaman"
                >
                  <Trash2 size={14} />
                </button>
                {inkSyncState !== 'idle' && (
                  <span className="kitab-ink-sync">
                    {inkSyncState === 'saving'
                      ? 'Menyimpan…'
                      : inkSyncState === 'saved'
                      ? 'Tersimpan'
                      : 'Tersimpan lokal'}
                  </span>
                )}
              </div>
            </div>
          )}

          <div
            className={`kitab-reader-grid ${activePanel === 'toc' ? 'has-toc' : ''} ${
              activePanel === 'study' ? 'has-study' : ''
            }`}
          >
            {/* Left Sidebar: Chapter Jump List (toggleable) */}
            {activePanel === 'toc' && (
              <aside className="kitab-reader-sidebar">
                <div className="kitab-rs-head">
                  <div>
                    <span className="eyebrow">DAFTAR BAB JILID 1</span>
                    <small className="muted" style={{ display: 'block', marginTop: 2 }}>
                      {chapters.length} bagian
                    </small>
                  </div>
                  <button
                    type="button"
                    className="kitab-panel-close"
                    onClick={() => setActivePanel('none')}
                    aria-label="Tutup daftar bab"
                  >
                    <X size={15} />
                  </button>
                </div>
                <div className="kitab-rs-list">
                  {chapters.map((ch) => {
                    const active = ch.id === activeChapterId;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        className={`kitab-rs-item ${active ? 'active' : ''}`}
                        onClick={() => openChapterInReader(ch)}
                      >
                        <div className="kitab-rs-item-top">
                          <strong>{formatChapterLabel(ch)}</strong>
                          <span>
                            hlm. {ch.pageStart}–{ch.pageEnd}
                          </span>
                        </div>
                        <span className="kitab-rs-ar" dir="rtl" lang="ar">
                          {ch.titleAr}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </aside>
            )}

            {/* Center Reading Canvas */}
            <div className="kitab-reader-main">
              {loadingChapter ? (
                <div className="kitab-paper-card">
                  <div className="lazy-panel-fallback" role="status">
                    <LoaderCircle className="saving-spinner" size={20} aria-hidden="true" />
                    <span>Memuat halaman bab…</span>
                  </div>
                </div>
              ) : chapterError ? (
                <div className="kitab-paper-card">
                  <p>{chapterError}</p>
                </div>
              ) : currentPage ? (
                <article
                  className={`kitab-paper-card ${readerFont === 'naskh' ? 'is-naskh' : 'is-sans'} ${
                    inkMode ? 'is-ink-mode' : ''
                  }`}
                >
                  <KitabInkOverlay
                    active={inkMode}
                    visible={inkVisible}
                    tool={inkTool}
                    color={inkTool === 'highlighter' ? highlightColor : penColor}
                    size={inkTool === 'highlighter' ? 18 : penSize}
                    stylusOnly={stylusOnly}
                    strokes={pageStrokes}
                    onCommitStrokes={commitPageStrokes}
                  />
                  <header className="kitab-paper-banner">
                    <div className="kitab-paper-banner-top">
                      <span className="pill-badge">
                        DAR IBN AL-JAUZI · JILID 1 · HALAMAN {currentPage.pageNumber}
                      </span>
                      <span className="kitab-paper-ar-num" dir="rtl" lang="ar">
                        ص {toArabicNum(currentPage.pageNumber)}
                      </span>
                    </div>
                    <h2 className="kitab-paper-ar-title" dir="rtl" lang="ar">
                      {showHarakat
                        ? chapterData.titleArHarakat || chapterData.titleAr
                        : chapterData.titleAr}
                    </h2>
                    <p className="kitab-paper-id-sub">{chapterData.titleId}</p>
                    {currentPage.status === 'empty' && (
                      <span className="pill-badge tone-warning">
                        <Sparkles size={13} /> Teks Arab Halaman Ini Menyusul
                      </span>
                    )}
                  </header>

                  <div className="kitab-blocks-flow">
                    {currentPage.blocks.map((block) => {
                      const arText = showHarakat && block.textArHarakat ? block.textArHarakat : block.textAr;
                      const isMatan = block.type === 'matan';
                      const isFawaid = block.type === 'fawaid';
                      const isHeading = block.type === 'heading';
                      const isQuote = block.type === 'hadith' || block.type === 'quran';
                      const bodyLineHeight = readerFont === 'naskh' ? 2.15 : 2.0;
                      const headingLineHeight = readerFont === 'naskh' ? 1.8 : 1.65;
                      const effectiveFontSize = readerFont === 'naskh' ? fontSize + 2 : fontSize;
                      return (
                        <div
                          key={block.id}
                          className={`kitab-block kitab-block-${block.type} ${isQuote ? 'kitab-block-quote' : ''}`}
                        >
                          {isMatan && (
                            <div className="kitab-block-label-row">
                              <span className="pill-badge">MATAN ZADUL MUSTAQNI'</span>
                              <span className="kitab-matan-ar-tag" dir="rtl" lang="ar">
                                متن زاد المستقنع
                              </span>
                            </div>
                          )}

                          {isFawaid && (
                            <div className="kitab-block-label-row">
                              <span className="pill-badge tone-warning">FAWAID &amp; KAIDAH</span>
                              <span className="kitab-fawaid-ar-tag" dir="rtl" lang="ar">
                                فوائد وضوابط
                              </span>
                            </div>
                          )}

                          <p
                            className={`kitab-ar-text ${isHeading ? 'is-heading' : ''}`}
                            dir="rtl"
                            lang="ar"
                            style={{
                              fontSize: isHeading ? `${effectiveFontSize + 4}px` : `${effectiveFontSize}px`,
                              lineHeight: isHeading ? headingLineHeight : bodyLineHeight,
                            }}
                          >
                            {arText}
                            {Array.isArray(block.footnoteRefs) &&
                              block.footnoteRefs.map((fn) => (
                                <button
                                  key={fn}
                                  type="button"
                                  className="kitab-fn-ref"
                                  onClick={() => scrollToFootnote(fn)}
                                  title={`Lihat catatan kaki ${fn}`}
                                >
                                  [{toArabicNum(fn)}]
                                </button>
                              ))}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {/* Footnotes / Hasyiyah */}
                  {currentPage.footnotes?.length > 0 && (
                    <footer className="kitab-hasyiyah-box">
                      <span className="eyebrow">
                        HASYIYAH & TAKHRIJ HADITS ({manifest.takhrijId.toUpperCase()})
                      </span>
                      {currentPage.footnotes.map((fn) => (
                        <p
                          key={fn.number}
                          id={`kitab-fn-${fn.number}`}
                          className="kitab-hasyiyah-item"
                          dir="rtl"
                          lang="ar"
                          style={{ fontSize: `${hasyiyahFontSize}px` }}
                        >
                          <strong>[{toArabicNum(fn.number)}]</strong>{' '}
                          {showHarakat && fn.textArHarakat ? fn.textArHarakat : fn.textAr}
                        </p>
                      ))}
                    </footer>
                  )}
                </article>
              ) : null}

              {/* Bottom Pagination */}
              <div className="kitab-pagination-bar">
                <button
                  type="button"
                  className="secondary-button small-button"
                  onClick={goPrevPage}
                  disabled={pageIdx === 0 && activeChapterIdx <= 0}
                >
                  <ArrowLeft size={15} /> Sebelumnya
                </button>
                <span className="kitab-page-indicator">
                  Halaman {currentPage?.pageNumber ?? activeChapterMeta?.pageStart ?? 1} dari {manifest.totalPages}
                </span>
                <button
                  type="button"
                  className="primary-button small-button"
                  onClick={goNextPage}
                  disabled={
                    (!chapterData?.pages || pageIdx >= chapterData.pages.length - 1) &&
                    activeChapterIdx >= chapters.length - 1
                  }
                >
                  Berikutnya <ArrowRight size={15} />
                </button>
              </div>
            </div>

            {/* Right Study Panel: Bookmarks, Notes, Quiz Link, Audio (toggleable) */}
            {activePanel === 'study' && (
              <aside className="kitab-reader-panel">
                <div className="kitab-study-topbar">
                  <span className="eyebrow">CATATAN & PENANDA</span>
                  <button
                    type="button"
                    className="kitab-panel-close"
                    onClick={() => setActivePanel('none')}
                    aria-label="Tutup panel catatan"
                  >
                    <X size={15} />
                  </button>
                </div>
                {parsedBookmarks.length > 0 && (
                <div className="kitab-panel-card">
                  <div className="kitab-panel-head">
                    <BookmarkCheck size={16} aria-hidden="true" />
                    <strong>Halaman Ditandai ({parsedBookmarks.length})</strong>
                  </div>
                  <div className="kitab-bookmarks-pills">
                    {parsedBookmarks.map((bm) => (
                      <span
                        key={bm.key}
                        className={`kitab-bm-chip ${
                          currentPage?.pageNumber === bm.pageNumber ? 'is-current' : ''
                        }`}
                      >
                        <button
                          type="button"
                          className="kitab-bm-jump"
                          onClick={() => jumpToPageNumber(bm.pageNumber)}
                        >
                          Hlm. {bm.pageNumber}
                        </button>
                        <button
                          type="button"
                          className="kitab-bm-del"
                          onClick={() => removeBookmarkByKey(bm.key)}
                          aria-label={`Hapus tanda halaman ${bm.pageNumber}`}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="kitab-panel-card">
                <div className="kitab-panel-head">
                  <NotebookPen size={16} aria-hidden="true" />
                  <strong>Catatan Halaman {currentPage?.pageNumber ?? '—'}</strong>
                </div>
                <form className="kitab-note-form" onSubmit={addNote}>
                  <textarea
                    rows={3}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="Tulis faedah fikih, i'rab, atau catatan muraja'ah untuk halaman ini..."
                  />
                  <button type="submit" className="secondary-button small-button" disabled={!noteDraft.trim()}>
                    + Simpan Catatan
                  </button>
                </form>
                {currentPageNotes.length > 0 ? (
                  <ul className="kitab-notes-list">
                    {currentPageNotes.map((n) => (
                      <li key={n.id}>
                        <p>{n.text}</p>
                        <div className="kitab-note-meta">
                          <small>{n.createdAt}</small>
                          <button
                            type="button"
                            className="kitab-note-del"
                            onClick={() => deleteNote(n.id)}
                            aria-label="Hapus catatan"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">Belum ada catatan pada halaman ini. Catatan tersimpan lokal di perangkatmu.</p>
                )}
              </div>

              {activeChapterMeta?.linkedQuizModule && onOpenQuizSection && (() => {
                const isH27_30 = activeChapterMeta.code === '01' && currentPage?.pageNumber >= 27 && currentPage?.pageNumber <= 30;
                const targetQuizId = isH27_30 ? 'halaman-27-30' : activeChapterMeta.linkedQuizModule;
                const quizBtnLabel = isH27_30 ? 'Mulai Kuis Hal. 27–30' : 'Mulai Kuis Bab Ini';
                return (
                <div className="kitab-panel-card is-quiz">
                  <span className="pill-badge tone-success">TERHUBUNG DENGAN MUMTI STUDY</span>
                  <h4>{isH27_30 ? 'Latihan Hal. 27–30 Tersedia' : 'Latihan Bab Ini Tersedia'}</h4>
                  <p>
                    Uji pemahamanmu pada materi <b>{activeChapterMeta.titleId}</b> langsung di Kuis Fokus Mumti Study.
                  </p>
                  <button
                    type="button"
                    className="primary-button small-button"
                    onClick={() => onOpenQuizSection(targetQuizId)}
                  >
                    {quizBtnLabel} <ChevronRight size={15} />
                  </button>
                </div>
                );
              })()}

              {currentPage?.audioRef?.driveFileId && (
                <div className="kitab-panel-card">
                  <div className="kitab-panel-head">
                    <Volume2 size={16} aria-hidden="true" />
                    <strong>Audio Kajian Halaman Ini</strong>
                  </div>
                  <audio
                    controls
                    preload="none"
                    className="audio-player"
                    src={`/api/drive-audio?id=${encodeURIComponent(currentPage.audioRef.driveFileId)}`}
                  >
                    Browser kamu tidak mendukung pemutar audio.
                  </audio>
                </div>
              )}
              </aside>
            )}
          </div>
        </div>
      )}
      </div>
    </section>
  );
}
