# Lilo

Asisten suara pribadi berbahasa Indonesia untuk Windows, dibangun di atas [Handy](https://github.com/cjpais/Handy).

## Cara pakai

Tahan **Shift kanan**, ngomong, lalu lepas.

| Yang diucapkan              | Hasilnya                 |
| --------------------------- | ------------------------ |
| "halo nama gue Bagas"       | diketik di tempat kursor |
| "Lilo, tolong buka YouTube" | dikerjakan Lilo          |

Lilo cuma aktif kalau namanya disebut di awal ("Lilo …", "halo Lilo …").
**Ctrl kanan** langsung ke Lilo tanpa nyebut nama. **Esc** membatalkan.

## Yang bisa dilakukan Lilo

- Buka aplikasi, situs, dan folder
- Cari di Google, YouTube, dan Spotify
- Kontrol media dan volume
- Melihat layar lalu menjawab pertanyaan tentang isinya

### Timer, jendela, file, dan YouTube

- "Lilo, timer 25 menit", "ingetin jam 9 belajar CV", "pause 20 menit lagi", "tidurin laptop setengah jam lagi" (ada jeda 30 detik buat batal).
- "Lilo, tutup tab", "tutup Chrome". Aplikasi hanya diminta menutup, jadi masih bisa menanyakan simpan.
- "Lilo, buka PDF machine learning bab 3" mencari dokumen dan media di folder yang terdaftar.
- Saat YouTube di depan: "full screen", "maju 30 detik", "mundur", "subtitle", "percepat", "video selanjutnya".

## Privasi

Suara diubah jadi teks di laptop. Teksnya dikirim ke [Groq](https://groq.com) untuk dirapikan atau dijawab, begitu juga screenshot kalau Lilo diminta melihat layar. Percakapan dengan Lilo disimpan di `assistant/chat.json` sampai kamu bilang "Lilo, hapus percakapan", dan yang terbaru ikut dikirim bersama permintaan berikutnya.

## Pasang

Butuh Python 3 dan semua kebutuhan build Handy (lihat [BUILD.md](BUILD.md)).

1. Buat `assistant/.env` berisi `GROQ_API_KEY=...`
2. Opsional: isi daftar sendiri di `assistant/`, formatnya `{"nama": "tujuan"}`
   - `shortcuts.json`: situs (`https://…`)
   - `folders.json`: folder (path atau `shell:Downloads`)
   - `playlists.json`: link playlist Spotify
3. Build: `bun run tauri build --no-bundle`
4. Jalankan `src-tauri/target/release/handy.exe`

Aplikasi ini hanya untuk build lokal: `handy.exe` mencari folder `assistant` di tempat dia di-build.

## Kredit dan lisensi

Lilo adalah turunan [Handy](https://github.com/cjpais/Handy), aplikasi dikte offline karya [CJ Pais](https://github.com/cjpais) dan [para kontributornya](https://github.com/cjpais/Handy/graphs/contributors). Perekaman, transkripsi, shortcut, dan sebagian besar kode di sini berasal dari mereka. Yang ditambahkan di Lilo: asisten suara, island, dan jendela Lilo.

Riwayat commit Handy tidak dibawa ke repo ini; silakan lihat di repo aslinya.

Lisensi MIT, hak cipta asli milik CJ Pais, lihat [LICENSE](LICENSE).
