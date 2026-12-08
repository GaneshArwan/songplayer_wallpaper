# Subtitle (`.srt`, `.lrc`, `.ass`) Guide

This guide covers everything needed to prepare custom `.srt`, `.lrc`, and `.ass` subtitle files for **SongPlayer** (both in-app custom song uploads and Wallpaper Engine Custom Folders).

---

## 1. Filename & Language Detection

Every `.srt` file needs a language code suffix before `.srt` so SongPlayer knows which subtitle button (`JA`, `RO`, `EN`, `KO`, `ZH`, `ID`) to assign.

| Language | Accepted Suffixes |
|---|---|
| Japanese (`ja`) | `_ja`, `_jp`, `-ja`, `.ja` |
| Romaji (`romaji`) | `_romaji`, `_ro`, `_rm`, `-romaji`, `.romaji` |
| English (`en`) | `_en`, `_eng`, `-en`, `.en`, `_en_US`, `_en-GB` |
| Korean (`ko`) | `_ko`, `_kr`, `_kor`, `-ko`, `.ko`, `_ko_KR` |
| Chinese (`zh`) | `_zh`, `_cn`, `_chs`, `_cht`, `-zh`, `.zh`, `_zh_CN`, `_zh-TW` |
| Indonesian (`id`) | `_id`, `_ind`, `-id`, `.id`, `_id_ID` |

- Bracketed suffixes like `song_[ro].srt` or `song_[en].srt` are also recognized.
- Up to **6 subtitle languages** (1 per language slot) can be attached per song.
- **Wallpaper Engine Custom Folder / Multi-Song Drop:** Match the base filename stem to the audio or MV filename, e.g.:
  - `MySong.mp3` (or `MySong.webm`)
  - `MySong_ja.srt`
  - `MySong_romaji.srt`
  - `MySong_en.srt`

### Auto-Romaji Generation
- If you attach a `_ja.srt` containing hiragana or katakana and do **not** attach a `_romaji.srt`, SongPlayer automatically generates a `RO` (Romaji) track from the kana.
- For kanji-heavy lyrics, provide a dedicated `_romaji.srt` for accurate readings.

---

## 2. Supported Formats & Exact Word Timing

- **`.srt` (SubRip):** Cue number, `HH:MM:SS,mmm --> HH:MM:SS,mmm` (or `MM:SS,mmm` / `.` milliseconds), and text lines.
- **`.lrc` (Standard & Enhanced):**
  - Standard `[mm:ss.xx]Lyrics` (supports `[offset:ms]` and multi-timestamp lines like `[00:12.00][01:05.50]Chorus`).
  - **Enhanced LRC** (`[00:12.00]<00:12.20>Slow <00:14.80>burst <00:15.00>fast`): inline `<mm:ss.xx>` timestamps drive **exact mid-line karaoke slowdown & speedup**.
- **`.ass` (Advanced SubStation Alpha):**
  - `[Events]` `Dialogue:` lines with `\N` line breaks and `{\k<cs>}` / `{\kf<cs>}` / `{\ko<cs>}` syllable durations drive **exact syllable-by-syllable karaoke speed**.
  - Singer tags work either inline (`[S1]`) or via the `Name` (Actor) / `Style` column.
- **File size limit:** Max **2 MB** per subtitle file.
- **Encodings supported:**
  - `UTF-8` (with or without BOM — recommended)
  - `UTF-16 LE` / `UTF-16 BE` (with BOM)
  - `Shift_JIS` (auto-fallback for non-UTF-8 Japanese `.srt` files)
  - `EUC-KR` (auto-fallback for Korean `_ko.srt`)
  - `GBK` / `GB18030` (auto-fallback for Chinese `_zh.srt`)

---

## 3. Singer Color Tags (Duets, Trios, Groups)

When **Singer Colors** is enabled in Settings, prefix the first line of any cue with a singer tag to color that line (and its karaoke wipe).

### Role & Group Tags
| Tag(s) | Meaning | Color |
|---|---|---|
| `[M]`, `[MALE]`, `[BOY]` | Male / Lead 1 | `#6fb8ff` (Blue) |
| `[F]`, `[FEMALE]`, `[GIRL]` | Female / Lead 2 | `#ff8ac2` (Pink) |
| `[A]`, `[ALL]` | All singers (dynamic) | Dynamic gradient built from the singer colors used in that song (falls back to Pink → Purple → Blue if fewer than 2 singers are tagged) |
| `[B]`, `[BOTH]`, `[DUET]` | Both singers (duet) | Pink → Purple → Blue gradient |
| `[C]`, `[CHORUS]` | Chorus / Harmony | `#ffd166` (Yellow) |
| `[T]`, `[TRIO]` | Trio | Yellow → Mint → Blue gradient |

Untagged or single-singer lines use the configurable **Subtitle Color** (set in Wallpaper Engine's right-side **Subtitle Color** property or `Run_SongPlayer.bat`).

### Multi-Singer Group Tags (`[S1]`–`[S8]` or `[1]`–`[8]`)
For band, idol, or multi-vocalist songs with up to 8 singers:

| Tag(s) | Color |
|---|---|
| `[S1]` or `[1]` | `#ff6b6b` (Coral Red) |
| `[S2]` or `[2]` | `#4dabf7` (Sky Blue) |
| `[S3]` or `[3]` | `#51cf66` (Emerald Green) |
| `[S4]` or `[4]` | `#ffd43b` (Golden Yellow) |
| `[S5]` or `[5]` | `#b197fc` (Lavender Purple) |
| `[S6]` or `[6]` | `#ffa94d` (Tangerine Orange) |
| `[S7]` or `[7]` | `#22d3ee` (Cyan) |
| `[S8]` or `[8]` | `#f783ac` (Rose Pink) |

### Examples
Inline or on its own line before the lyrics — both work:
```srt
1
00:00:05,000 --> 00:00:09,200
[S1] First singer's line

2
00:00:09,300 --> 00:00:13,500
[S2]
Second singer's line

3
00:00:14,000 --> 00:00:18,800
[A] Everyone singing together
```

---

## 4. Formatting & Furigana (`<ruby>`)

- **Allowed inline tags:** `<b>`, `<i>`, `<u>`, `<br>`, `<ruby>`, `<rt>`, `<rp>`.
- Any `<font ...>` or unsafe HTML tags are automatically stripped for safety.
- **Furigana example:**
  ```srt
  1
  00:00:12,000 --> 00:00:15,500
  [M] <ruby>世界<rt>せかい</rt></ruby>でいちばん
  ```
- Overlapping cues and duplicate cue numbers are automatically normalized during parsing.
