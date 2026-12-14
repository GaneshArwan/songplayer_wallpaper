# 超かぐや姫！ (Cosmic Princess Kaguya!) — Wallpaper Musik, MV & Karaoke All-in-One

[![VirusTotal](https://img.shields.io/badge/VirusTotal-0%2F63%20clean-brightgreen?logo=virustotal)](https://www.virustotal.com/gui/file/cacef5b1eb2c6ee0ae3efe4ce3e9465a10949be44f63a8140a03c4db13f5b517)

**Bahasa:** [English](../README.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [简体中文](README.zh.md) | **Bahasa Indonesia**

Pemutar musik, video musik (MV), dan karaoke dwibahasa hemat sumber daya untuk **Wallpaper Engine** dan **browser lokal**.

Dilengkapi pemutaran MV tersinkronisasi (Cinema Layar Penuh atau Jendela Kecil yang bisa digeser), subtitle dwibahasa bertumpuk/berdampingan & furigana Romaji (`<ruby>`), Karaoke Wipe sinkron vokal dengan warna multi-penyanyi, 3 preset performa (`15 FPS` / visualizer `Uncapped` + Karaoke `60 FPS` / `Tanpa Batas`), impor lagu/MV-only `.webm`/latar/subtitle kustom, ikon Font Awesome 7.3.1 offline self-hosted, serta mode browser lokal sekali klik dengan dukungan penuh keyboard fisik & tombol media hardware.

## Daftar Isi

- [Mulai Cepat & Instalasi](#mulai-cepat--instalasi)
  - [Opsi A: Mode Lokal Sekali Klik (Keyboard Fisik & Tombol Media)](#opsi-a-mode-lokal-sekali-klik-keyboard-fisik--tombol-media)
  - [Opsi B: Steam Workshop (Wallpaper Engine Desktop)](#opsi-b-steam-workshop-wallpaper-engine-desktop)
  - [Menambah Lagu, MV, Cover & Subtitle Kustom](#menambah-lagu-mv-cover--subtitle-kustom)
  - [Pintasan Keyboard (Mode Browser Lokal)](#pintasan-keyboard-mode-browser-lokal)
- [Demo & Tangkapan Layar](#demo--tangkapan-layar)
- [Preset](#preset)
- [Pemulihan Status Saat Restart](#pemulihan-status-saat-restart)
- [Arsitektur & Alur Kerja](#arsitektur--alur-kerja)
- [Aset Media yang Dikecualikan](#aset-media-yang-dikecualikan)
- [Atribusi & Asal](#atribusi--asal)
- [Lisensi](#lisensi)

---

## Mulai Cepat & Instalasi

Karena file audio, MV, dan gambar berhak cipta tidak di-host di GitHub, pilih **Opsi A** (browser lokal / Wallpaper Engine **Open from URL** dengan keyboard fisik & tombol media penuh) atau **Opsi B** (wallpaper desktop Steam Workshop).

### Opsi A: Mode Lokal Sekali Klik (Keyboard Fisik & Tombol Media)

1. **Subscribe di Steam Workshop**: Subscribe [**超かぐや姫！ (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) melalui Wallpaper Engine agar Steam mengunduh aset media (`music/`, `mv/`, `cover/`, `background/`, `subtitle/`).
2. **Unduh & ekstrak ZIP 1-klik** (berisi `Run_SongPlayer.bat` + `scripts/` + UI web, ~1.5 MB):
   - [**Unduh `SongPlayer-LocalMode.zip` (Rilis Terbaru)**](https://github.com/GaneshArwan/songplayer_wallpaper/releases/latest/download/SongPlayer-LocalMode.zip) (atau `git clone` repo ini untuk pengembangan)
   - Ekstrak ke folder permanen terpisah (mis. `Documents\SongPlayer-LocalMode`, disarankan agar `Run_SongPlayer.bat` dan `scripts/` tetap aman saat Steam Workshop diperbarui) atau langsung ke folder Steam Workshop Anda (`C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3844845621`) untuk berjalan di tempat. Kedua cara ini tetap melakukan stream media langsung dari Steam (`0 GB` ruang disk tambahan). Jalankan **`[4]`** sebelum menghapus folder tersebut.
3. **Jalankan launcher sekali**:
   - Klik ganda **`Run_SongPlayer.bat`** (Windows)
   - Pilih bahasa antarmuka CLI di layar awal **Pilih Bahasa** (`EN / JA / KO / ZH / ID` — bisa diganti kapan saja lewat **`[L]`** di menu utama)
   - Pilih **`[1]` Install / Start Server & Configure Settings**:
     - Atur 7 setelan lokal (`UI Language`, `Container Opacity`, `Playback Speed`, `Text Color`, `Subtitle Color`, `Visualizer Color`, `Mouse Animation Sensitivity`) dan opsional **`[8]` Keyboard Hotkeys** — tekan `Enter` atau ketik `D` untuk **Default**.
     - Otomatis mendeteksi folder Steam Workshop Anda (`3844845621`) dan **melakukan stream media langsung dari Steam** (`0 GB` ruang disk tambahan, tanpa menyalin ulang file media).
     - Mendaftarkan startup Windows — **Scheduled Task pra-login Prioritas Tinggi** (`SongPlayerWallpaper_LocalServer`, dengan fallback shortcut `.lnk` standar bila Admin ditolak).
     - Menjalankan server HTTP latar belakang di **`http://127.0.0.1:29170/`**.
   - Opsi menu launcher lainnya:
     - **`[2]`** Ubah setelan lokal & **`[8]` Keyboard Hotkeys** (`local_config.json`, otomatis sinkron ke pemutar yang sedang berjalan).
     - **`[3]`** Reset semua setelan lokal & hotkey ke **Default**.
     - **`[4]`** Copot tugas/shortcut startup & hentikan server latar belakang (`--uninstall`; jalankan sebelum unsubscribe di Steam — server yang sedang berjalan membersihkan `.lnk` dalam ~10 detik bila foldernya dihapus, namun Scheduled Task Admin memerlukan `[4]` untuk dihapus bersih).
4. **Buka pemutar**:
   - **Wallpaper Engine (`Open from URL`)**: pilih **Open from URL** -> `http://127.0.0.1:29170/`
     - **Ketik & Hotkey Langsung di Desktop**: sembunyikan ikon desktop Windows (Klik kanan Desktop -> **View** -> hilangkan centang **Show desktop icons**, atau atur hotkey **Hide Desktop Icons** di Wallpaper Engine) agar input keyboard langsung masuk ke wallpaper.
     - Tetap ingin ikon desktop terlihat? Tambahkan `?osk=1` (`http://127.0.0.1:29170/?osk=1`) untuk menampilkan keyboard layar (`?osk=0` untuk memaksa sembunyi).
   - **Browser / Jendela aplikasi** (tanpa sembunyikan ikon): buka `http://127.0.0.1:29170/` atau jalankan `chrome --app=http://127.0.0.1:29170`.

### Opsi B: Steam Workshop (Wallpaper Engine Desktop — Mandiri)

- Subscribe [**超かぐや姫！ (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) di Steam Workshop melalui Wallpaper Engine dan terapkan ke desktop. Item Workshop ini murni Web Wallpaper (tanpa `.bat` atau skrip eksternal) dan berjalan penuh secara offline.
- Atur **Bahasa UI**, **Opasitas Kontainer**, **Kecepatan Pemutaran**, **Warna Teks**, **Warna Subtitle**, **Warna Visualizer**, **Sensitivitas Audio**, **Sensitivitas Animasi Mouse**, **Folder Latar Kustom**, dan **Folder MV Kustom** di panel kanan Wallpaper Engine.
- Karena Windows memblokir input keyboard fisik pada wallpaper desktop, fitur Pencarian, Playlist, Preset, dan Tambah Lagu Kustom dilengkapi **keyboard layar** (ikon keyboard).

### Menambah Lagu, MV, Cover & Subtitle Kustom

- **Pengunggah Dalam Aplikasi (Berfungsi di Desktop, Open from URL & Browser)**:
  - Klik tombol **`+`** di bar pencarian playlist untuk mengimpor audio (`.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus`) **atau MV-only `.webm` beraudio** (berfungsi sebagai Lagu + MV sekaligus; `.webm` bisu ditolak), **Cover Art** (opsional), **Video MV** (`.webm`, opsional), **Default BG** (opsional), dan hingga 6 **subtitle `.srt` / `.lrc` / `.ass`** berakhiran bahasa (`_ja`, `_romaji`, `_en`, `_ko`, `_zh`, `_id`). Seret & lepas berfungsi di mode Browser / Play in Window; lagu kustom dapat diedit lewat ikon pensil.
  - Batas unggahan: hingga **1.000 lagu kustom** dan **1.000 latar kustom** (`100 MB` audio, MV `2 GiB` di Mode 2 / tanpa batas di Mode 3, `25 MB` gambar, `2 MB` subtitle).
  - Klik **`+ Add BG`** di Pengaturan untuk menambah latar kustom.
- **Folder Latar & MV Kustom Wallpaper Engine**:
  - Atur **Folder Latar Kustom** di pengaturan kanan Wallpaper Engine untuk memuat latar otomatis dari folder, dan **Folder MV Kustom** untuk memuat video MV (`.webm`, `.ogv`, `.ogg`, `.mp4` yang memiliki trek audio; video bisu otomatis dilewati) langsung dari disk tanpa IndexedDB. Untuk lagu dengan audio terpisah, cover, dan subtitel `.ass`/`.lrc`/`.srt`, gunakan tombol **`+`** di dalam aplikasi.

### Aturan Unggahan Kustom & Subtitel SRT

- **Format & Batas yang Didukung**:
  - **Audio**: `.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus` (maks `100 MB`, tidak kosong, aliran audio valid).
  - **Video MV**: `.webm` (maks `2 GiB` di Mode 2 / tanpa batas di Mode 3, aliran video valid; **MV Kecil** otomatis menyesuaikan rasio `16:9`, `4:3`, `16:10`, `21:9`, `9:16` tanpa terpotong; MV-only wajib memiliki trek audio).
  - **Sampul & Latar Kustom**: `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp` (maks `25 MB`, gambar raster valid; SVG ditolak).
  - **Subtitel**: `.srt` (maks `2 MB`, maks 6 per lagu — 1 per bahasa).
- **Akhiran Bahasa SRT** (wajib saat Tambah Lagu / seret & lepas):
  - **Jepang**: `_ja`, `_jp`, `_jpn`, `_ja-JP`
  - **Romaji**: `_romaji`, `_ro`, `_rom`
  - **Inggris**: `_en`, `_eng`, `_en-US`, `_en-GB`
  - **Korea**: `_ko`, `_kr`, `_kor`, `_ko-KR`
  - **Mandarin**: `_zh`, `_cn`, `_chn`, `_chs`, `_cht`, `_zho`, `_zh-CN`, `_zh-TW`, `_zh-Hans`, `_zh-Hant`
  - **Indonesia**: `_id`, `_ind`, `_ina`, `_id-ID`
  - Pemisah yang didukung sebelum `.srt`: `_`, `-`, `.`, spasi, `[lang]`, atau `(lang)` (mis. `song_ja.srt`, `song [ro].srt`, `song (zh-CN).srt`).
- **Validasi Isi SRT**:
  - Wajib stempel waktu valid `HH:MM:SS,mmm --> HH:MM:SS,mmm` (atau `MM:SS,mmm`, koma/titik ms, `end > start`).
  - Dekode otomatis dari **UTF-8**, **UTF-16 (LE/BE)**, atau **Shift-JIS**.
  - Mendukung furigana `<ruby>漢字<rt>かんじ</rt></ruby>` serta tag warna penyanyi `[M]`/`[F]`/`[B]`/`[C]`/`[T]`.

### Pintasan Keyboard (Mode Browser Lokal)

| Tombol | Fungsi |
| :--- | :--- |
| `Space` | Putar / Jeda |
| `,` / `.` | Lagu Sebelumnya / Berikutnya |
| `ArrowLeft` / `ArrowRight` | Mundur `-5d` / Maju `+5d` (`Shift` + Panah untuk Sebelumnya / Berikutnya) |
| `ArrowUp` / `ArrowDown` | Volume `+5%` / `-5%` |
| `M` | Bisukan / Bunyikan |
| `S` | Mode Acak |
| `R` | Mode Ulangi |
| `C` | Tampilkan / Sembunyikan Subtitle |

---

## Demo & Tangkapan Layar

![Interactive Walkthrough](media/demo.gif)

Demo menampilkan subtitle bertumpuk dan berdampingan, panel Pengaturan, dropdown preset, preset **Power (Recommended)** (jendela MV kecil + visualizer), dan preset **MV Cinema** (film layar penuh).

[Tonton video MP4 lengkap](media/demo.mp4) | [Tonton Video Fitur Kustom & Backup MP4](media/demo-custom-features.mp4)

| Pemutar & Subtitle Bertumpuk (Jepang / Romaji) | Subtitle Berdampingan & Playlist |
| :---: | :---: |
| ![Player & Stacked Subtitles](media/player-stacked-subtitles.png) | ![Side-by-Side Romaji Subtitles](media/side-by-side-romaji.png) |

| Karaoke Wipe & Warna Penyanyi | Preset Power: Jendela MV Kecil & Visualizer |
| :---: | :---: |
| ![Karaoke Wipe and Singer Colors](media/karaoke-singer-colors.jpg) | ![Power preset with small MV window](media/power-small-mv.jpg) |

| Preset MV Cinema: Film Layar Penuh | Preset Efficient: Mode Gambar & Jam |
| :---: | :---: |
| ![MV Cinema preset](media/mv-cinema.jpg) | ![Efficient Preset and Clock](media/efficient-mode-and-clock.jpg) |

| Modal Tambah Lagu Kustom (Audio / MV-only / Default BG / Subtitle) | Multi-Playlist & Keyboard Layar Bawaan |
| :---: | :---: |
| ![Add Custom Song Modal](media/add-custom-song-modal.jpg) | ![Playlist and On-Screen Keyboard](media/playlist-and-osk.jpg) |

| Restore Bin (Pulihkan atau Hapus Permanen) | UI 5 Bahasa (Contoh Bahasa Jepang) |
| :---: | :---: |
| ![Restore Bin Modal](media/restore-bin.jpg) | ![Multi-Language Japanese UI](media/multi-language-ui.jpg) |

<details>
<summary>Panel Pengaturan, Grid Latar, Preset & Ekspor/Impor .spbackup</summary>

![Backup Export and Import in Settings](media/backup-export-import.jpg)

![Settings and Presets](media/settings-and-presets.jpg)

</details>

## Preset

Tersedia 3 preset bawaan di kolom **Presets** pada Pengaturan (**Efficient** juga mematikan Slideshow Latar). Preset buatan pengguna ikut menyimpan tata letak, latar, slideshow, jam, dan posisi MV Kecil.

| Preset | Performa | Latar | Yang Diatur |
| :--- | :--- | :--- | :--- |
| **Performa (Disarankan)** | `power` (tanpa batas) | MV (Jendela Kecil) | Karaoke Wipe, Warna Penyanyi, visualizer & animasi mouse latar aktif |
| **Efficient (Hemat Daya)** | `efficient` (batas `15 FPS`) | Gambar | Karaoke Wipe, Warna Penyanyi, visualizer, slideshow latar & animasi mouse latar mati |
| **MV Cinema** | `power` (tanpa batas) | MV (Layar Penuh) | Visualizer mati, subtitle tersembunyi, pemutar dilipat, Pengaturan ditutup, animasi mouse latar aktif |

Catatan:
- **Performa (Disarankan)** hanya default saat instalasi baru; setelahnya aplikasi selalu membuka preset terakhir yang dipilih.
- Bahasa subtitle & tata letak (Jepang + Romaji, bertumpuk) termasuk dalam preset; opsi Show Ruby tidak diubah.
- Animasi mouse latar selalu menjaga Ukuran Latar minimal `1.05X` agar tepi layar tidak terlihat.
- Di **MV (Layar Penuh)**, overlay gelap dan filter Kecerahan / Kontras / Saturasi / Blur tetap berlaku pada video.
- Mendukung simpan, timpa, dan hapus preset kustom.

## Pemulihan Status Saat Restart

Pemutar selalu dibuka kembali tepat di kondisi terakhir Anda: lagu aktif, posisi putar, status putar/jeda, jendela Pengaturan/Playlist yang terbuka, preset, toggle, dan semua playlist kustom.

## Arsitektur & Alur Kerja

Ringkasan teknis cara kerja hidrasi saat startup, unggahan Mode Lokal vs. Wallpaper Engine, penghapusan 2 tahap, dan pemutaran karaoke + visualizer tersinkronisasi.

### 1. Startup, Mode Peluncuran & Hidrasi Boot

```mermaid
flowchart TD
    L1["Run_SongPlayer.bat -> scripts/local_setup.js"] --> L2["Deteksi media Steam Workshop -> stream langsung (0 GB)"]
    L2 --> L3["Jalankan server HTTP lokal (scripts/local_server.js di 127.0.0.1:29170)"]
    L3 -->|"WE Open from URL / Browser"| B0["bootApp()"]
    WE["Wallpaper Engine Desktop (file:///)"] -->|"ipc early buffer: pendingWeProps / pendingWeDirEvents"| B0

    B0 --> B1["hydrateFromDurableStore()"]
    B1 --> P1["fetch data.json (27 lagu bawaan)"]
    B1 --> P2["initBackgrounds(): bg_manifest.json + sprite _thumbs.webp 13x13"]
    B1 --> P3["loadPresetsData(): presets.json"]
    B1 --> P4["hydrateCustomMediaFromDisk(): fetch custom_manifest.json"]
    B1 --> P5["hydrateCustomMediaFromIdb(): IndexedDB wp_player_durable_db"]

    P4 -->|"Header X-SongPlayer-Disk-Api: 1 di HTTP"| API["localDiskApiAvailable = true"]
    P4 -->|"Mode offline file:///"| DISK_RO["Muat custom_manifest.json langsung dari disk (0 IndexedDB)"]

    P1 & P2 & P3 & API & DISK_RO & P5 --> M1["Gabungkan builtin + diskCustom + weDir + idbCustom"]
    M1 --> M2["Putar ulang pendingWeDirEvents (Custom BG Folder)"]
    M2 --> M3["loadState() + normalizeLegacyBgUrl() (migrasi .png -> .webp)"]
    M3 --> M4["loadSong() -> Siap"]
```

### 2. Unggah, Edit & Peralihan Offline (`+` Lagu & `+ Add BG`)

```mermaid
flowchart LR
    U["Pengguna memilih / menjatuhkan file (+ Lagu / + Add BG / Edit Lagu)"] --> V1["Validasi sisi klien"]
    V1 --> V2["Audio/MV-only WebM: ukuran + cek stream audio/video"]
    V1 --> V3["Gambar: ekstensi + MIME + probe non-SVG (GIF/WebP asli dipertahankan)"]
    V1 --> V4["Subtitle: dekode UTF-8/UTF-16/Shift-JIS + cek timestamp + auto-Romaji"]
    V2 & V3 & V4 --> K["buildCustomKaraokeEntry(): kurva energi vokal 24-bin"]

    K --> D{"localDiskApiAvailable?"}
    D -->|"Ya (server Run_SongPlayer.bat)"| S1["POST /api/custom/file (cek CSRF + Origin + header non-SVG)"]
    S1 --> S2["Tulis atomik ke music/, mv/, cover/, subtitle/, background/ (prefix custom_)"]
    S2 --> S3["POST /api/custom/song atau /bg -> perbarui custom_manifest.json"]
    S3 -->|"Mode Edit"| S4["Gunakan ulang existingPath; hapus file custom_* lama yang diganti"]
    S3 -->|"Rollback jika gagal"| S5["POST /api/custom/cleanup bersihkan file parsial"]
    S3 -->|"Buka WE offline di folder yang sama"| OFF["file:/// membaca custom_manifest.json permanen (0 IndexedDB)"]

    D -->|"Tidak (Steam Workshop WE murni)"| IDB["Fallback: IndexedDB wp_player_durable_db (custom_songs / custom_bgs)"]
```

### 3. Penghapusan 2 Tahap & Restore Bin

```mermaid
flowchart TD
    A["Klik Hapus pada Lagu atau Latar"] --> ST1["Tahap 1: Soft Delete -> catat kunci ke deletedSongKeys / deletedBgUrls"]
    ST1 --> ST1B["File tetap ada di disk / IndexedDB; item masuk ke Restore Bin"]
    ST1B -->|"Restore"| RES["Kembali ke playlist / grid latar"]
    ST1B -->|"Hapus Permanen / Kosongkan Bin"| ST2{"Pemilik Aset"}

    ST2 -->|"Bawaan (data.json / bg_manifest.json)"| BND["Dilindungi read-only: disembunyikan via permanentlyDeleted*"]
    ST2 -->|"Disk Kustom + server .bat aktif"| DSK1["DELETE /api/custom/song atau /bg -> cek SAFE_CUSTOM_REL_RE -> hapus file custom_*"]
    ST2 -->|"Disk Kustom + WE file:/// offline"| DSK2["Tanpa API tulis disk: sembunyikan via permanentlyDeleted* sampai dihapus di .bat / Explorer"]
    ST2 -->|"IndexedDB Kustom"| IDBD["purgeIdbSongResources() / purgeIdbBgResources() -> hapus record DB + blob"]
```

### 4. Pemutaran, Karaoke Bilingual & Visualizer

```mermaid
flowchart LR
    T["loadSong()"] --> AUD["Jam Master Audio + Sinkronisasi MV (Layar Penuh / Jendela Kecil)"]
    AUD --> SUB{"Sumber Subtitle"}
    SUB -->|"96 file .ass bawaan"| ASS["Timing suku kata Kara.moe + warna multi-penyanyi [M]/[F]/[B]"]
    SUB -->|"Kustom .srt / .lrc / .ass"| SRT["Cue inline + kurva karaoke vokal/jeda 24-bin"]
    ASS & SRT --> REN["Render DOM dual-track tersanitasi (Tumpuk / Berdampingan + furigana ruby)"]

    AUD --> WA["Web Audio singleton MediaElementAudioSourceNode + AnalyserNode"]
    WA --> VIS["Visualizer Spektrum dengan batas FPS (15 / 30 / Tanpa batas)"]
    VIS -->|"pauseSong()"| DEC["Peluruhan gravitasi ke 0 -> bersihkan canvas & hentikan RAF"]
    VIS -->|"Player + CC + Settings + Playlist ditutup semua"| COL["Auto-collapse scaleY(0) halus"]
```

### 5. Referensi Manifes & Konfigurasi

| File | Fungsi | Dilacak Git | Digunakan Di |
| :--- | :--- | :--- | :--- |
| `data.json` | Metadata 27 lagu bawaan, path aset, dan peta bahasa subtitle | Ya | Boot (`fetch`) + Proteksi hapus |
| `karaoke.json` | Warna multi-penyanyi dan kurva timing karaoke lagu bawaan | Ya | Renderer karaoke wipe |
| `bg_manifest.json` | 167 path latar `.webp` + koordinat sprite `13x13` (`_thumbs.webp`) | Ya | Grid latar & slideshow |
| `background/_thumbs.webp` | Satu sprite sheet thumbnail `3120x1755` (`0.93 MB` untuk 167 latar) | Dikecualikan | Tiling CSS `#bg-grid` |
| `custom_manifest.json` | Indeks disk otomatis untuk lagu, MV, cover, subtitle & latar `custom_*` | Dikecualikan | API `.bat` + WE offline (`file:///`) |
| `presets.json` | Definisi preset bawaan `Power`, `Efficient`, dan `MV Cinema` | Ya | Pemilih preset Pengaturan |
| `local_config.json` | Override Mode Lokal & hotkey keyboard dari `Run_SongPlayer.bat` | Dikecualikan | Polling langsung `.bat` (`2.5s`) |

## Aset Media yang Dikecualikan

File audio, video, dan gambar berhak cipta dikecualikan melalui `.gitignore` dan tidak disertakan dalam repositori ini:
- `music/` (`.flac`, `.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`)
- `mv/` (`.webm`, `.mp4`, `.mkv`, `.avi`, `.mov`)
- `cover/`, `background/`, `preview.jpg` (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`)
- `subtitle/*.srt`

Gunakan `Run_SongPlayer.bat` (Windows) untuk melakukan stream aset langsung dari folder Steam Workshop Anda (`3844845621`, `0 GB` ruang disk tambahan), atau impor file berlisensi Anda sendiri di dalam aplikasi.

## Atribusi & Asal

Proyek ini adalah **fork multibahasa yang ditingkatkan** dari [**[16:9] 超かぐや姫 All-in-One**](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549) di Steam Workshop, karya asli **DACCHI_JP**.

Pembaruan utama pada fork ini:
- **Mesin Transliterasi Jepang-ke-Romaji**: Mesin kana-ke-Romaji sisi klien (`script.js`) dengan penyelarasan `<ruby>`/`<rt>` serta dukungan `.srt` Romaji.
- **Subtitle Dwibahasa & Rendering Karaoke**: Tata letak bertumpuk dan berdampingan, Karaoke Wipe yang tersinkronisasi dengan `<ruby>`/`<rt>`, serta warna multi-penyanyi (`karaoke.json`).
- **2 Mode Performa & Manajer Preset**: `efficient` (15 FPS), `power` (tanpa batas), serta preset pengguna dengan sanitasi prototype-pollution.
- **Multi-Playlist, Pencarian & Media Kustom**: Isolasi multi-playlist, pencarian lintas bahasa, serta pengunggah & editor audio / MV-only `.webm` / latar / SRT (disimpan langsung ke folder `music/`, `mv/`, `cover/`, `subtitle/`, `background/` + `custom_manifest.json` di Mode Lokal, atau IndexedDB di Wallpaper Engine murni).
- **Mode Lokal, Ikon Offline & Penguatan CEF**: Server lokal tanpa dependensi eksternal (`Run_SongPlayer.bat`), pintasan keyboard yang dapat diubah, **Font Awesome Free 7.3.1** self-hosted (`vendor/fontawesome/`, 100% offline), buffering IPC `window.wallpaperPropertyListener`, dan proteksi singleton `MediaElementAudioSourceNode`.
- **Atribusi Pewaktuan Karaoke ([Kara.moe](https://kara.moe))**: Pewaktuan suku kata pada `subtitle/*.ass` diadaptasi dari [Kara.moe](https://kara.moe) (kontributor Karaoke Mugen base: `Azurys`, `HayatoKurokami`, `natsumi`, `Nemesise`, `Rinchama`, `Sodachi`, `TACHYON`) untuk pemutaran dwibahasa.

## Lisensi

Kode dan skrip pada fork ini dirilis di bawah [MIT License](../LICENSE). [Font Awesome Free 7.3.1](../vendor/fontawesome/LICENSE.txt) yang dibundel berlisensi CC BY 4.0 (ikon), SIL OFL 1.1 (font), dan MIT (CSS). Pewaktuan karaoke `subtitle/*.ass` berasal dari [Kara.moe](https://kara.moe) dan berlisensi [CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Hak cipta wallpaper dasar dan aset asli tetap menjadi milik [**DACCHI_JP** (`[16:9] 超かぐや姫 All-in-One`)](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549), dan pengguna bertanggung jawab atas lisensi file media dan subtitle yang digunakan.
