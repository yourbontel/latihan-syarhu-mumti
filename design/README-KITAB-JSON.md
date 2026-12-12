# Struktur Data JSON — Pembaca Kitab Asy-Syarh al-Mumti' (Jilid 1)

Lokasi data publik (otomatis ter-deploy di Vercel lewat folder `public/`):
- `public/data/kitab/jilid-01/book-manifest.json` — Metadata kitab & daftar isi lengkap (14 bagian, 544 halaman).
- `public/data/kitab/jilid-01/chapters/*.json` — 14 file template per bab siap diisi bertahap per halaman.

Sinkronisasi ID modul kuis (`src/data.js`):
- `00b-muqaddimah.json` -> `linkedQuizModule: "halaman-5-24"` (`ALL_SECTION_ID`)
- `01-bab-al-miyah.json` -> `linkedQuizModule: "halaman-25-26"` (`THAHARAH_SECTION_ID`)

Skema validasi tersimpan di `design/kitab-chapter-schema.json`, selaras dengan desain UI di `design/syarhu-mumti-reader-light.figcraft`.
