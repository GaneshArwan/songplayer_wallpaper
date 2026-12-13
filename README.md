# 超かぐや姫！ (Cosmic Princess Kaguya!) — All-in-One Music, MV & Karaoke Wallpaper

[![VirusTotal](https://img.shields.io/badge/VirusTotal-0%2F65%20clean-brightgreen?logo=virustotal)](https://www.virustotal.com/gui/file/b7325a969ba0069e7ae795dc7430ab06db67c3673c13defdd7aec3e13991a273)

**Languages:** **English** | [日本語](docs/README.ja.md) | [한국어](docs/README.ko.md) | [简体中文](docs/README.zh.md) | [Bahasa Indonesia](docs/README.id.md)

A resource-efficient web-based music, music video, and bilingual karaoke player built for **Wallpaper Engine** and **local desktop browsers**.

Features synchronized MV playback (Full-Screen Cinema or draggable Small Window), dual-track bilingual subtitles & Romaji furigana (`<ruby>`), vocal-synced Karaoke Wipe with multi-singer colors, 2 performance presets (`Efficient 15 FPS` / `Power Uncapped + MV Cinema`), custom song/MV-only `.webm`/BG/subtitle imports, self-hosted offline Font Awesome 7.3.1 icons, and one-click local browser mode with full physical keyboard & hardware media key support.

## Table of Contents

- [Quick Start & Installation](#quick-start--installation)
  - [Option A: One-Click Local Mode (Real Keyboard & Media Keys)](#option-a-one-click-local-mode-real-keyboard--media-keys)
  - [Option B: Steam Workshop (Wallpaper Engine Desktop)](#option-b-steam-workshop-wallpaper-engine-desktop)
  - [Adding Your Own Custom Songs, MVs, Covers & Subtitles](#adding-your-own-custom-songs-mvs-covers--subtitles)
  - [Keyboard Hotkeys (Local Browser Mode)](#keyboard-hotkeys-local-browser-mode)
- [Live Demo & Screenshots](#live-demo--screenshots)
- [Presets](#presets)
- [State Restore on Restart](#state-restore-on-restart)
- [Architecture & Workflows](#architecture--workflows)
- [Excluded Media Assets](#excluded-media-assets)
- [Attribution & Origin](#attribution--origin)
- [License](#license)

---

## Quick Start & Installation

Because copyrighted audio, MV, and image files are not hosted on GitHub — and **Wallpaper Engine 2.9+** blocks native browser file pickers inside Steam Workshop web wallpapers — SongPlayer supports **3 modes** depending on how much setup you want:

| Mode | Setup Needed | WE Sidebar Sliders & Folders | In-App `+ Add Song` / `.spbackup` | Physical Keyboard & Hotkeys | Custom Storage |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **1. Standard Workshop** | Subscribe only (zero setup) | Yes | Hidden (use WE Custom BG / MV Folders) | Mouse OSK | Browser IndexedDB / WE Disk Folders |
| **2. Workshop + Local Bridge** | Subscribe + `Run_SongPlayer.bat` (`[1]`) | Yes | Yes (native Windows file dialog) | Mouse OSK | Browser IndexedDB |
| **3. Full Local Mode** | Subscribe + `Run_SongPlayer.bat` (`[1]`) + **Open from URL** (`http://127.0.0.1:29170/`) or Browser | Via `Run_SongPlayer.bat` (`[2]`) | Yes (native picker / drag-and-drop) | Yes (hide desktop icons in WE) | Local Disk (`custom_data/` + media folders) |

### Option A: One-Click Local Mode & Workshop Bridge (Modes 2 & 3)

1. **Subscribe on Steam Workshop**: Subscribe to [**超かぐや姫！ (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) in Wallpaper Engine so Steam downloads the media assets (`music/`, `mv/`, `cover/`, `background/`, `subtitle/`).
2. **Download & extract** the 1-click Local Mode companion zip (contains `Run_SongPlayer.bat` + `scripts/` + web UI, ~1.5 MB):
   - [**Download `SongPlayer-LocalMode.zip` (Latest Release)**](https://github.com/GaneshArwan/songplayer_wallpaper/releases/latest/download/SongPlayer-LocalMode.zip) (or `git clone` this repo for development)
   - Extract to a separate permanent folder (e.g. `Documents\SongPlayer-LocalMode`, recommended so `Run_SongPlayer.bat` and `scripts/` are preserved across Steam Workshop updates), or directly into your Steam Workshop folder (`C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3844845621`) to run in-place. Both locations stream media directly from Steam (`0 GB` extra disk space). Run **`[4]`** before deleting the folder.
3. **Run the launcher once**:
   - Double-click **`Run_SongPlayer.bat`** (Windows)
   - Pick your CLI language on the opening **Select Language** screen (`EN / JA / KO / ZH / ID` — also switchable anytime via **`[L]`** in the main menu)
   - Choose **`[1]` Install / Start Server & Configure Settings**:
     - Configure the local settings (`UI Language`, `Container Opacity`, `Playback Speed`, `Text Color`, `Subtitle Color`, `Visualizer Color`, `Mouse Animation Sensitivity`) and optional **`[8]` Keyboard Hotkeys** — press `Enter` or type `D` for **Defaults**.
     - Automatically detects your subscribed Steam Workshop folder (`3844845621`) and **streams media directly from Steam** (`0 GB` extra disk space, no duplicate media copy).
     - Registers Windows startup — **High-Priority pre-login Scheduled Task** (`SongPlayerWallpaper_LocalServer`, with standard Startup `.lnk` fallback if Admin is declined).
     - Starts the background HTTP server at **`http://127.0.0.1:29170/`**.
   - Other launcher menu options:
     - **`[2]`** Edit local settings & **`[8]` Keyboard Hotkeys** (`local_config.json`, live-synced to the running player).
     - **`[3]`** Reset all local settings & hotkeys to **Defaults**.
     - **`[4]`** Uninstall startup task/shortcut & stop the background server (`--uninstall`; run before unsubscribing on Steam — the running server also auto-cleans the `.lnk` shortcut within ~10s if its folder disappears, though Admin-registered Scheduled Tasks require `[4]` to delete cleanly).
4. **Choose how to use it**:
   - **Mode 2 — Workshop + Local Bridge (No "Open from URL" needed)**: Stay on your subscribed Steam Workshop wallpaper! When you open **Settings** or **Playlist**, the wallpaper automatically detects the running local server, displays a subtle **Local Bridge Connected** badge, and unlocks **`+ Add Song`**, **`+ Add BG`**, and **`.spbackup` Import** while keeping all Wallpaper Engine sidebar sliders and Custom Folders.
   - **Mode 3 — Wallpaper Engine (`Open from URL`)**: choose **Open from URL** -> `http://127.0.0.1:29170/`
     - **Direct Keyboard & Hotkeys on Desktop**: hide Windows desktop icons (Right-click Desktop -> **View** -> uncheck **Show desktop icons**, or bind Wallpaper Engine's **Hide Desktop Icons** hotkey) so Windows sends typing & hotkeys directly to the wallpaper.
     - Keep desktop icons visible? Append `?osk=1` (`http://127.0.0.1:29170/?osk=1`) to use the mouse On-Screen Keyboard (`?osk=0` forces it hidden).
   - **Mode 3 — Browser / App window** (no hiding desktop icons needed): open `http://127.0.0.1:29170/` or run `chrome --app=http://127.0.0.1:29170`.

### Option B: Steam Workshop (Wallpaper Engine Desktop — Standalone / Mode 1)

- Subscribe to [**超かぐや姫！ (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) in Wallpaper Engine on Steam Workshop and apply it to your desktop. The Workshop item is a 100% pure Web Wallpaper (no `.bat` or external scripts included) and works completely offline out of the box.
- Customize **UI Language**, **Container Opacity**, **Playback Speed**, **Text Color**, **Subtitle Color**, **Visualizer Color**, **Audio Sensitivity**, **Mouse Animation Sensitivity**, **Custom BG Folder**, and **Custom MV Folder** in Wallpaper Engine's right-side settings panel.
- Because Windows blocks physical keyboard input on desktop wallpapers, Search, Playlist, Presets, and Add Custom Song include a built-in **mouse On-Screen Keyboard** (`fa-keyboard` icon).
- On Wallpaper Engine 2.9+, in-app file pickers (`+ Add Song`, `+ Add BG`, `.spbackup` Import) are automatically hidden in standalone Workshop mode unless the optional **Local Bridge** (Mode 2) is running. You can still load custom images and `.webm`/`.ogg`/`.mp4` music videos via **Custom BG Folder** and **Custom MV Folder** in Wallpaper Engine's sidebar.

### Adding Your Own Custom Songs, MVs, Covers & Subtitles

- **In-App Uploader (Works in Desktop, Open from URL & Browser)**:
  - Click the **`+`** button in the Playlist search bar to import audio (`.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus`) **or an MV-only `.webm` with an audio track** (acts as both Song + MV; silent video-only `.webm` files are rejected), optional **Cover Art**, optional **MV Video** (`.webm`), optional **Default BG** (dropdown or direct upload), and up to 6 language-suffixed **`.srt` / `.lrc` / `.ass` subtitles** (`_ja`, `_romaji`, `_en`, `_ko`, `_zh`, `_id`). Drag & drop also works in Browser / Play in Window mode; existing custom songs can be edited via the pencil icon.
  - Per-file & storage limits: up to **1,000 custom songs** and **1,000 custom BGs** (`100 MB` audio, `2 GiB` MV in Mode 2 / unlimited in Mode 3, `25 MB` image, `2 MB` subtitle).
  - Click **`+ Add BG`** in Settings to import custom backgrounds.
- **Wallpaper Engine Custom BG & MV Folders**:
  - Set **Custom BG Folder** in Wallpaper Engine's right-side settings to auto-load background images from a folder, and **Custom MV Folder** to auto-load music videos (`.webm`, `.ogv`, `.ogg`, `.mp4` with an audio track; silent videos are skipped) directly from disk with zero IndexedDB usage. To add separate audio files, covers, and `.ass`/`.lrc`/`.srt` subtitles, use the in-app **`+`** button.

### Custom Uploads & SRT Subtitle Rules

- **Supported Formats & Limits**:
  - **Audio**: `.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus` (max `100 MB`, non-empty, decodable audio stream).
  - **MV Video**: `.webm` (max `2 GiB` in Mode 2 / unlimited in Mode 3, non-empty, decodable video stream; **Small MV** auto-fits `16:9`, `4:3`, `16:10`, `21:9`, and `9:16` without cropping; MV-only `.webm` requires an audio track).
  - **Cover Art & Custom BG**: `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp` (max `25 MB`, non-empty raster image; SVG rejected).
  - **Subtitles**: `.srt`, `.lrc`, `.ass` (max `2 MB`, up to 6 per song — 1 per language).
- **SRT Language Suffixes** (required for Add Song / drag-drop):
  - **Japanese**: `_ja`, `_jp`, `_jpn`, `_ja-JP`
  - **Romaji**: `_romaji`, `_ro`, `_rom`
  - **English**: `_en`, `_eng`, `_en-US`, `_en-GB`
  - **Korean**: `_ko`, `_kr`, `_kor`, `_ko-KR`
  - **Chinese**: `_zh`, `_cn`, `_chn`, `_chs`, `_cht`, `_zho`, `_zh-CN`, `_zh-TW`, `_zh-Hans`, `_zh-Hant`
  - **Indonesian**: `_id`, `_ind`, `_ina`, `_id-ID`
  - Accepted separators before `.srt`: `_`, `-`, `.`, space, `[lang]`, or `(lang)` (e.g. `song_ja.srt`, `song [ro].srt`, `song (zh-CN).srt`).
- **SRT Content Validation**:
  - Valid `HH:MM:SS,mmm --> HH:MM:SS,mmm` (or `MM:SS,mmm`, comma or dot ms, `end > start`).
  - Auto-decoded from **UTF-8**, **UTF-16 (LE/BE)**, or **Shift-JIS**.
  - Optional `<ruby>漢字<rt>かんじ</rt></ruby>` furigana and `[M]`/`[F]`/`[B]`/`[C]`/`[T]` singer color tags.

### Keyboard Hotkeys (Local Browser Mode)

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `,` / `.` | Previous / Next Track |
| `ArrowLeft` / `ArrowRight` | Seek `-5s` / `+5s` (`Shift` + Arrow for Prev / Next) |
| `ArrowUp` / `ArrowDown` | Volume `+5%` / `-5%` |
| `M` | Mute / Unmute |
| `S` | Toggle Shuffle |
| `R` | Cycle Repeat Mode |
| `C` | Toggle Subtitles |

---

## Live Demo & Screenshots

![Interactive Walkthrough](docs/media/demo.gif)

The walkthrough shows stacked and side-by-side subtitles, the Settings panel, the preset dropdown, loading **Power (Recommended)** (small MV window plus visualizer), and loading **MV Cinema** (clean full-screen movie).

[Watch main walkthrough MP4](docs/media/demo.mp4) | [Watch Custom Features & Backup Reel MP4](docs/media/demo-custom-features.mp4)

| Player & Stacked Japanese / Romaji Subtitles | Split Side-by-Side Subtitles & Playlist |
| :---: | :---: |
| ![Player & Stacked Subtitles](docs/media/player-stacked-subtitles.png) | ![Side-by-Side Romaji Subtitles](docs/media/side-by-side-romaji.png) |

| Karaoke Wipe & Singer Colors | Power Preset: Small MV Window & Visualizer |
| :---: | :---: |
| ![Karaoke Wipe and Singer Colors](docs/media/karaoke-singer-colors.jpg) | ![Power preset with small MV window](docs/media/power-small-mv.jpg) |

| MV Cinema Preset: Clean Full-Screen Movie | Efficient Preset: Image Mode & Clock |
| :---: | :---: |
| ![MV Cinema preset](docs/media/mv-cinema.jpg) | ![Efficient Preset and Clock](docs/media/efficient-mode-and-clock.jpg) |

| Add Custom Song Modal (Audio / MV-only / Default BG / Subs) | Multi-Playlist & Built-in On-Screen Keyboard |
| :---: | :---: |
| ![Add Custom Song Modal](docs/media/add-custom-song-modal.jpg) | ![Playlist and On-Screen Keyboard](docs/media/playlist-and-osk.jpg) |

| Restore Bin (Recover or Delete Permanently) | 5-Language UI (Japanese UI Example) |
| :---: | :---: |
| ![Restore Bin Modal](docs/media/restore-bin.jpg) | ![Multi-Language Japanese UI](docs/media/multi-language-ui.jpg) |

<details>
<summary>Settings, Background Grid, Presets & .spbackup Export/Import</summary>

![Backup Export and Import in Settings](docs/media/backup-export-import.jpg)

![Settings and Presets](docs/media/settings-and-presets.jpg)

</details>

## Presets

Three built-in presets are available from the **Presets** column in Settings. Built-in presets set the options below (note: **Efficient** also turns **BG Slideshow** off); your own saved user presets snapshot your layout, background, slideshow, clock, and Small MV placement too.

| Preset | Performance | Background | What it sets |
| :--- | :--- | :--- | :--- |
| **Power (Recommended)** | `power` (uncapped) | MV (Small Window) | Karaoke Wipe and Singer Colors on, visualizer on, BG Mouse Animation on |
| **Efficient (Ultra Low Power)** | `efficient` (`15 FPS` cap) | Image | Karaoke Wipe, Singer Colors, visualizer, BG Slideshow, and BG Mouse Animation off |
| **MV Cinema** | `power` (uncapped) | MV (Full Screen) | Visualizer off, subtitles hidden, player folded, Settings closed, BG Mouse Animation on. Leaves only the movie and the transparent solo clock |

Notes:
- **Power (Recommended)** is the default only on a fresh install. After that, the app always reopens on the preset you last selected.
- Subtitle language and layout (Japanese + Romaji, stacked) are part of every preset. Show Ruby is not touched by any preset.
- BG Mouse Animation always keeps BG Size at 1.05X or higher so the parallax never exposes the edge of the background.
- In **MV (Full Screen)** the movie replaces the background image; the dark overlay and your Brightness / Contrast / Saturation / Blur filters still apply to the video.
- You can save your own presets (with the on-screen keypad), update, or delete them.

## State Restore on Restart

The wallpaper reopens exactly where you left it, not just on a preset:
- The current song, position in the song, and whether it was playing
- Open Settings and playlist windows
- The selected preset name, every toggle you changed (BG Mouse Animation, Slideshow, Karaoke Wipe, and so on), and your custom playlists

Performance mode always follows the in-app state; there is no separate Wallpaper Engine override. Everything is stored in browser/CEF storage, so removing and re-adding the wallpaper may reset it.

## Architecture & Workflows

Deep technical overview of how startup hydration, Local Mode vs. Wallpaper Engine uploads, 2-stage deletion, and synchronized karaoke/visualizer playback work together.

### 1. Startup, Launch Modes & Boot Hydration

```mermaid
flowchart TD
    L1["Run_SongPlayer.bat -> scripts/local_setup.js"] --> L2["Auto-detect Steam Workshop media -> stream directly (0 GB)"]
    L2 --> L3["Start loopback HTTP server (scripts/local_server.js on 127.0.0.1:29170)"]
    L3 -->|"WE Open from URL / Browser"| B0["bootApp()"]
    WE["Wallpaper Engine Desktop (file:///)"] -->|"ipc early buffer: pendingWeProps / pendingWeDirEvents"| B0

    B0 --> B1["hydrateFromDurableStore()"]
    B1 --> P1["fetch data.json (27 bundled songs)"]
    B1 --> P2["initBackgrounds(): bg_manifest.json + _thumbs.webp 13x13 sprite sheet"]
    B1 --> P3["loadPresetsData(): presets.json"]
    B1 --> P4["hydrateCustomMediaFromDisk(): fetch custom_manifest.json"]
    B1 --> P5["hydrateCustomMediaFromIdb(): IndexedDB wp_player_durable_db"]

    P4 -->|"Header X-SongPlayer-Disk-Api: 1 on HTTP"| API["localDiskApiAvailable = true"]
    P4 -->|"Offline file:/// mode"| DISK_RO["Load disk custom_manifest.json (0 IndexedDB)"]

    P1 & P2 & P3 & API & DISK_RO & P5 --> M1["Merge builtin + diskCustom + weDir + idbCustom"]
    M1 --> M2["Replay pendingWeDirEvents (Custom BG Folder)"]
    M2 --> M3["loadState() + normalizeLegacyBgUrl() (.png -> .webp migration)"]
    M3 --> M4["loadSong() -> Ready"]
```

### 2. Custom Upload, Edit & Offline Switchover (`+` Song & `+ Add BG`)

```mermaid
flowchart LR
    U["User picks / drops files (+ Song / + Add BG / Edit Song)"] --> V1["Client validation"]
    V1 --> V2["Audio/MV-only WebM: size + audio/video probe (reject silent MV-only WebM)"]
    V1 --> V3["Image: ext + MIME + non-SVG decode probe (GIF/WebP kept raw)"]
    V1 --> V4["Subtitle: UTF-8/UTF-16/Shift-JIS decode + timestamp check + auto-Romaji"]
    V2 & V3 & V4 --> K["buildCustomKaraokeEntry(): 24-bin vocal RMS curve"]

    K --> D{"localDiskApiAvailable?"}
    D -->|"Yes (Run_SongPlayer.bat server)"| S1["POST /api/custom/file (CSRF + Origin + non-SVG header check)"]
    S1 --> S2["Atomic write: music/, mv/, cover/, subtitle/, background/ as custom_SLUG_RAND.EXT"]
    S2 --> S3["POST /api/custom/song or /bg -> mutex atomic update to custom_manifest.json"]
    S3 -->|"Edit mode"| S4["Reuse unchanged existingPath; unlink superseded custom_* files"]
    S3 -->|"Rollback on error"| S5["POST /api/custom/cleanup removes partial custom_* files"]
    S3 -->|"Switch back to offline WE on same folder"| OFF["Offline file:/// reads custom_manifest.json permanently (0 IndexedDB)"]

    D -->|"No (Pure Steam Workshop WE)"| IDB["Fallback: IndexedDB wp_player_durable_db (custom_songs / custom_bgs)"]
```

### 3. 2-Stage Delete & Restore Bin

```mermaid
flowchart TD
    A["Click Delete on Song or Background"] --> ST1["Stage 1: Soft Delete -> add key to deletedSongKeys / deletedBgUrls"]
    ST1 --> ST1B["Files stay on disk / in IndexedDB; item moves to Restore Bin"]
    ST1B -->|"Restore"| RES["Return immediately to playlist / BG grid"]
    ST1B -->|"Permanent Delete / Empty Bin"| ST2{"Asset Owner"}

    ST2 -->|"Bundled (data.json / bg_manifest.json)"| BND["Protected read-only: hide via permanentlyDeleted* (never deleted from disk)"]
    ST2 -->|"Disk Custom + .bat server active"| DSK1["DELETE /api/custom/song or /bg -> verify SAFE_CUSTOM_REL_RE + unreferenced -> unlink custom_* files"]
    ST2 -->|"Disk Custom + Offline file:/// WE"| DSK2["No disk write API: hide via permanentlyDeleted* until deleted in .bat or Explorer"]
    ST2 -->|"IndexedDB Custom"| IDBD["purgeIdbSongResources() / purgeIdbBgResources() -> delete DB record + blobs + revoke URLs"]
```

### 4. Playback, Bilingual Karaoke & Visualizer Pipeline

```mermaid
flowchart LR
    T["loadSong()"] --> AUD["Audio Master Clock + Drift-Corrected MV Sync (Full-Screen / Small Window)"]
    AUD --> SUB{"Subtitle Source"}
    SUB -->|"Bundled 96 .ass files"| ASS["Kara.moe syllable timings + multi-singer [M]/[F]/[B] colors"]
    SUB -->|"Custom .srt / .lrc / .ass"| SRT["Inline cues + 24-bin vocal/pause karaoke curves"]
    ASS & SRT --> REN["Sanitized dual-track DOM (Stacked / Side-by-Side + ruby furigana)"]

    AUD --> WA["Web Audio singleton MediaElementAudioSourceNode + AnalyserNode"]
    WA --> VIS["FPS-capped Spectrum Visualizer (15 / Uncapped FPS)"]
    VIS -->|"pauseSong()"| DEC["Frame-rate-independent gravity decay -> 0 -> clear canvas & stop RAF"]
    VIS -->|"Player + CC + Settings + Playlist all closed"| COL["Smooth scaleY(0) auto-collapse"]
```

### 5. Manifest & Config Reference

| File | Purpose | Git Tracked | Used In |
| :--- | :--- | :--- | :--- |
| `data.json` | 27 bundled songs metadata, paths, and subtitle language maps | Yes | Boot (`fetch`) + Delete guard |
| `karaoke.json` | Multi-singer colors and bundled song karaoke timing curves | Yes | Karaoke wipe renderer |
| `bg_manifest.json` | 167 `.webp` background paths + `13x13` sprite tile coords (`_thumbs.webp`) | Yes | BG grid & slideshow |
| `background/_thumbs.webp` | Single `3120x1755` thumbnail sprite sheet (`0.93 MB` for all 167 BGs) | Excluded | `#bg-grid` CSS tiling |
| `custom_manifest.json` | Auto-managed disk index (`custom_*` songs, MVs, covers, subtitles, BGs) | Excluded | `.bat` API + Offline WE (`file:///`) |
| `presets.json` | Built-in `Power`, `Efficient`, and `MV Cinema` preset definitions | Yes | Settings preset loader |
| `local_config.json` | Local Mode overrides & custom keyboard hotkeys written by `Run_SongPlayer.bat` | Excluded | `.bat` live polling (`2.5s`) |

## Excluded Media Assets

Copyrighted and large media files are intentionally excluded via `.gitignore` and are **not** bundled in this repository:
- `music/` (`.flac`, `.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`)
- `mv/` (`.webm`, `.mp4`, `.mkv`, `.avi`, `.mov`)
- `cover/`, `background/`, `preview.jpg` (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`)
- `subtitle/*.srt`

Use `Run_SongPlayer.bat` (Windows) to automatically stream these assets directly from your subscribed Steam Workshop folder (`3844845621`, `0 GB` extra disk space), or import your own licensed files directly inside the app.

## Attribution & Origin

This project is an **enhanced multi-language fork** of [**[16:9] 超かぐや姫 All-in-One**](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549) on Steam Workshop, originally created by **DACCHI_JP**.

Key enhancements added in this fork:
- **Japanese-to-Romaji Transliteration Engine**: Client-side kana-to-romaji engine (`script.js`) with `<ruby>`/`<rt>` alignment and pre-generated Romaji `.srt` support.
- **Bilingual Subtitles & Karaoke Rendering**: Stacked and side-by-side dual-track layouts, live vocal-envelope karaoke wipe (including `<rt>` ruby wipe), and multi-singer colors (`karaoke.json`).
- **2 Performance Modes & Preset Manager**: `efficient` (15 FPS), `power` (uncapped), plus user-saved presets with prototype-pollution sanitization.
- **Multiple Playlists, Search & Custom Media**: Multi-playlist isolation, cross-language search, draggable scrollbars, Wallpaper Engine custom folder auto-loader, and in-app audio / MV-only `.webm` / BG / SRT uploader & editor (saves directly to `music/`, `mv/`, `cover/`, `subtitle/`, `background/` + `custom_manifest.json` in Local Mode, or IndexedDB in pure Wallpaper Engine).
- **Local Mode, Offline Icons & CEF Runtime Hardening**: Zero-dependency Node local server (`Run_SongPlayer.bat`) with rebindable keyboard hotkeys, self-hosted **Font Awesome Free 7.3.1** (`vendor/fontawesome/`, 100% offline), hoisted `window.wallpaperPropertyListener` with early IPC buffering, and `MediaElementAudioSourceNode` singleton protection.
- **Karaoke Timing Attribution ([Kara.moe](https://kara.moe))**: Bundled `subtitle/*.ass` syllable timings are adapted from [Kara.moe](https://kara.moe) (Karaoke Mugen base contributors) for bilingual playback.

<details>
<summary>Kara.moe Timing Authors (16 bundled songs)</summary>

| Song | Authors | Kara.moe |
| :--- | :--- | :--- |
| Remember | Nemesise | [927400b9](https://kara.moe/kara/927400b9-c28f-445b-bfa9-751de4240098) |
| 星降る海 | HayatoKurokami, TACHYON | [3c64ad17](https://kara.moe/kara/3c64ad17-94af-4676-a644-b4004e176cab) |
| 私は、わたしの事が好き。 | Sodachi, Nemesise | [bfc21e38](https://kara.moe/kara/bfc21e38-fa6b-40b0-91c9-1948139eb398), [ea3aca5a](https://kara.moe/kara/ea3aca5a-3933-4a47-af5b-1688f02bb751) |
| ハッピーシンセサイザ (COVER) | natsumi | [11ae23fb](https://kara.moe/kara/11ae23fb-9f60-45ce-8c73-248c7b3439c6) |
| ワールドイズマイン CPK! Remix | Sodachi | [1a109fa1](https://kara.moe/kara/1a109fa1-d261-4641-b676-00d42b130af2) |
| Ex-Otogibanashi / Ex-Otogibanashi (月見ヤチヨ ver.) | Nemesise, Azurys | [a09f67ed](https://kara.moe/kara/a09f67ed-0644-436d-a4cc-47c9f642bdfb) |
| 瞬間、シンフォニー | Sodachi | [d6feb785](https://kara.moe/kara/d6feb785-456c-4edb-9a54-6b1737210b59) |
| Reply | HayatoKurokami, Azurys | [bc892f88](https://kara.moe/kara/bc892f88-fa49-46fc-afbe-d0f96ece4ee7) |
| ray 超かぐや姫！Version | HayatoKurokami | [554d7847](https://kara.moe/kara/554d7847-ac84-41ab-9c21-b02ce0fcb798) |
| メルト CPK! Remix | Sodachi | [6696ecfc](https://kara.moe/kara/6696ecfc-dd0a-4e11-a881-7c46dda46212) |
| ロンリーユニバース | Nemesise | [fb0934cb](https://kara.moe/kara/fb0934cb-de40-4dc1-a30c-57472238c5b0) |
| 竹取オーバーナイトセンセーション | Sodachi | [0971bcf8](https://kara.moe/kara/0971bcf8-da86-45fa-8cc8-b7c400ade66f) |
| トリノコシティ | Nemesise | [45a16edf](https://kara.moe/kara/45a16edf-8494-4a7b-a4b2-38db6412e729) |
| 夢をみる島 | Sodachi | [926463a4](https://kara.moe/kara/926463a4-fe63-44a8-9e2f-f4440608e10c) |
| Tell Your World | Nemesise, Rinchama | [29063d3b](https://kara.moe/kara/29063d3b-3b82-4b95-b12c-b4b18fd75246) |

</details>

## License

Code, scripts, and enhancements created for this fork are released under the [MIT License](LICENSE). Bundled [Font Awesome Free 7.3.1](vendor/fontawesome/LICENSE.txt) is licensed under CC BY 4.0 (icons), SIL OFL 1.1 (fonts), and MIT (CSS). Bundled `subtitle/*.ass` karaoke timings are derived from [Kara.moe](https://kara.moe) and licensed under [CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Original assets and base wallpaper belong to [**DACCHI_JP** (`[16:9] 超かぐや姫 All-in-One`)](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549), and users are responsible for supplying their own properly licensed media and subtitle files.
