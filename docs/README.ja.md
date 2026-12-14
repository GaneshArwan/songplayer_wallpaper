# 超かぐや姫！ (Cosmic Princess Kaguya!) — All-in-One 音楽・MV・カラオケ壁紙

[![VirusTotal](https://img.shields.io/badge/VirusTotal-0%2F65%20clean-brightgreen?logo=virustotal)](https://www.virustotal.com/gui/file/5b93392da7241ee382807bab10597b6456209d21118d4a599f990471888d6bd8)

**言語:** [English](../README.md) | **日本語** | [한국어](README.ko.md) | [简体中文](README.zh.md) | [Bahasa Indonesia](README.id.md)

**Wallpaper Engine** および **ローカルブラウザ** 向けの省リソースな音楽・MV・バイリンガルカラオケプレイヤー壁紙です。

同期 MV 再生（フルスクリーンシネマ／ドラッグ可能な小窓）、2段／左右分割バイリンガル字幕＆ローマ字ルビ（`<ruby>`）、パート別カラー＆ボーカル連動カラオケワイプ、2段階パフォーマンスプリセット（`15 FPS` / ビジュアライザー `Uncapped`・カラオケ `60 FPS` / `無制限`）、カスタム曲・MV単体 `.webm`・背景・字幕の取り込み、完全オフラインのセルフホスト Font Awesome 7.3.1 アイコン、実キーボード・メディアキー完全対応のワンクリックローカルモードを備えています。

## 目次

- [クイックスタート＆インストール](#クイックスタートインストール)
  - [方法 A: ワンクリックローカルモード（実キーボード・メディアキー対応）](#方法-a-ワンクリックローカルモード実キーボードメディアキー対応)
  - [方法 B: Steam ワークショップ（Wallpaper Engine デスクトップ）](#方法-b-steam-ワークショップwallpaper-engine-デスクトップ)
  - [カスタム曲・MV・カバー・字幕の追加](#カスタム曲mvカバー字幕の追加)
  - [キーボードショートカット（ローカルブラウザモード）](#キーボードショートカットローカルブラウザモード)
- [ライブデモ＆スクリーンショット](#ライブデモスクリーンショット)
- [プリセット](#プリセット)
- [再起動時の状態復元](#再起動時の状態復元)
- [アーキテクチャ＆ワークフロー](#アーキテクチャワークフロー)
- [除外されているメディアファイル](#除外されているメディアファイル)
- [クレジット＆由来](#クレジット由来)
- [ライセンス](#ライセンス)

---

## クイックスタート＆インストール

著作権保護された音声・MV・画像ファイルは GitHub 上に同梱されていないため、**方法 A**（実キーボード・メディアキー対応のローカルブラウザ／Wallpaper Engine「URL から開く」）または **方法 B**（Steam ワークショップのデスクトップ壁紙）を選択してください。

### 方法 A: ワンクリックローカルモード（実キーボード・メディアキー対応）

1. **Steam ワークショップでサブスクライブ**: Wallpaper Engine で [**超かぐや姫！ (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) をサブスクライブし、メディアファイル（`music/`, `mv/`, `cover/`, `background/`, `subtitle/`）をダウンロードします。
2. **ワンクリック ZIP をダウンロード＆展開**（`Run_SongPlayer.bat` + `scripts/` + Web UI 同梱、約 1.5 MB）：
   - [**`SongPlayer-LocalMode.zip` をダウンロード（最新リリース）**](https://github.com/GaneshArwan/songplayer_wallpaper/releases/latest/download/SongPlayer-LocalMode.zip)（開発者向けに `git clone` も可）
   - 別の恒久フォルダ（例：`Documents\SongPlayer-LocalMode`。Steam ワークショップ更新時も `Run_SongPlayer.bat` と `scripts/` が保持されるため推奨）へ展開するか、Steam ワークショップフォルダ（`C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3844845621`）内へ直接展開してそのまま実行できます。どちらの場合もメディアは Steam フォルダから直接ストリーミングされます（追加ディスク容量 `0 GB`）。フォルダ削除前は **`[4]`** を実行してください。
3. **初回セットアップを起動**:
   - **`Run_SongPlayer.bat`** をダブルクリック（Windows）
   - 最初の **言語選択** 画面で CLI 表示言語を選択（`EN / JA / KO / ZH / ID`、メインメニューの **`[L]`** でいつでも変更可能）
   - メニュー **`[1]` インストール／サーバー起動＆設定** を選択:
     - 7つのローカル設定（UI言語・コンテナ不透明度・再生速度・文字色・字幕色・ビジュアライザー色・マウス感度）と任意の **`[8]` キーボードショートカット** を設定（`Enter` または `D` で**デフォルト値**）。
     - サブスクライブ済みの Steam ワークショップフォルダ（`3844845621`）を自動検出し、**メディアを Steam から直接ストリーミング**します（追加ディスク容量 `0 GB`、重複コピーなし）。
     - Windows 自動起動を登録（**高優先度ログイン前タスクスケジューラ** `SongPlayerWallpaper_LocalServer`、管理者拒否時はスタートアップ `.lnk` へフォールバック）。
     - バックグラウンド HTTP サーバーを **`http://127.0.0.1:29170/`** で起動します。
   - その他のメニュー項目:
     - **`[2]`** ローカル設定および **`[8]` キーボードショートカット** の編集（`local_config.json` は再生中プレイヤーへ自動反映）。
     - **`[3]`** すべてのローカル設定とショートカットを **デフォルト値** へリセット。
     - **`[4]`** 自動起動タスク／ショートカットの解除＆バックグラウンドサーバー停止（`--uninstall`。サブスクライブ解除前に実行してください。稼働中サーバーはフォルダ削除後約10秒で `.lnk` を自動削除しますが、管理者登録されたタスクスケジューラの削除には `[4]` の実行が必要です）。
4. **プレイヤーを開く**:
   - **Wallpaper Engine（「URL から開く」）**: **URL から開く** -> `http://127.0.0.1:29170/`
     - **デスクトップ上で直接入力＆ホットキーを使う場合**: デスクトップアイコンを非表示にする（デスクトップ右クリック -> **表示** -> **デスクトップ アイコンの表示** のチェックを外す、または Wallpaper Engine の **デスクトップアイコン非表示ホットキー** を設定）。
     - アイコンを表示したままにする場合: `?osk=1` を付けて開き、オンスクリーンキーボードで操作してください（`?osk=0` で非表示固定）。
   - **ブラウザ / アプリウィンドウ**（アイコン非表示不要）: `http://127.0.0.1:29170/` または `chrome --app=http://127.0.0.1:29170`。

### 方法 B: Steam ワークショップ（Wallpaper Engine デスクトップ・単体動作）

- Steam ワークショップで [**超かぐや姫！ (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) をサブスクライブし、デスクトップへ適用します。ワークショップ版は純粋な Web 壁紙（`.bat` や外部スクリプトなし）で単体動作します。
- Wallpaper Engine 右側パネルから **UI言語**、**コンテナの不透明度**、**再生速度**、**テキストの色**、**字幕の色**、**ビジュアライザーの色**、**オーディオ感度**、**マウスアニメーション感度**、**カスタム背景フォルダ**、**カスタムMVフォルダ** を変更できます。
- Windows の仕様上デスクトップ壁紙では実キーボード入力が制限されるため、検索・プレイリスト・プリセット・カスタム曲追加モーダルに **アプリ内オンスクリーンキーボード**（キーボードアイコン）を搭載しています。

### カスタム曲・MV・カバー・字幕の追加

- **アプリ内アップローダー（デスクトップ / URL から開く / ブラウザ対応）**:
  - プレイリスト検索バーの **`+`** ボタンから、音声（`.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus`）**または音声トラック付き MV 単体 `.webm`**（曲＋MV として再生。無音 `.webm` は拒否）、**カバー画像**（任意）、**MV 動画**（`.webm`、任意）、**デフォルト背景**（任意）、最大6言語の言語接尾辞付き **`.srt` / `.lrc` / `.ass` 字幕**（`_ja`, `_romaji`, `_en`, `_ko`, `_zh`, `_id`）を取り込めます（ドラッグ＆ドロップはブラウザ／ウィンドウ再生対応。追加済みカスタム曲は鉛筆アイコンから編集可能）。
  - 保存上限: **カスタム曲 最大1,000曲 / カスタム背景 最大1,000枚**（音声 `100 MB`、MV モード2 `2 GiB` / モード3 無制限、画像 `25 MB`、字幕 `2 MB`）。
  - 設定内の **`+ Add BG`** からカスタム背景を追加できます。
- **Wallpaper Engine カスタム背景・MV フォルダ**:
  - Wallpaper Engine 右側設定で **カスタム背景フォルダ** を指定すると背景画像を、**カスタムMVフォルダ** を指定すると音声トラック付きMV動画（`.webm`, `.ogv`, `.ogg`, `.mp4`、無音動画はスキップ）を IndexedDB を使わずディスクから直接自動読み込みします（音声・カバー・`.ass`/`.lrc`/`.srt` 字幕を個別に指定したい場合はアプリ内の **`+`** ボタンを使用してください）。

### カスタムアップロード＆SRT字幕ルール

- **対応形式・上限**:
  - **音声**: `.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus`（最大 `100 MB`、0バイト不可、デコード可能な音声）。
  - **MV 動画**: `.webm`（モード2 最大 `2 GiB` / モード3 無制限、デコード可能な映像。**小窓 MV** は `16:9` / `4:3` / `16:10` / `21:9` / `9:16` を自動フィット。MV 単体再生には音声トラック必須）。
  - **カバー画像・背景**: `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp`（最大 `25 MB`、ラスター画像のみ、SVG不可）。
  - **字幕**: `.srt`（最大 `2 MB`、1曲あたり各言語1件・最大6件）。
- **SRT 言語接尾辞**（曲追加モーダル／ドラッグ＆ドロップで必須）:
  - **日本語**: `_ja`, `_jp`, `_jpn`, `_ja-JP`
  - **ローマ字**: `_romaji`, `_ro`, `_rom`
  - **英語**: `_en`, `_eng`, `_en-US`, `_en-GB`
  - **韓国語**: `_ko`, `_kr`, `_kor`, `_ko-KR`
  - **中国語**: `_zh`, `_cn`, `_chn`, `_chs`, `_cht`, `_zho`, `_zh-CN`, `_zh-TW`, `_zh-Hans`, `_zh-Hant`
  - **インドネシア語**: `_id`, `_ind`, `_ina`, `_id-ID`
  - `.srt` 直前の区切り文字は `_`, `-`, `.`, スペース, `[lang]`, `(lang)` に対応（例: `song_ja.srt`, `song [ro].srt`, `song (zh-CN).srt`）。
- **SRT 内容バリデーション**:
  - 有効な `HH:MM:SS,mmm --> HH:MM:SS,mmm`（または `MM:SS,mmm`、`,` / `.` 区切り、`end > start`）が必須。
  - **UTF-8** / **UTF-16 (LE/BE)** / **Shift-JIS** を自動デコード。
  - `<ruby>漢字<rt>かんじ</rt></ruby>` ルビおよび `[M]`/`[F]`/`[B]`/`[C]`/`[T]` パートタグに対応。

### キーボードショートカット（ローカルブラウザモード）

| キー | 操作 |
| :--- | :--- |
| `Space` | 再生 / 一時停止 |
| `,` / `.` | 前の曲 / 次の曲 |
| `ArrowLeft` / `ArrowRight` | `-5秒` / `+5秒` シーク（`Shift` 併用で前の曲 / 次の曲） |
| `ArrowUp` / `ArrowDown` | 音量 `+5%` / `-5%` |
| `M` | ミュート切替 |
| `S` | シャッフル切替 |
| `R` | リピートモード切替 |
| `C` | 字幕表示切替 |

---

## ライブデモ＆スクリーンショット

![Interactive Walkthrough](media/demo.gif)

上下2段表示・左右分割表示の字幕、設定パネル、プリセットメニュー、**Power (Recommended)**（小窓MV＋ビジュアライザー）、**MV Cinema**（フルスクリーンMV）の動作デモです。

[MP4 フルデモを見る](media/demo.mp4) | [カスタム機能＆バックアップ MP4 を見る](media/demo-custom-features.mp4)

| プレイヤー＆上下2段（日本語 / ローマ字）字幕 | 左右分割字幕＆プレイリスト |
| :---: | :---: |
| ![Player & Stacked Subtitles](media/player-stacked-subtitles.png) | ![Side-by-Side Romaji Subtitles](media/side-by-side-romaji.png) |

| カラオケワイプ＆パート別カラー | Power プリセット: 小窓 MV＆ビジュアライザー |
| :---: | :---: |
| ![Karaoke Wipe and Singer Colors](media/karaoke-singer-colors.jpg) | ![Power preset with small MV window](media/power-small-mv.jpg) |

| MV Cinema プリセット: フルスクリーンムービー | Efficient プリセット: 静止画モード＆時計 |
| :---: | :---: |
| ![MV Cinema preset](media/mv-cinema.jpg) | ![Efficient Preset and Clock](media/efficient-mode-and-clock.jpg) |

| カスタム曲追加モーダル（音声・MV単体・背景・字幕） | プレイリスト＆内蔵オンスクリーンキーボード |
| :---: | :---: |
| ![Add Custom Song Modal](media/add-custom-song-modal.jpg) | ![Playlist and On-Screen Keyboard](media/playlist-and-osk.jpg) |

| ゴミ箱（復元・完全削除） | 5言語 UI 対応（日本語表示例） |
| :---: | :---: |
| ![Restore Bin Modal](media/restore-bin.jpg) | ![Multi-Language Japanese UI](media/multi-language-ui.jpg) |

<details>
<summary>設定パネル・背景グリッド・プリセット＆.spbackup バックアップ</summary>

![Backup Export and Import in Settings](media/backup-export-import.jpg)

![Settings and Presets](media/settings-and-presets.jpg)

</details>

## プリセット

設定の **Presets** 列から 3 つの内蔵プリセットを選択できます（**Efficient** は背景スライドショーも OFF にします）。ユーザー保存プリセットはレイアウト・背景・スライドショー・時計・小窓 MV の配置も保存・復元します。

| プリセット | パフォーマンス | 背景 | 設定内容 |
| :--- | :--- | :--- | :--- |
| **高画質（推奨）** | `power` (上限なし) | MV (小窓) | カラオケワイプ＆パート別カラー ON、ビジュアライザー ON、背景マウスアニメ ON |
| **Efficient (超省電力)** | `efficient` (`15 FPS` 上限) | 画像 | カラオケワイプ・パート別カラー・ビジュアライザー・背景スライドショー・背景マウスアニメ OFF |
| **MV Cinema** | `power` (上限なし) | MV (全画面) | ビジュアライザー OFF、字幕非表示、プレイヤー収納、設定閉じ、背景マウスアニメ ON（動画と透過時計のみ表示） |

メモ:
- **高画質（推奨）** は初回起動時のみデフォルトです。以降は最後に選択したプリセットで起動します。
- 字幕言語とレイアウト（日本語＋ローマ字・上下2段）もプリセットに含まれます。ルビ表示（Show Ruby）は変更されません。
- 背景マウスアニメ有効時は、端が見えないよう背景サイズが最低 `1.05X` に保たれます。
- **MV (全画面)** でも暗いオーバーレイおよび明度・コントラスト・彩度・ぼかしフィルターが動画に適用されます。
- カスタムプリセットの保存・上書き・削除に対応しています。

## 再起動時の状態復元

プリセットだけでなく、前回の状態がそのまま復元されます:
- 再生中の曲、再生位置、再生／一時停止状態
- 設定パネルやプレイリストの開閉状態
- 選択中のプリセット、各種トグル、カスタムプレイリスト

## アーキテクチャ＆ワークフロー

起動時の読み込み、ローカルモードと Wallpaper Engine でのアップロード処理、2段階削除、およびバイリンガル・カラオケ／ビジュアライザーの内部フローです。

### 1. 起動モードとブートハイドレーション

```mermaid
flowchart TD
    L1["Run_SongPlayer.bat -> scripts/local_setup.js"] --> L2["Steam ワークショップメディア自動検出 -> 直接ストリーミング (0 GB)"]
    L2 --> L3["ローカル HTTP サーバー起動 (scripts/local_server.js 127.0.0.1:29170)"]
    L3 -->|"WE Open from URL / ブラウザ"| B0["bootApp()"]
    WE["Wallpaper Engine デスクトップ (file:///)"] -->|"IPC 先行バッファ: pendingWeProps / pendingWeDirEvents"| B0

    B0 --> B1["hydrateFromDurableStore()"]
    B1 --> P1["fetch data.json (内蔵27曲)"]
    B1 --> P2["initBackgrounds(): bg_manifest.json + _thumbs.webp 13x13 スプライト"]
    B1 --> P3["loadPresetsData(): presets.json"]
    B1 --> P4["hydrateCustomMediaFromDisk(): fetch custom_manifest.json"]
    B1 --> P5["hydrateCustomMediaFromIdb(): IndexedDB wp_player_durable_db"]

    P4 -->|"HTTP ヘッダ X-SongPlayer-Disk-Api: 1"| API["localDiskApiAvailable = true"]
    P4 -->|"オフライン file:/// モード"| DISK_RO["ディスクの custom_manifest.json を読み込み (IndexedDB 0)"]

    P1 & P2 & P3 & API & DISK_RO & P5 --> M1["builtin + diskCustom + weDir + idbCustom を統合"]
    M1 --> M2["pendingWeDirEvents を再生 (Custom BG Folder)"]
    M2 --> M3["loadState() + normalizeLegacyBgUrl() (.png -> .webp 移行)"]
    M3 --> M4["loadSong() -> 再生待機"]
```

### 2. カスタム追加・編集・オフライン切替（`+` 曲＆`+ Add BG`）

```mermaid
flowchart LR
    U["ファイル選択／ドロップ (+ 曲追加 / + Add BG / 曲編集)"] --> V1["クライアント側検証"]
    V1 --> V2["音声・MV単体WebM: 容量＋音声トラック検証"]
    V1 --> V3["画像: 拡張子＋MIME＋非SVG検証 (GIF/WebPアニメーション保持)"]
    V1 --> V4["字幕: UTF-8/UTF-16/Shift-JIS自動判定＋時刻検証＋自動ローマ字生成"]
    V2 & V3 & V4 --> K["buildCustomKaraokeEntry(): 24分割ボーカルエネルギー曲線"]

    K --> D{"localDiskApiAvailable?"}
    D -->|"はい (Run_SongPlayer.bat 起動中)"| S1["POST /api/custom/file (CSRF + Origin + 非SVGヘッダ検証)"]
    S1 --> S2["music/, mv/, cover/, subtitle/, background/ へ custom_ 接頭辞で保存"]
    S2 --> S3["POST /api/custom/song or /bg -> custom_manifest.json をアトミック更新"]
    S3 -->|"編集モード"| S4["未変更ファイルは existingPath を再利用し旧 custom_* を削除"]
    S3 -->|"失敗時ロールバック"| S5["POST /api/custom/cleanup で中途半端なファイルを削除"]
    S3 -->|"同じフォルダでオフラインWEへ切替"| OFF["file:/// が custom_manifest.json を永続読み込み (IndexedDB 0)"]

    D -->|"いいえ (純粋な Steam Workshop WE)"| IDB["フォールバック: IndexedDB wp_player_durable_db"]
```

### 3. 2段階削除＆ゴミ箱（Restore Bin）

```mermaid
flowchart TD
    A["曲または背景の削除をクリック"] --> ST1["第1段階: ソフト削除 -> deletedSongKeys / deletedBgUrls へ記録"]
    ST1 --> ST1B["実ファイル・DBは保持し復元リストへ移動"]
    ST1B -->|"復元 (Restore)"| RES["プレイリスト／背景グリッドへ即時復帰"]
    ST1B -->|"完全削除 / ゴミ箱を空にする"| ST2{"アセット種別"}

    ST2 -->|"内蔵アセット (data.json / bg_manifest.json)"| BND["読み取り専用保護: permanentlyDeleted* で非表示化"]
    ST2 -->|"ディスクカスタム + .bat サーバー稼働中"| DSK1["DELETE /api/custom/song or /bg -> SAFE_CUSTOM_REL_RE 検証後 custom_* 削除"]
    ST2 -->|"ディスクカスタム + オフライン WE"| DSK2["書込APIなし: permanentlyDeleted* で非表示（.bat または Explorer で削除可）"]
    ST2 -->|"IndexedDB カスタム"| IDBD["purgeIdbSongResources() / purgeIdbBgResources() で DB と Blob を削除"]
```

### 4. 再生・バイリンガルカラオケ＆ビジュアライザー

```mermaid
flowchart LR
    T["loadSong()"] --> AUD["音声マスタークロック＋ドリフト補正付き MV 同期"]
    AUD --> SUB{"字幕ソース"}
    SUB -->|"内蔵 96 個の .ass ファイル"| ASS["Kara.moe 音節タイミング＋複数歌唱者カラー [M]/[F]/[B]"]
    SUB -->|"カスタム .srt / .lrc / .ass"| SRT["インラインキュー＋24分割ボーカル／ポーズ曲線"]
    ASS & SRT --> REN["サニタイズ済み2言語DOM描画 (上下 / 左右＋ルビ振り仮名)"]

    AUD --> WA["Web Audio シングルトン MediaElementAudioSourceNode + AnalyserNode"]
    WA --> VIS["FPS制限付きスペクトラム (15 / 30 / 無制限)"]
    VIS -->|"pauseSong()"| DEC["フレームレート非依存の減衰で 0 へ -> Canvas消去＆RAF停止"]
    VIS -->|"全パネル閉じ時"| COL["scaleY(0) で滑らかに自動折りたたみ"]
```

### 5. マニフェスト＆設定ファイル一覧

| ファイル | 役割 | Git管理 | 使用箇所 |
| :--- | :--- | :--- | :--- |
| `data.json` | 内蔵16曲のメタデータ・パス・字幕マップ | あり | 起動時読み込み＋削除保護 |
| `karaoke.json` | 内蔵曲の歌唱者カラー＆カラオケタイミング曲線 | あり | カラオケワイプ描画 |
| `bg_manifest.json` | 内蔵167枚の `.webp` 背景パス＋`13x13` スプライト座標 | あり | 背景グリッド＆スライドショー |
| `background/_thumbs.webp` | 全167枚分のサムネイル統合スプライト (`3120x1755`, `0.93 MB`) | 除外 | `#bg-grid` CSS タイル表示 |
| `custom_manifest.json` | `.bat` で追加した `custom_*` 曲・MV・カバー・字幕・背景の自動管理インデックス | 除外 | `.bat` API ＋ オフライン WE |
| `presets.json` | 内蔵プリセット (`Power`, `Efficient`, `MV Cinema`) 定義 | あり | 設定プリセット読込 |
| `local_config.json` | `Run_SongPlayer.bat` が生成するローカル設定・ホットキー定義 | 除外 | `.bat` ライブ同期 (`2.5秒`間隔) |

## 除外されているメディアファイル

著作権および容量の都合上、以下のファイルは `.gitignore` により除外されており本リポジトリには含まれません:
- `music/` (`.flac`, `.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`)
- `mv/` (`.webm`, `.mp4`, `.mkv`, `.avi`, `.mov`)
- `cover/`, `background/`, `preview.jpg` (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`)
- `subtitle/*.srt`

`Run_SongPlayer.bat`（Windows）を使うとサブスクライブ済みの Steam ワークショップフォルダ（`3844845621`）から直接ストリーミング（追加ディスク容量 `0 GB`）できます。アプリ内アップローダーからご自身のファイルを取り込むことも可能です。

## クレジット＆由来

本プロジェクトは Steam ワークショップの [**[16:9] 超かぐや姫 All-in-One**](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549)（原作者: **DACCHI_JP**）をベースに、多言語対応・高機能化・最適化を行ったフォークです。

主な追加機能:
- **日本語→ローマ字変換エンジン**: クライアントサイド仮名→ローマ字変換（`script.js`）と `<ruby>`/`<rt>` ルビ整列、`.srt` ローマ字字幕対応。
- **バイリンガル字幕＆カラオケ描画**: 上下2段／左右分割レイアウト、ボーカル連動カラオケワイプ（`<rt>` 連動）、パート別カラー（`karaoke.json`）。
- **2段階パフォーマンスモード＆プリセット管理**: `efficient` (15 FPS)、`power` (無制限)、カスタムプリセット保存＆プロトタイプ汚染対策。
- **マルチプレイリスト・検索・カスタムメディア**: 複数プレイリスト分離、多言語横断検索、音声 / MV単体 `.webm` / 背景 / SRT アップローダー＆編集（ローカルモードでは `music/`, `mv/`, `cover/`, `subtitle/`, `background/` と `custom_manifest.json` へ直接保存、純粋な Wallpaper Engine では IndexedDB に保存）。
- **ローカルモード・オフラインアイコン＆CEF 強化**: 依存関係ゼロのローカルサーバー（`Run_SongPlayer.bat`）、リバインド可能なショートカットキー、セルフホスト **Font Awesome Free 7.3.1**（`vendor/fontawesome/`、完全オフライン）、`window.wallpaperPropertyListener` IPC バッファリング、`MediaElementAudioSourceNode` 多重接続保護。
- **カラオケタイミング出典 ([Kara.moe](https://kara.moe))**: 同梱の `subtitle/*.ass` 音節タイミングは [Kara.moe](https://kara.moe)（Karaoke Mugen ベース制作者: `Azurys`, `HayatoKurokami`, `natsumi`, `Nemesise`, `Rinchama`, `Sodachi`, `TACHYON`）をもとにバイリンガル再生向けに調整したものです。

## ライセンス

このフォークで作成されたコードおよびスクリプトは [MIT License](../LICENSE) の下で公開されています。同梱の [Font Awesome Free 7.3.1](../vendor/fontawesome/LICENSE.txt) は CC BY 4.0（アイコン）、SIL OFL 1.1（フォント）、MIT（CSS）の下でライセンスされています。同梱の `subtitle/*.ass` カラオケタイミングは [Kara.moe](https://kara.moe) に由来し、[CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) の下でライセンスされています。元の壁紙およびアセットの権利は [**DACCHI_JP** (`[16:9] 超かぐや姫 All-in-One`)](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549) に帰属し、メディアおよび字幕ファイルの権利管理は利用者ご自身の責任となります。
