# 超辉夜姬！ (超かぐや姫！ / Cosmic Princess Kaguya!) — All-in-One 音乐、MV 与卡拉OK壁纸

[![VirusTotal](https://img.shields.io/badge/VirusTotal-0%2F65%20clean-brightgreen?logo=virustotal)](https://www.virustotal.com/gui/file/aad884a173b2c85e27936b2a113c04ae2b7cc3f7eb2a4ac82dc14a8eac23704d)

**语言:** [English](../README.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | **简体中文** | [Bahasa Indonesia](README.id.md)

面向 **Wallpaper Engine** 与 **本地桌面浏览器** 的高能效音乐、MV 与双语卡拉OK壁纸播放器。

支持同步 MV 播放（全屏影院 / 可拖拽小窗）、上下与左右双语字幕及罗马音注音（`<ruby>`）、人声同步卡拉OK逐字擦除与歌手分区配色、2 档性能预设（`15 FPS` / 频谱 `Uncapped`・卡拉OK `60 FPS` / `无上限`）、自定义歌曲/纯 MV `.webm`/背景/字幕导入、离线自托管 Font Awesome 7.3.1 图标，以及完整支持实体键盘与硬件多媒体按键的一键本地模式。

## 目录

- [快速开始与安装](#快速开始与安装)
  - [方式 A：一键本地模式（支持实体键盘与多媒体按键）](#方式-a一键本地模式支持实体键盘与多媒体按键)
  - [方式 B：Steam 创意工坊（Wallpaper Engine 桌面模式）](#方式-bsteam-创意工坊wallpaper-engine-桌面模式)
  - [添加自定义歌曲、MV、封面与字幕](#添加自定义歌曲mv封面与字幕)
  - [键盘快捷键（本地浏览器模式）](#键盘快捷键本地浏览器模式)
- [动态演示与截图](#动态演示与截图)
- [预设模式](#预设模式)
- [重启状态恢复](#重启状态恢复)
- [架构与工作流程](#架构与工作流程)
- [已排除的媒体文件](#已排除的媒体文件)
- [致谢与来源](#致谢与来源)
- [开源协议](#开源协议)

---

## 快速开始与安装

由于版权与体积限制，音频、MV 与图片资源未托管在 GitHub 中。请按需选择 **方式 A**（本地浏览器 / Wallpaper Engine「从 URL 打开」，完整支持实体键盘与多媒体按键）或 **方式 B**（Steam 创意工坊桌面壁纸）。

### 方式 A：一键本地模式（支持实体键盘与多媒体按键）

1. **订阅 Steam 创意工坊**：在 Wallpaper Engine 中订阅 [**超辉夜姬！ (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) 以下载媒体文件（`music/`, `mv/`, `cover/`, `background/`, `subtitle/`）。
2. **一键下载并解压本地模式压缩包**（含 `Run_SongPlayer.bat` + `scripts/` + 网页界面，约 1.5 MB）：
   - [**下载 `SongPlayer-LocalMode.zip`（最新版）**](https://github.com/GaneshArwan/songplayer_wallpaper/releases/latest/download/SongPlayer-LocalMode.zip)（开发者也可 `git clone` 本仓库）
   - 解压到独立的固定目录（例如 `Documents\SongPlayer-LocalMode`，推荐，这样在 Steam 创意工坊更新时仍会保留 `Run_SongPlayer.bat` 与 `scripts/`），或直接解压到 Steam 创意工坊目录（`C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3844845621`）中就地运行。两种方式均直接从 Steam 串流媒体（额外磁盘占用 `0 GB`）。删除目录前请先运行 **`[4]`**。
3. **运行一次启动器**：
   - 双击 **`Run_SongPlayer.bat`**（Windows）
   - 在首个 **选择语言** 界面选择 CLI 显示语言（`EN / JA / KO / ZH / ID`，也可随时在主菜单按 **`[L]`** 切换）
   - 选择 **`[1]` 安装 / 启动服务器并配置设置**：
     - 配置 7 项本地设置（界面语言、容器不透明度、播放速度、文字颜色、字幕颜色、频谱颜色、鼠标灵敏度）及可选的 **`[8]` 键盘快捷键**（按 `Enter` 或输入 `D` 使用**默认值**）。
     - 自动检测已订阅的 Steam 创意工坊目录（`3844845621`），**直接从 Steam 串流媒体**（额外磁盘占用 `0 GB`，不重复复制媒体文件）。
     - 注册 Windows 开机自启（**高优先级登录前计划任务** `SongPlayerWallpaper_LocalServer`，若拒绝管理员权限则回退至启动文件夹 `.lnk`）。
     - 在 **`http://127.0.0.1:29170/`** 启动轻量级后台 HTTP 服务器。
   - 其他菜单选项：
     - **`[2]`** 修改本地设置与 **`[8]` 键盘快捷键**（`local_config.json`，实时同步到已打开的播放器）。
     - **`[3]`** 将全部本地设置与快捷键重置为**默认值**。
     - **`[4]`** 卸载开机自启任务/快捷方式并停止后台服务器（`--uninstall`；取消订阅前请先运行 — 运行中的服务器在文件夹被删除约 10 秒后会自动清理 `.lnk`，但管理员注册的计划任务需通过 `[4]` 清除）。
4. **打开播放器**：
   - **Wallpaper Engine（「从 URL 打开」）**：选择 **从 URL 打开** -> `http://127.0.0.1:29170/`
     - **在桌面直接打字与使用快捷键**：请隐藏 Windows 桌面图标（右键桌面 -> **查看** -> 取消勾选 **显示桌面图标**，或在 Wallpaper Engine 设置 **隐藏桌面图标快捷键**），即可把键盘焦点直接交给壁纸。
     - 若需保留桌面图标：访问 `http://127.0.0.1:29170/?osk=1` 以显示软键盘（`?osk=0` 强制隐藏）。
   - **浏览器 / 应用窗口**（无需隐藏桌面图标）：访问 `http://127.0.0.1:29170/` 或运行 `chrome --app=http://127.0.0.1:29170`。

### 方式 B：Steam 创意工坊（Wallpaper Engine 桌面模式 · 独立运行）

- 在 Steam 创意工坊订阅 [**超辉夜姬！ (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) 后直接应用到桌面即可。创意工坊版为纯网页壁纸（不含 `.bat` 或外部脚本），可独立离线运行。
- 可在 Wallpaper Engine 右侧属性面板调节 **界面语言**、**容器不透明度**、**播放速度**、**文字颜色**、**字幕颜色**、**频谱颜色**、**音频灵敏度**、**鼠标动画灵敏度**、**自定义背景文件夹** 与 **自定义 MV 文件夹**。
- 由于 Windows 系统限制桌面壁纸接收实体键盘按键，搜索框、播放列表、预设与添加自定义歌曲窗口均内置了 **鼠标软键盘**（键盘图标）。

### 添加自定义歌曲、MV、封面与字幕

- **应用内上传（支持桌面模式 / 从 URL 打开 / 浏览器）**：
  - 点击播放列表搜索栏的 **`+`** 按钮即可导入音频（`.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus`）**或带音轨的纯 MV `.webm`**（同时作为歌曲与 MV；无声 `.webm` 将被拒绝）、可选**封面图**、可选 **MV 视频**（`.webm`）、可选**单曲默认背景**以及最多 6 种带语言后缀的 **`.srt` / `.lrc` / `.ass` 字幕**（`_ja`, `_romaji`, `_en`, `_ko`, `_zh`, `_id`）。拖放导入支持浏览器／窗口模式；已添加的歌曲可通过铅笔图标编辑。
  - 上传与存储上限：**自定义歌曲最多 1,000 首 / 自定义背景最多 1,000 张**（音频 `100 MB`、MV 模式 2 `2 GiB` / 模式 3 无上限、图片 `25 MB`、字幕 `2 MB`）。
  - 点击设置中的 **`+ Add BG`** 即可添加自定义背景。
- **Wallpaper Engine 自定义背景与 MV 文件夹**：
  - 在右侧属性面板设置 **自定义背景文件夹** 可自动读取背景图片，设置 **自定义 MV 文件夹** 可直接从磁盘加载含音轨的 MV 视频（`.webm`、`.ogv`、`.ogg`、`.mp4`；无声视频将自动跳过），无需占用 IndexedDB（如需导入独立音频、封面与 `.ass`/`.lrc`/`.srt` 字幕，请使用应用内的 **`+`** 按钮）。

### 自定义上传与 SRT 字幕规范

- **支持格式与限制**：
  - **音频**：`.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus`（最大 `100 MB`，不可为空文件，需可解码音轨）。
  - **MV 视频**：`.webm`（模式 2 最大 `2 GiB` / 模式 3 无上限，需可解码视频流；**小窗 MV** 自动适配 `16:9`、`4:3`、`16:10`、`21:9`、`9:16` 画面比例不裁剪；纯 MV 模式需含音轨）。
  - **封面与背景**：`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp`（最大 `25 MB`，仅限位图，不支持 SVG）。
  - **字幕**：`.srt`（最大 `2 MB`，每首歌每种语言 1 个、最多 6 个）。
- **SRT 语言后缀**（添加歌曲或拖放导入时必须包含）：
  - **日语**：`_ja`, `_jp`, `_jpn`, `_ja-JP`
  - **罗马音**：`_romaji`, `_ro`, `_rom`
  - **英语**：`_en`, `_eng`, `_en-US`, `_en-GB`
  - **韩语**：`_ko`, `_kr`, `_kor`, `_ko-KR`
  - **中文**：`_zh`, `_cn`, `_chn`, `_chs`, `_cht`, `_zho`, `_zh-CN`, `_zh-TW`, `_zh-Hans`, `_zh-Hant`
  - **印尼语**：`_id`, `_ind`, `_ina`, `_id-ID`
  - `.srt` 前支持 `_`、`-`、`.`、空格、`[lang]` 或 `(lang)` 分隔（例如 `song_ja.srt`、`song [ro].srt`、`song (zh-CN).srt`）。
- **SRT 内容校验**：
  - 需包含有效的 `HH:MM:SS,mmm --> HH:MM:SS,mmm`（或 `MM:SS,mmm`，支持逗号或句点毫秒，且 `end > start`）。
  - 自动识别并解码 **UTF-8**、**UTF-16 (LE/BE)** 与 **Shift-JIS**。
  - 支持 `<ruby>漢字<rt>かんじ</rt></ruby>` 注音及 `[M]`/`[F]`/`[B]`/`[C]`/`[T]` 歌手颜色标签。

### 键盘快捷键（本地浏览器模式）

| 按键 | 功能 |
| :--- | :--- |
| `Space` | 播放 / 暂停 |
| `,` / `.` | 上一首 / 下一首 |
| `ArrowLeft` / `ArrowRight` | 快退 `-5秒` / 快进 `+5秒`（按住 `Shift` 为上一首 / 下一首） |
| `ArrowUp` / `ArrowDown` | 音量 `+5%` / `-5%` |
| `M` | 静音切换 |
| `S` | 随机播放切换 |
| `R` | 切换循环模式 |
| `C` | 切换字幕显示 |

---

## 动态演示与截图

![Interactive Walkthrough](media/demo.gif)

演示展示了上下堆叠与左右分栏双语字幕、设置面板、预设下拉菜单、**Power (Recommended)**（小窗 MV + 频谱）以及 **MV Cinema**（纯净全屏影片模式）。

[观看完整 MP4 演示](media/demo.mp4) | [观看自定义功能与备份演示 MP4](media/demo-custom-features.mp4)

| 播放器与上下双语字幕（日语 / 罗马音） | 左右分栏字幕与播放列表 |
| :---: | :---: |
| ![Player & Stacked Subtitles](media/player-stacked-subtitles.png) | ![Side-by-Side Romaji Subtitles](media/side-by-side-romaji.png) |

| 卡拉OK逐字擦除与歌手配色 | Power 预设：小窗 MV 与频谱 |
| :---: | :---: |
| ![Karaoke Wipe and Singer Colors](media/karaoke-singer-colors.jpg) | ![Power preset with small MV window](media/power-small-mv.jpg) |

| MV Cinema 预设：纯净全屏影片 | Efficient 预设：图片模式与时钟 |
| :---: | :---: |
| ![MV Cinema preset](media/mv-cinema.jpg) | ![Efficient Preset and Clock](media/efficient-mode-and-clock.jpg) |

| 添加自定义歌曲弹窗（音频 / 纯 MV / 默认背景 / 字幕） | 多歌单与内置鼠标软键盘 |
| :---: | :---: |
| ![Add Custom Song Modal](media/add-custom-song-modal.jpg) | ![Playlist and On-Screen Keyboard](media/playlist-and-osk.jpg) |

| 回收站（恢复或彻底删除） | 5 国语言界面示例（日语界面） |
| :---: | :---: |
| ![Restore Bin Modal](media/restore-bin.jpg) | ![Multi-Language Japanese UI](media/multi-language-ui.jpg) |

<details>
<summary>设置面板、背景网格、预设与 .spbackup 导入/导出</summary>

![Backup Export and Import in Settings](media/backup-export-import.jpg)

![Settings and Presets](media/settings-and-presets.jpg)

</details>

## 预设模式

设置面板的 **Presets** 列内置 3 种预设（**Efficient** 同时关闭背景幻灯片）；用户保存的自定义预设还会记录布局、背景、幻灯片、时钟与小窗 MV 位置。

| 预设 | 性能模式 | 背景 | 预设内容 |
| :--- | :--- | :--- | :--- |
| **性能（推荐）** | `power` (无上限) | MV (小窗) | 开启卡拉OK擦除、歌手配色、频谱与背景鼠标动画 |
| **Efficient (超低功耗)** | `efficient` (`15 FPS` 上限) | 图片 | 关闭卡拉OK擦除、歌手配色、频谱、背景幻灯片与背景鼠标动画 |
| **MV Cinema** | `power` (无上限) | MV (全屏) | 关闭频谱、隐藏字幕、折叠播放器、关闭设置、开启背景鼠标动画（仅保留影片与透明时钟） |

说明：
- **性能（推荐）** 仅在首次安装时作为默认值，之后会始终恢复上次选中的预设。
- 字幕语言与排版（日语 + 罗马音，上下堆叠）包含在预设中；“显示注音（Show Ruby）”不会被预设修改。
- 开启背景鼠标动画时，背景缩放至少保持 `1.05X` 以防边缘露白。
- **MV (全屏)** 下暗色遮罩与明度、对比度、饱和度、模糊滤镜仍会作用于视频。
- 支持自定义预设保存、覆盖与删除。

## 重启状态恢复

除预设外，当前播放曲目、进度、播放状态、窗口展开状态、所有开关及自定义播放列表都会在重启后自动恢复。

## 架构与工作流程

深入说明启动水合、本地模式与 Wallpaper Engine 上传逻辑、两阶段删除机制以及卡拉 OK / 频谱同步引擎。

### 1. 启动模式与初始化加载流程

```mermaid
flowchart TD
    L1["Run_SongPlayer.bat -> scripts/local_setup.js"] --> L2["自动检测 Steam 创意工坊媒体 -> 直接串流 (0 GB)"]
    L2 --> L3["启动本地回环 HTTP 服务器 (scripts/local_server.js 127.0.0.1:29170)"]
    L3 -->|"WE Open from URL / 浏览器"| B0["bootApp()"]
    WE["Wallpaper Engine 桌面模式 (file:///)"] -->|"IPC 早期缓冲: pendingWeProps / pendingWeDirEvents"| B0

    B0 --> B1["hydrateFromDurableStore()"]
    B1 --> P1["fetch data.json (27 首内置歌曲)"]
    B1 --> P2["initBackgrounds(): bg_manifest.json + _thumbs.webp 13x13 雪碧图"]
    B1 --> P3["loadPresetsData(): presets.json"]
    B1 --> P4["hydrateCustomMediaFromDisk(): fetch custom_manifest.json"]
    B1 --> P5["hydrateCustomMediaFromIdb(): IndexedDB wp_player_durable_db"]

    P4 -->|"HTTP 响应头 X-SongPlayer-Disk-Api: 1"| API["localDiskApiAvailable = true"]
    P4 -->|"离线 file:/// 模式"| DISK_RO["直接从磁盘加载 custom_manifest.json (0 IndexedDB)"]

    P1 & P2 & P3 & API & DISK_RO & P5 --> M1["合并 builtin + diskCustom + weDir + idbCustom"]
    M1 --> M2["重放 pendingWeDirEvents (Custom BG Folder)"]
    M2 --> M3["loadState() + normalizeLegacyBgUrl() (.png -> .webp 迁移)"]
    M3 --> M4["loadSong() -> 就绪"]
```

### 2. 自定义上传、编辑与离线切换（`+` 歌曲与 `+ Add BG`）

```mermaid
flowchart LR
    U["用户选择 / 拖放文件 (+ 歌曲 / + Add BG / 编辑歌曲)"] --> V1["客户端校验"]
    V1 --> V2["音频/纯MV WebM: 体积 + 音视频流检测"]
    V1 --> V3["图片: 扩展名 + MIME + 非SVG解码校验 (保留 GIF/WebP 动画)"]
    V1 --> V4["字幕: UTF-8/UTF-16/Shift-JIS 解码 + 时间轴校验 + 自动罗马音"]
    V2 & V3 & V4 --> K["buildCustomKaraokeEntry(): 24 段人声能量曲线"]

    K --> D{"localDiskApiAvailable?"}
    D -->|"是 (Run_SongPlayer.bat 服务器运行中)"| S1["POST /api/custom/file (CSRF + Origin + 非SVG头校验)"]
    S1 --> S2["原子写入 music/, mv/, cover/, subtitle/, background/ (前缀 custom_)"]
    S2 --> S3["POST /api/custom/song or /bg -> 互斥锁原子更新 custom_manifest.json"]
    S3 -->|"编辑模式"| S4["复用未修改的 existingPath，自动删除被替换的旧 custom_* 文件"]
    S3 -->|"异常回滚"| S5["POST /api/custom/cleanup 清理残留文件"]
    S3 -->|"同目录切回离线 WE"| OFF["file:/// 永久读取 custom_manifest.json (0 IndexedDB)"]

    D -->|"否 (纯 Steam Workshop WE)"| IDB["回退: IndexedDB wp_player_durable_db (custom_songs / custom_bgs)"]
```

### 3. 两阶段删除与恢复回收站

```mermaid
flowchart TD
    A["点击删除歌曲或背景"] --> ST1["阶段 1: 软删除 -> 记录到 deletedSongKeys / deletedBgUrls"]
    ST1 --> ST1B["文件仍保留在磁盘 / IndexedDB，条目进入恢复回收站"]
    ST1B -->|"恢复"| RES["立即恢复到播放列表 / 背景网格"]
    ST1B -->|"永久删除 / 清空回收站"| ST2{"资产归属"}

    ST2 -->|"内置资产 (data.json / bg_manifest.json)"| BND["只读保护: 仅通过 permanentlyDeleted* 隐藏，绝不删除磁盘文件"]
    ST2 -->|"磁盘自定义 + .bat 服务器在线"| DSK1["DELETE /api/custom/song or /bg -> 校验 SAFE_CUSTOM_REL_RE 后删除 custom_*"]
    ST2 -->|"磁盘自定义 + 离线 file:/// WE"| DSK2["无磁盘写接口: 通过 permanentlyDeleted* 隐藏，需在 .bat 或资源管理器删除"]
    ST2 -->|"IndexedDB 自定义"| IDBD["purgeIdbSongResources() / purgeIdbBgResources() 删除记录与 Blob"]
```

### 4. 播放、双语卡拉 OK 与频谱可视化流程

```mermaid
flowchart LR
    T["loadSong()"] --> AUD["音频主时钟 + 漂移校正 MV 同步 (全屏 / 小窗)"]
    AUD --> SUB{"字幕来源"}
    SUB -->|"96 个内置 .ass 文件"| ASS["Kara.moe 音节时间轴 + 多歌手颜色 [M]/[F]/[B]"]
    SUB -->|"自定义 .srt / .lrc / .ass"| SRT["内联字幕 + 24 段人声/停顿卡拉 OK 曲线"]
    ASS & SRT --> REN["安全转义双语 DOM 渲染 (上下 / 左右 + 注音 ruby)"]

    AUD --> WA["Web Audio 单例 MediaElementAudioSourceNode + AnalyserNode"]
    WA --> VIS["FPS 受控频谱可视化 (15 / 30 / 不限)"]
    VIS -->|"pauseSong()"| DEC["帧率无关重力衰减至 0 -> 清空画布并停止 RAF"]
    VIS -->|"所有 UI 面板关闭"| COL["平滑 scaleY(0) 自动收起"]
```

### 5. 清单与配置文件说明

| 文件 | 用途 | Git 跟踪 | 使用位置 |
| :--- | :--- | :--- | :--- |
| `data.json` | 27 首内置歌曲元数据、媒体路径与字幕语言映射 | 是 | 启动加载 + 删除保护 |
| `karaoke.json` | 内置歌曲多歌手配色与卡拉 OK 擦除曲线 | 是 | 卡拉 OK 渲染器 |
| `bg_manifest.json` | 167 张 `.webp` 背景路径与 `13x13` 雪碧图坐标 | 是 | 背景网格与轮播 |
| `background/_thumbs.webp` | 单张 `3120x1755` 缩略图雪碧图 (`0.93 MB` 含全部 167 张) | 排除 | `#bg-grid` CSS 切图 |
| `custom_manifest.json` | 本地模式下自动维护的 `custom_*` 歌曲/MV/封面/字幕/背景索引 | 排除 | `.bat` 接口 + 离线 WE |
| `presets.json` | 内置 `Power`、`Efficient` 与 `MV Cinema` 预设定义 | 是 | 设置预设加载器 |
| `local_config.json` | `Run_SongPlayer.bat` 生成的本地设置与快捷键配置 | 排除 | `.bat` 实时轮询 (`2.5s`) |

## 已排除的媒体文件

受版权与体积限制，以下内容已通过 `.gitignore` 排除，不包含在本仓库中：
- `music/` (`.flac`, `.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`)
- `mv/` (`.webm`, `.mp4`, `.mkv`, `.avi`, `.mov`)
- `cover/`, `background/`, `preview.jpg` (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`)
- `subtitle/*.srt`

可通过 `Run_SongPlayer.bat`（Windows）直接从您订阅的 Steam 创意工坊目录（`3844845621`）串流（额外磁盘占用 `0 GB`），或在应用内直接导入本地媒体文件。

## 致谢与来源

本项目基于 Steam 创意工坊 [**[16:9] 超かぐや姫 All-in-One**](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549)（原作者：**DACCHI_JP**）深度定制与多语言增强。

主要增强特性：
- **日语罗马音转换引擎**：客户端假名转罗马音引擎（`script.js`）、`<ruby>`/`<rt>` 注音对齐与罗马音 `.srt` 支持。
- **双语字幕与卡拉OK渲染**：上下/左右分栏布局、`<ruby>`/`<rt>` 联动卡拉OK逐字擦除与歌手配色（`karaoke.json`）。
- **2 档性能模式与预设管理**：`efficient` (15 FPS)、`power` (无上限)，支持自定义预设保存与原型污染防护。
- **多播放列表、搜索与自定义媒体**：多列表隔离、跨语言搜索、音频 / 纯 MV `.webm` / 背景 / SRT 上传与编辑（本地模式直接保存至 `music/`、`mv/`、`cover/`、`subtitle/`、`background/` 及 `custom_manifest.json`，纯 Wallpaper Engine 模式使用 IndexedDB）。
- **本地模式、离线图标与 CEF 加固**：零依赖本地服务器（`Run_SongPlayer.bat`）、可重绑定快捷键、自托管 **Font Awesome Free 7.3.1**（`vendor/fontawesome/`，100% 离线）、`window.wallpaperPropertyListener` IPC 缓冲、`MediaElementAudioSourceNode` 单例保护。
- **卡拉OK时间轴致谢 ([Kara.moe](https://kara.moe))**：内置 `subtitle/*.ass` 音节时间轴适配自 [Kara.moe](https://kara.moe)（Karaoke Mugen 贡献者：`Azurys`、`HayatoKurokami`、`natsumi`、`Nemesise`、`Rinchama`、`Sodachi`、`TACHYON`）以支持双语播放。

## 开源协议

本分支新增的代码与脚本基于 [MIT License](../LICENSE) 开源。内置 [Font Awesome Free 7.3.1](../vendor/fontawesome/LICENSE.txt) 采用 CC BY 4.0（图标）、SIL OFL 1.1（字体）与 MIT（CSS）协议。内置 `subtitle/*.ass` 卡拉OK时间轴衍生自 [Kara.moe](https://kara.moe)，采用 [CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 协议授权。原始壁纸与媒体素材归 [**DACCHI_JP** (`[16:9] 超かぐや姫 All-in-One`)](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549) 所有，使用者需自行确保本地媒体与字幕文件的合法授权。
