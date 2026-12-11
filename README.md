# Cremalpha — Penghitung Espresso & Gramasi Kopi

Aplikasi web ringan untuk mencatat jumlah espresso yang dibuat, gramasi kopi (dose & yield), reset counter sesi, dan melihat statistik per bulan. Nyaman dipakai di **PC** maupun **Handphone**.

## Cara Menjalankan

1. Buka terminal di folder proyek ini lalu jalankan:
   ```bash
   npm start
   ```
2. Di **PC**, buka browser ke `http://localhost:3000`.
3. Di **Handphone** (pastikan berada di jaringan Wi-Fi yang sama dengan PC), buka alamat LAN yang tercetak di terminal atau lihat di tab **Pengaturan** (contoh: `http://192.168.1.10:3000`).

> Semua data otomatis disimpan di `data/cremalpha.json`, sehingga catatan dari PC dan handphone langsung tersinkron. Jika folder `public/` di-host sebagai web statis tanpa server Node, aplikasi tetap berjalan menggunakan penyimpanan lokal browser (`localStorage`).

## Fitur Utama

- **Counter Sesi & Tombol Reset Aman**: Menghitung jumlah shot dan total gramasi sesi aktif. Tombol **Reset Sesi** meng-nol-kan counter tanpa menghapus riwayat & statistik bulanan (dilengkapi tombol **Undo**).
- **Quick +1 Espresso & Form Gramasi Lengkap**: Input `Dose (g)`, `Yield (g)`, rasio otomatis (`1:2.0`), **Shot Timer** bawaan, jenis minuman, nama beans, evaluasi rasa, dan catatan.
- **Statistik Bulanan**: Total espresso, total gramasi (`g` & `kg`), rata-rata per shot/hari, hari paling produktif, grafik batang harian, tren 6 bulan terakhir, serta breakdown minuman & biji kopi.
- **Backup & Export**: Export ke JSON atau CSV (Excel), serta Import JSON.

## Pengujian

```bash
npm test
```
