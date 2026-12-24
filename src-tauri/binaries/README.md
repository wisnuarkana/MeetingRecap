# Placeholder sidecar FFmpeg (Tahap 1)

Letakkan biner resmi FFmpeg Windows di folder ini dengan nama:
`ffmpeg-x86_64-pc-windows-msvc.exe`

Pada Tahap 1, file `ffmpeg-x86_64-pc-windows-msvc.exe` yang ada adalah stub kecil
agar konfigurasi `externalBin: ["binaries/ffmpeg"]` lolos pemeriksaan `cargo check`
dan `npm run tauri dev`. Ganti dengan biner FFmpeg asli pada Tahap 2 (modul rekaman).
