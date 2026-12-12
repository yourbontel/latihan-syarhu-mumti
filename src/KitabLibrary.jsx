import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  GraduationCap,
  List,
  LoaderCircle,
  Minus,
  NotebookPen,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import './kitab.css';

const MANIFEST_URL = '/data/kitab/jilid-01/book-manifest.json';
const STORAGE_PREFIX = 'mumti_kitab_v1';

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
const toArabicNum = (n) => String(n).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]);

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

export default function KitabLibrary({ user, onBack, onOpenQuizSection }) {
  const [manifest, setManifest] = useState(null);
  const [manifestError, setManifestError] = useState('');
  const [loadingManifest, setLoadingManifest] = useState(true);

  const [subView, setSubView] = useState('overview'); // 'overview' | 'toc' | 'reader'
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('all'); // 'all' | 'thaharah' | 'quiz' | 'pending'

  const [activeChapterId, setActiveChapterId] = useState('j1-01-bab-al-miyah');
  const [chapterData, setChapterData] = useState(null);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [chapterError, setChapterError] = useState('');
  const [pageIdx, setPageIdx] = useState(0);

  // Reader preferences
  const [fontSize, setFontSize] = useState(21);
  const [showHarakat, setShowHarakat] = useState(true);
  const [readerMode, setReaderMode] = useState('matan-syarh'); // 'matan-syarh' | 'split'
  const [showTocDrawer, setShowTocDrawer] = useState(false);

  // Local bookmarks & notes keyed per user
  const userKey = user?.id || user?.email || 'guest';
  const bookmarksKey = `${STORAGE_PREFIX}_bookmarks_${userKey}`;
  const notesKey = `${STORAGE_PREFIX}_notes_${userKey}`;

  const [bookmarks, setBookmarks] = useState(() => loadJsonStorage(bookmarksKey, []));
  const [notesByPage, setNotesByPage] = useState(() => loadJsonStorage(notesKey, {}));
  const [noteDraft, setNoteDraft] = useState('');

  const chapterCacheRef = useRef(new Map());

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

  const loadChapter = async (chapter) => {
    if (!chapter) return;
    setActiveChapterId(chapter.id);
    setPageIdx(0);
    setChapterError('');

    const cached = chapterCacheRef.current.get(chapter.id);
    if (cached) {
      setChapterData(cached);
      return;
    }

    setLoadingChapter(true);
    try {
      const res = await fetch(`/data/kitab/jilid-01/${chapter.file}`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      chapterCacheRef.current.set(chapter.id, data);
      setChapterData(data);
    } catch {
      setChapterError(`Gagal memuat data ${chapter.titleId}.`);
      setChapterData(null);
    } finally {
      setLoadingChapter(false);
    }
  };

  const openChapterInReader = (chapter) => {
    setSubView('reader');
    setShowTocDrawer(false);
    loadChapter(chapter);
  };

  const chapters = manifest?.chapters || [];
  const activeChapterMeta = useMemo(
    () => chapters.find((c) => c.id === activeChapterId) || chapters[2] || chapters[0] || null,
    [chapters, activeChapterId]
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

  const toggleBookmark = () => {
    if (!pageKey) return;
    const next = isBookmarked ? bookmarks.filter((k) => k !== pageKey) : [...bookmarks, pageKey];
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
    } else if (activeChapterIdx > 0) {
      loadChapter(chapters[activeChapterIdx - 1]);
    }
  };
  const goNextPage = () => {
    if (chapterData?.pages && pageIdx < chapterData.pages.length - 1) {
      setPageIdx((i) => i + 1);
    } else if (activeChapterIdx >= 0 && activeChapterIdx < chapters.length - 1) {
      loadChapter(chapters[activeChapterIdx + 1]);
    }
  };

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
              type="button"
              role="tab"
              aria-selected={subView === 'overview'}
              className={`kitab-subtab ${subView === 'overview' ? 'active' : ''}`}
              onClick={() => setSubView('overview')}
            >
              <BookOpen size={15} /> Katalog & Sampul
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'toc'}
              className={`kitab-subtab ${subView === 'toc' ? 'active' : ''}`}
              onClick={() => setSubView('toc')}
            >
              <List size={15} /> Daftar Isi ({totalMapped})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'reader'}
              className={`kitab-subtab ${subView === 'reader' ? 'active' : ''}`}
              onClick={() => {
                setSubView('reader');
                if (!chapterData && activeChapterMeta) loadChapter(activeChapterMeta);
              }}
            >
              <FileText size={15} /> Pembaca Kitab
            </button>
          </div>
        </div>
        <span className="pill-badge">Jilid 1 · {manifest.totalPages} Halaman</span>
      </div>

      {/* VIEW 1: CATALOG & COVER */}
      {subView === 'overview' && (
        <div className="kitab-overview">
          <header className="kitab-section-head">
            <p className="eyebrow">PUSTAKA DIGITAL MUMTI STUDY</p>
            <h1>Digitalisasi Kitab Asy-Syarh al-Mumti' — Jilid 1</h1>
            <p className="kitab-lead">
              Edisi digital terstruktur berbasis {manifest.publisher.edition} {manifest.publisher.nameId} (
              {manifest.totalPages} halaman) — dilengkapi navigasi 11 bab Kitab ath-Thaharah dan terhubung langsung
              dengan modul kuis Mumti Study.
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
                <span className="pill-badge tone-warning">Template & Fihris Siap</span>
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
                  <span className="muted">Status Digitalisasi</span>
                  <strong>
                    {totalDigitized > 0
                      ? `${totalDigitized} / ${manifest.totalPages} halaman terisi`
                      : 'Kerangka Siap · Teks Menyusul'}
                  </strong>
                </div>
              </div>

              <div className="kitab-progress-wrap">
                <div className="kitab-progress-labels">
                  <span>Progres Tahap 1 — Struktur Fihris & Template Pembaca</span>
                  <strong>
                    {totalMapped} / {totalMapped} Bagian Terpetakan
                  </strong>
                </div>
                <div className="kitab-progress-track">
                  <div className="kitab-progress-fill" style={{ width: '100%' }} />
                </div>
              </div>

              <div className="kitab-cta-row">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => openChapterInReader(chapters.find((c) => c.code === '01') || chapters[0])}
                >
                  <BookOpen size={16} /> Buka Template Pembaca Kitab
                </button>
                <button type="button" className="secondary-button" onClick={() => setSubView('toc')}>
                  <List size={16} /> Jelajahi Daftar Isi (11 Bab)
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
              {[
                ['all', `Semua Bagian (${chapters.length})`],
                ['thaharah', 'Kitab ath-Thaharah (11 Bab)'],
                ['quiz', `Ada Kuis Terkait (${chapters.filter((c) => c.linkedQuizModule).length})`],
                ['pending', 'Teks Menyusul'],
              ].map(([id, label]) => (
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
                      Buka Template →
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredChapters.length === 0 && (
              <div className="kitab-empty-row">
                Tidak ada bab yang cocok dengan pencarian &ldquo;{searchQuery}&rdquo;.
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: READER WORKSPACE */}
      {subView === 'reader' && (
        <div className="kitab-reader-shell">
          {/* Reader Toolbar */}
          <div className="kitab-reader-toolbar">
            <div className="kitab-rt-left">
              <button
                type="button"
                className="secondary-button small-button kitab-mobile-toc-btn"
                onClick={() => setShowTocDrawer((v) => !v)}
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
                Jilid 1 / {activeChapterMeta ? `${activeChapterMeta.code === '00b' ? 'Muqaddimah' : activeChapterMeta.code === 'Fihris' ? 'Al-Fihris' : `Bab ${activeChapterMeta.code}`}: ${activeChapterMeta.titleId}` : ''}
              </span>
            </div>

            <div className="kitab-rt-controls">
              <div className="kitab-segmented" role="group" aria-label="Mode tampilan baca">
                <button
                  type="button"
                  className={readerMode === 'matan-syarh' ? 'active' : ''}
                  onClick={() => setReaderMode('matan-syarh')}
                >
                  Matan + Syarh
                </button>
                <button
                  type="button"
                  className={readerMode === 'split' ? 'active' : ''}
                  onClick={() => setReaderMode('split')}
                >
                  Split Terjemah
                </button>
              </div>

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
            </div>
          </div>

          <div className="kitab-reader-grid">
            {/* Left Sidebar: Chapter Jump List */}
            <aside className={`kitab-reader-sidebar ${showTocDrawer ? 'is-open' : ''}`}>
              <div className="kitab-rs-head">
                <span className="eyebrow">DAFTAR BAB JILID 1</span>
                <span className="muted">{chapters.length} bagian</span>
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
                        <strong>
                          {ch.code === '00a'
                            ? 'Bagian Awal'
                            : ch.code === '00b'
                            ? 'Muqaddimah'
                            : ch.code === 'Fihris'
                            ? 'Al-Fihris'
                            : `Bab ${ch.code}`}
                        </strong>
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
                <article className="kitab-paper-card">
                  <header className="kitab-paper-banner">
                    <span className="pill-badge">
                      DAR IBN AL-JAUZI · JILID 1 · HALAMAN {currentPage.pageNumber}
                    </span>
                    <h2 className="kitab-paper-ar-title" dir="rtl" lang="ar">
                      {showHarakat
                        ? chapterData.titleArHarakat || chapterData.titleAr
                        : chapterData.titleAr}
                    </h2>
                    <p className="kitab-paper-id-sub">{chapterData.titleId}</p>
                    {currentPage.status === 'empty' && (
                      <span className="pill-badge tone-warning">
                        <Sparkles size={13} /> Template Siap — Teks Arab Halaman Ini Menyusul
                      </span>
                    )}
                  </header>

                  <div className="kitab-blocks-stack">
                    {currentPage.blocks.map((block) => {
                      const arText = showHarakat && block.textArHarakat ? block.textArHarakat : block.textAr;
                      const isMatan = block.type === 'matan';
                      const isHeading = block.type === 'heading';
                      return (
                        <div
                          key={block.id}
                          className={`kitab-block kitab-block-${block.type} ${
                            readerMode === 'split' ? 'is-split' : ''
                          }`}
                        >
                          {isMatan && (
                            <div className="kitab-block-label-row">
                              <span className="pill-badge">MATAN ZADUL MUSTAQNI'</span>
                              <span className="muted">Blok Matan</span>
                            </div>
                          )}
                          {block.type === 'syarh' && (
                            <div className="kitab-block-label-row">
                              <span className="pill-badge tone-neutral">SYARH SYAIKH AL-UTSAIMIN</span>
                              <span className="muted">Halaman {currentPage.pageNumber}</span>
                            </div>
                          )}

                          <div className={`kitab-block-content ${readerMode === 'split' ? 'split-cols' : ''}`}>
                            <p
                              className={`kitab-ar-text ${isHeading ? 'is-heading' : ''}`}
                              dir="rtl"
                              lang="ar"
                              style={{
                                fontSize: isHeading ? `${fontSize + 4}px` : `${fontSize}px`,
                                lineHeight: isHeading ? 1.65 : 1.9,
                              }}
                            >
                              {arText}
                              {Array.isArray(block.footnoteRefs) &&
                                block.footnoteRefs.map((fn) => (
                                  <sup key={fn} className="kitab-fn-ref">
                                    [{toArabicNum(fn)}]
                                  </sup>
                                ))}
                            </p>

                            {readerMode === 'split' && (
                              <div className="kitab-translation-col">
                                <span className="eyebrow">Terjemah / Ringkasan</span>
                                <p>
                                  {block.translationId ||
                                    'Slot terjemah bahasa Indonesia siap diisi pada field translationId di file JSON bab ini.'}
                                </p>
                              </div>
                            )}
                          </div>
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
                        <p key={fn.number} className="kitab-hasyiyah-item" dir="rtl" lang="ar">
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

            {/* Right Study Panel: Notes, Quiz Link, Audio */}
            <aside className="kitab-reader-panel">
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

              {activeChapterMeta?.linkedQuizModule && onOpenQuizSection && (
                <div className="kitab-panel-card is-quiz">
                  <span className="pill-badge tone-success">TERHUBUNG DENGAN MUMTI STUDY</span>
                  <h4>Latihan Bab Ini Tersedia</h4>
                  <p>
                    Uji pemahamanmu pada materi <b>{activeChapterMeta.titleId}</b> langsung di Kuis Fokus Mumti Study.
                  </p>
                  <button
                    type="button"
                    className="primary-button small-button"
                    onClick={() => onOpenQuizSection(activeChapterMeta.linkedQuizModule)}
                  >
                    Mulai Kuis Bab Ini <ChevronRight size={15} />
                  </button>
                </div>
              )}

              <div className="kitab-panel-card">
                <div className="kitab-panel-head">
                  <Volume2 size={16} aria-hidden="true" />
                  <strong>Audio Kajian Terkait</strong>
                </div>
                <p className="muted">
                  Slot pemutar audio syarh per halaman (siap dihubungkan dengan Google Drive Audio Mumti Study lewat
                  field <code>audioRef</code>).
                </p>
                <span className="pill-badge tone-neutral">
                  {currentPage?.audioRef?.driveFileId ? 'Audio Siap Diputar' : 'Menunggu Tautan Audio'}
                </span>
              </div>
            </aside>
          </div>
        </div>
      )}
    </section>
  );
}
