# Mumti Study

Ruang latihan interaktif bahasa Arab dan **Syarh al-Mumti' Zadul Mustaqni** (Nahwu, Shorof, dan Pelajaran & Pemahaman).

## Fitur Utama

- **Modul Halaman 5–24 (Muqoddimah):** 90 soal pilihan ganda teks lokal.
- **Modul Halaman 25–26 (Kitab ath-Thaharah):** 22 soal dari Google Drive melalui proxy anti-CORS (`/api/drive-quiz` & `/api/drive-audio`) dengan tipe `mcq_text`, `mcq_audio` (A–D + transkrip muraja'ah), dan `essay` (kunci rujukan evaluasi mandiri).
- **Modul Halaman 27–30 (Bab al-Miyah):** 22 soal lengkap (`mcq_text`, `mcq_audio`, dan `essay`).
- **Pustaka & Pembaca Kitab Jilid 1 (544 Halaman):** Pembaca digital *Asy-Syarh al-Mumti'* lengkap (Matan, Syarh, Fawaid, dan Hasyiyah Takhrij Hadits) dengan pilihan tipografi **Naskh Kitab (`Amiri`)** & **Sans Modern**, toggle Harakat, coretan stylus tersinkronisasi (`/api/kitab-annotations`), serta **Mode Baca Malam (*Dark Mode*)**.
- **Mode Latih Ulang Soal Salah:** Klik kartu **Perlu diulang** untuk melatih ulang soal yang sebelumnya salah; soal yang dijawab benar otomatis dihapus dari daftar salah.
- **Akun, Progres & Panel Superadmin:** Akun, sesi login (`HttpOnly` cookie), hasil latihan, dan draft **Lanjutkan pelajaran** disimpan di PostgreSQL melalui `/api/auth`, `/api/progress`, dan `/api/admin`.

## Menjalankan Secara Lokal

1. Jalankan `npm install`.
2. Salin `.env.example` menjadi `.env.local` dan isi `DATABASE_URL` (serta opsional `DRIVE_QUIZ_H25_26_URL`). Alternatif: `npx vercel link`, lalu `npx vercel env pull .env.local`.
3. Jalankan `npm run dev`. Vite menjalankan frontend dan seluruh rute `/api/*` secara lokal.
4. Untuk migrasi skema database eksplisit: `npm run db:migrate`. Untuk verifikasi: jalankan `npm test` dan `npm run build`.

## Deployment & Keamanan (Vercel)

- Folder `api/` dijalankan sebagai Vercel Functions (`auth`, `progress`, `admin`, `health`, `drive-quiz`, `drive-audio`).
- Header keamanan HTTP (CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`) dikonfigurasi di `vercel.json`.
- Koneksi PostgreSQL otomatis menormalisasi mode SSL ke `sslmode=verify-full`, kata sandi di-hash menggunakan async `scrypt`, dan sesi kadaluarsa dibersihkan secara berkala.
- Untuk menetapkan akun Superadmin, ubah kolom `role` akun terdaftar menjadi `admin` melalui akses database tepercaya.
- Jangan pernah memberi awalan `VITE_` pada variabel rahasia atau meng-commit `.env.local`.
