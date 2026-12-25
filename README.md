<div align="center">
  <img src="meetingrecap.png" alt="MeetingRecap Logo" width="88" />
  <h1>MeetingRecap</h1>
  <p>Aplikasi desktop Windows ringan untuk merekam rapat Zoom secara lokal dan menghasilkan ringkasan, action items, serta transkrip bertimestamp secara otomatis.</p>

  <p>
    <a href="https://github.com/wisnuarkana/MeetingRecap/releases/latest">
      <img src="https://img.shields.io/github/v/release/wisnuarkana/MeetingRecap?style=flat-square&color=2563EB&label=Download" alt="Latest Release" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square" alt="Windows x64" />
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/AI-Groq%20%7C%20100%25%20Offline-10B981?style=flat-square" alt="AI Modes" />
    <img src="https://img.shields.io/github/license/wisnuarkana/MeetingRecap?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="https://github.com/wisnuarkana/MeetingRecap/releases/latest"><strong>Unduh Installer Windows (.exe)</strong></a>
  </p>
</div>

<p align="center">
  <img src="https://github.com/user-attachments/assets/f354c69c-6e53-463f-b184-a70255e8aee4" alt="Layar Awal MeetingRecap" width="48%" />
  &nbsp;
  <img src="https://github.com/user-attachments/assets/eff0ed81-e26c-4e55-8fd1-31a2ce1e3604" alt="Dashboard MeetingRecap" width="48%" />
</p>

# MeetingRecap

Aplikasi desktop Windows ringan untuk merekam rapat Zoom secara lokal dan menghasilkan ringkasan eksekutif, poin diskusi utama, *action items*, serta transkrip bertimestamp yang tersinkronisasi dua arah dengan pemutar video.

---

## Fitur Utama

- **Perekaman Jendela Zoom & Layar Penuh**
  - Jalur **Windows Graphics Capture (WGC)** native untuk merekam jendela `Zoom.exe` saja tanpa ikut menangkap jendela lain yang berada di atasnya (dengan pacer konstan 15 FPS).
  - Jalur **Seluruh Layar (Monitor Utama)** berbasis `ddagrab` dengan fallback otomatis ke `gdigrab desktop`.
  - Merekam ke format sementara `.mkv` yang tahan *crash* lalu otomatis diremux menjadi `video.mp4` (maks 720p, 15 FPS).
- **Audio Sistem & Mikrofon Native (WASAPI)**
  - Merekam suara peserta rapat lewat **WASAPI Loopback** ditambah mikrofon aktif tanpa memerlukan *Stereo Mix* atau *VB-Cable*.
- **Dua Mode Analisis Ringkasan AI**
  - **Cloud (Groq):** Cepat dan ringan untuk semua spesifikasi komputer tanpa perlu mengunduh model.
  - **Lokal (Bawaan Aplikasi via `llama.cpp`):** Menyatu penuh menggunakan `llama-server.exe` on-demand tanpa perlu memasang Ollama. Proses otomatis dimatikan setelah selesai agar RAM langsung bebas kembali.
- **Deteksi RAM Otomatis (4 Tier Model)**
  - Mendeteksi kapasitas RAM perangkat dan merekomendasikan model `.gguf` (`Q4_K_M`) yang sesuai untuk **4 GB**, **8 GB**, **16 GB**, dan **32 GB+**.
  - Unduhan dan penghapusan model `.gguf` langsung dari menu Pengaturan dengan indikator progres real-time.
- **Sinkronisasi Video & Mini Q&A**
  - Klik chip timestamp `[HH:MM:SS]` di tab **Ringkasan**, **Action Items**, **Transkrip**, maupun balasan kartu **Tanya tentang Rapat Ini** untuk langsung melompat ke momen video tersebut.
- **Ekspor & Penyimpanan Lokal**
  - Ekspor cepat ke **Microsoft Word (`.doc`)**, **Markdown (`.md`)**, **Teks Polos (`.txt`)**, atau **Subtitle (`.srt`)**.
  - Riwayat rapat, transkrip, dan status *action items* tersimpan lokal di SQLite (`Documents/MeetingRecap/meetingrecap.db`).
- **Impor File Media Lokal**
  - Mendukung pemrosesan langsung file rekaman `.mp4`, `.mkv`, `.mov`, `.webm`, `.mp3`, `.wav`, dan `.m4a`.

---

## Arsitektur & Tech Stack

| Lapisan | Teknologi |
| --- | --- |
| Desktop Shell | [Tauri v2](https://v2.tauri.app/) (Rust) |
| Frontend | React 19, Vite, TypeScript, Tailwind CSS v4, Poppins (`@fontsource/poppins`) |
| Perekaman Video | Windows Graphics Capture API (`windows-capture`) & FFmpeg (`ddagrab` / `gdigrab`) |
| Perekaman Audio | Windows WASAPI Loopback & Capture (`windows` crate + `hound`) |
| Database Lokal | SQLite (`rusqlite` bundled, WAL mode) |
| Kredensial Aman | Windows Credential Manager (`keyring`) |
| Transkripsi Suara | Groq Whisper API (`whisper-large-v3-turbo`) |
| Ringkasan AI | Groq Chat Completions API (Cloud) atau `llama-server.exe` / `llama.cpp` (Lokal) |

---

## Prasyarat & Build dari Source

### 1. Prasyarat Sistem
- **Windows 10/11 (x64)**
- **Node.js** v18 atau lebih baru
- **Rust & Cargo** (`x86_64-pc-windows-msvc`)
- **Visual Studio Build Tools** dengan workload *Desktop development with C++*
- **WebView2 Runtime** (umumnya sudah tersedia di Windows 10/11)

### 2. Instal Dependensi Frontend
```powershell
npm install --legacy-peer-deps
```

### 3. Siapkan Binary Eksternal (Wajib untuk Build Desktop)
Binary berukuran besar tidak disertakan di repositori GitHub. Unduh dan tempatkan pada folder berikut sebelum menjalankan `tauri dev` atau `tauri build`:

1. **FFmpeg Sidecar**
   - Unduh build statis Windows x64 FFmpeg (`ffmpeg.exe`).
   - Ganti namanya menjadi `ffmpeg-x86_64-pc-windows-msvc.exe` dan letakkan di:
     ```text
     src-tauri/binaries/ffmpeg-x86_64-pc-windows-msvc.exe
     ```

2. **`llama-server` (`llama.cpp`)**
   - Unduh rilis Windows **Vulkan x64** (atau CPU x64) dari repositori resmi [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases).
   - Ekstrak `llama-server.exe` beserta seluruh file `.dll` pendukungnya ke:
     ```text
     src-tauri/resources/llama/
     ```

### 4. Jalankan dalam Mode Pengembangan
```powershell
npm run tauri dev
```

### 5. Build Installer Windows (`.exe` / `.msi`)
```powershell
npm run tauri build
```
Hasil installer tersedia di `src-tauri/target/release/bundle/`.

---

## Panduan Pengguna Singkat

1. **Siapkan Groq API Key:** Buat API key gratis (`gsk_...`) di [console.groq.com](https://console.groq.com), lalu simpan di menu **Pengaturan**. Kunci ini digunakan untuk transkripsi suara (Whisper) serta mode Cloud (Groq).
2. **Pilih Mode Analisis AI:**
   - Pilih **Cloud (Groq)** untuk pemrosesan tercepat tanpa mengunduh model.
   - Pilih **Lokal (Bawaan Aplikasi)** untuk membuat ringkasan langsung di PC menggunakan model `.gguf` yang sesuai dengan RAM perangkat.
3. **Rekam atau Upload Rekaman:** Klik **Rekam Rapat Baru**, pilih jendela `Zoom.exe` (atau **Seluruh Layar**), lalu mulai merekam. Saat merekam jendela Zoom, Anda bebas membuka jendela lain di atasnya—cukup pastikan jendela Zoom tidak di-minimize ke taskbar.
4. **Tinjau & Ekspor:** Setelah pemrosesan selesai, gunakan panel **Ringkasan**, **Action Items**, **Transkrip**, atau kartu **Tanya tentang Rapat Ini**, lalu ekspor hasilnya melalui tombol **Ekspor**.

---

## Rekomendasi Model AI Lokal per Kapasitas RAM

Semua model menggunakan format kuantisasi `Q4_K_M` (`.gguf`) dan disimpan di `Documents/MeetingRecap/models/`:

| Tier RAM | Kapasitas Terdeteksi | Model yang Direkomendasikan | Estimasi Ukuran | Catatan |
| --- | --- | --- | --- | --- |
| **4 GB** | ≤ 6 GB | `Qwen2.5 0.5B Instruct` / `Qwen2.5 1.5B Instruct` | ~490 MB / ~1.12 GB | Tutup Zoom sebelum analisis dimulai agar RAM lega |
| **8 GB** | > 6 – 12 GB | `Qwen2.5 3B Instruct` | ~2.1 GB | Ringan dan cukup untuk rapat standar |
| **16 GB** | > 12 – 24 GB | `Qwen2.5 7B Instruct` | ~4.7 GB | Seimbang antara akurasi dan kecepatan |
| **32 GB+** | > 24 GB | `Qwen2.5 14B Instruct` | ~9.0 GB | Kualitas ringkasan maksimal |

---

## Privasi & Keamanan

- **Video 100% Lokal:** Seluruh rekaman `video.mp4`, file model `.gguf`, dan database `meetingrecap.db` disimpan secara lokal di `Documents/MeetingRecap/`.
- **Penyimpanan Kredensial Aman:** Groq API Key disimpan terenkripsi di **Windows Credential Manager** (service: `MeetingRecap`), bukan di `localStorage` maupun file teks biasa.
- **Audio Sementara Otomatis Dihapus:** Audio terkompresi (`temp_audio.mp3` dan potongan chunk bila ada) langsung dihapus dari disk setelah proses transkripsi selesai, sementara `video.mp4` tetap tersimpan aman.
- **Eksekusi Lokal Terisolasi:** Server `llama-server.exe` hanya diikat ke `127.0.0.1` pada port acak selama proses ringkasan berlangsung dan langsung dihentikan setelah selesai.

---

## Lisensi

Proyek ini dirilis untuk penggunaan pribadi dan pengembangan komunitas. Pastikan Anda mematuhi lisensi masing-masing komponen pihak ketiga (FFmpeg, `llama.cpp`, dan model Qwen2.5).
