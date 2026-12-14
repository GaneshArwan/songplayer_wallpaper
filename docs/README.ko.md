# 초 카구야히메! (超かぐや姫！ / Cosmic Princess Kaguya!) — All-in-One 음악·MV·가라오케 배경화면

[![VirusTotal](https://img.shields.io/badge/VirusTotal-0%2F65%20clean-brightgreen?logo=virustotal)](https://www.virustotal.com/gui/file/5b93392da7241ee382807bab10597b6456209d21118d4a599f990471888d6bd8)

**언어:** [English](../README.md) | [日本語](README.ja.md) | **한국어** | [简体中文](README.zh.md) | [Bahasa Indonesia](README.id.md)

**Wallpaper Engine** 및 **로컬 브라우저**용 저전력 음악·뮤직비디오(MV)·다국어 가라오케 플레이어 배경화면입니다.

동기화된 MV 재생(전체 화면 시네마 / 드래그 가능한 작은 창), 상하·좌우 이중 자막 및 로마자 후리가나(`<ruby>`), 보컬 동기화 가라오케 와이프 및 파트별 색상, 3단계 성능 프리셋(`15 FPS` / 비주얼라이저 `Uncapped`·가라오케 `60 FPS` / `무제한`), 커스텀 곡·MV 단독 `.webm`·배경·자막 업로드, 오프라인 자체 호스팅 Font Awesome 7.3.1 아이콘, 실제 키보드 및 미디어 키를 지원하는 원클릭 로컬 모드를 제공합니다.

## 목차

- [빠른 시작 및 설치](#빠른-시작-및-설치)
  - [방법 A: 원클릭 로컬 모드 (실제 키보드 및 미디어 키 지원)](#방법-a-원클릭-로컬-모드-실제-키보드-및-미디어-키-지원)
  - [방법 B: Steam 창작마당 (Wallpaper Engine 데스크톱)](#방법-b-steam-창작마당-wallpaper-engine-데스크톱)
  - [커스텀 곡·MV·커버·자막 추가](#커스텀-곡mv커버자막-추가)
  - [키보드 단축키 (로컬 브라우저 모드)](#키보드-단축키-로컬-브라우저-모드)
- [라이브 데모 및 스크린샷](#라이브-데모-및-스크린샷)
- [프리셋](#프리셋)
- [재시작 시 상태 복원](#재시작-시-상태-복원)
- [아키텍처 및 워크플로](#아키텍처-및-워크플로)
- [제외된 미디어 파일](#제외된-미디어-파일)
- [출처 및 기여](#출처-및-기여)
- [라이선스](#라이선스)

---

## 빠른 시작 및 설치

저작권이 있는 오디오·MV·이미지 파일은 GitHub에 포함되어 있지 않으므로 **방법 A**(실제 키보드·미디어 키를 지원하는 로컬 브라우저 / Wallpaper Engine **URL에서 열기**) 또는 **방법 B**(Steam 창작마당 데스크톱 배경화면)를 선택하세요.

### 방법 A: 원클릭 로컬 모드 (실제 키보드 및 미디어 키 지원)

1. **Steam 창작마당 구독**: Wallpaper Engine에서 [**초 카구야히메! (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) 을 구독해 미디어 파일(`music/`, `mv/`, `cover/`, `background/`, `subtitle/`)을 다운로드합니다.
2. **원클릭 ZIP 다운로드 및 압축 해제**(`Run_SongPlayer.bat` + `scripts/` + 웹 UI 포함, 약 1.5 MB):
   - [**`SongPlayer-LocalMode.zip` 다운로드 (최신 릴리스)**](https://github.com/GaneshArwan/songplayer_wallpaper/releases/latest/download/SongPlayer-LocalMode.zip) (개발용으로는 `git clone` 가능)
   - 별도의 고정 폴더(예: `Documents\SongPlayer-LocalMode`, Steam 창작마당 업데이트 시에도 `Run_SongPlayer.bat`과 `scripts/`가 유지되므로 권장)에 압축을 풀거나, Steam 창작마당 폴더(`C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3844845621`)에 직접 풀어 바로 실행할 수 있습니다. 어느 쪽이든 미디어는 Steam에서 직접 스트리밍됩니다(추가 디스크 사용 `0 GB`). 폴더 삭제 전 **`[4]`**를 실행하세요.
3. **최초 1회 런처 실행**:
   - **`Run_SongPlayer.bat`** 더블 클릭 (Windows)
   - 첫 화면 **언어 선택**에서 CLI 표시 언어를 선택(`EN / JA / KO / ZH / ID`, 메인 메뉴의 **`[L]`**로 언제든 변경 가능)
   - 메뉴 **`[1]` 설치 / 서버 시작 및 설정** 선택:
     - 7가지 로컬 설정(UI 언어, 컨테이너 투명도, 재생 속도, 텍스트 색상, 자막 색상, 비주얼라이저 색상, 마우스 감도)과 선택적 **`[8]` 키보드 단축키**를 설정합니다(`Enter` 또는 `D`로 **기본값**).
     - 구독 중인 Steam 창작마당 폴더(`3844845621`)를 자동 탐지해 **Steam에서 미디어를 직접 스트리밍**합니다(추가 디스크 사용 `0 GB`, 중복 복사 없음).
     - Windows 자동 시작을 등록합니다(**고우선순위 로그인 전 예약 작업** `SongPlayerWallpaper_LocalServer`, 관리자 거부 시 시작프로그램 `.lnk`로 대체).
     - 백그라운드 HTTP 서버를 **`http://127.0.0.1:29170/`** 에서 시작합니다.
   - 기타 런처 메뉴:
     - **`[2]`** 로컬 설정 및 **`[8]` 키보드 단축키** 수정(`local_config.json`, 실행 중인 플레이어에 실시간 반영).
     - **`[3]`** 모든 로컬 설정 및 단축키를 **기본값**으로 초기화.
     - **`[4]`** 자동 시작 작업/바로가기 제거 및 백그라운드 서버 중지(`--uninstall`; 구독 해제 전 실행하세요 — 실행 중인 서버는 폴더 삭제 시 ~10초 내 `.lnk`를 자동 정리하지만, 관리자 권한 예약 작업은 `[4]`로 삭제해야 합니다).
4. **플레이어 열기**:
   - **Wallpaper Engine (`URL에서 열기`)**: **URL에서 열기** -> `http://127.0.0.1:29170/`
     - **바탕화면에서 직접 키보드 입력 및 단축키 사용**: 바탕화면 아이콘을 숨기면(바탕화면 우클릭 -> **보기** -> **바탕 화면 아이콘 표시** 체크 해제, 또는 Wallpaper Engine **바탕화면 아이콘 숨기기 단축키** 설정) Windows가 키 입력을 배경화면에 전달합니다.
     - 아이콘을 켜 둔 채 사용할 경우: `?osk=1`을 붙여 마우스 화면 키보드를 사용하세요(`?osk=0`으로 숨김 고정).
   - **브라우저 / 앱 창**(아이콘 숨김 불필요): `http://127.0.0.1:29170/` 열기 또는 `chrome --app=http://127.0.0.1:29170` 실행.

### 방법 B: Steam 창작마당 (Wallpaper Engine 데스크톱 · 단독 실행)

- Steam 창작마당에서 [**초 카구야히메! (Enhanced | Multi-Lang)**](https://steamcommunity.com/sharedfiles/filedetails/?id=3844845621) 을 구독한 뒤 Wallpaper Engine에서 바탕화면에 적용합니다. 창작마당 버전은 `.bat`이나 외부 스크립트가 없는 순수 웹 배경화면으로 단독 실행됩니다.
- Wallpaper Engine 오른쪽 설정 패널에서 **UI 언어**, **컨테이너 투명도**, **재생 속도**, **텍스트 색상**, **자막 색상**, **비주얼라이저 색상**, **오디오 감도**, **마우스 애니메이션 감도**, **사용자 지정 배경 폴더**, **사용자 지정 MV 폴더**를 설정할 수 있습니다.
- Windows는 데스크톱 배경화면에 물리 키보드 입력을 전달하지 않으므로 검색·재생목록·프리셋·커스텀 곡 추가 화면에 **마우스 화면 키보드**(`fa-keyboard` 아이콘)가 내장되어 있습니다.

### 커스텀 곡·MV·커버·자막 추가

- **앱 내 업로더 (데스크톱 / URL에서 열기 / 브라우저 지원)**:
  - 재생목록 검색창의 **`+`** 버튼으로 오디오(`.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus`) **또는 오디오 트랙이 포함된 MV 단독 `.webm`**(곡 + MV로 동시 작동; 무음 `.webm`은 거부됨), **커버 아트**(선택), **MV 동영상**(`.webm`, 선택), **기본 배경**(선택), 최대 6개 언어 접미사 **`.srt` / `.lrc` / `.ass` 자막**(`_ja`, `_romaji`, `_en`, `_ko`, `_zh`, `_id`)을 추가할 수 있습니다(드래그 앤 드롭은 브라우저 / 창 모드 지원, 추가된 커스텀 곡은 연필 아이콘으로 편집 가능).
  - 업로드 한도: **커스텀 곡 최대 1,000곡 / 커스텀 배경 최대 1,000장**(오디오 `100 MB`, MV 모드 2 `2 GiB` / 모드 3 무제한, 이미지 `25 MB`, 자막 `2 MB`).
  - 설정의 **`+ Add BG`** 버튼으로 커스텀 배경 이미지를 추가할 수 있습니다.
- **Wallpaper Engine 사용자 지정 배경 및 MV 폴더**:
  - Wallpaper Engine 오른쪽 설정에서 **사용자 지정 배경 폴더**로 배경 이미지를, **사용자 지정 MV 폴더**로 오디오 트랙이 포함된 MV 동영상(`.webm`, `.ogv`, `.ogg`, `.mp4` — 무음 영상은 자동 제외)을 IndexedDB 없이 디스크에서 바로 불러옵니다(별도 오디오·커버·`.ass`/`.lrc`/`.srt` 자막이 필요한 경우 앱 내 **`+`** 버튼을 사용하세요).

### 커스텀 업로드 및 SRT 자막 규칙

- **지원 형식 및 제한**:
  - **오디오**: `.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus` (최대 `100 MB`, 빈 파일 불가, 디코딩 가능해야 함).
  - **MV 동영상**: `.webm` (모드 2 최대 `2 GiB` / 모드 3 무제한, 디코딩 가능한 영상. **작은 MV 창**은 `16:9`, `4:3`, `16:10`, `21:9`, `9:16` 비율에 자동 맞춤; MV 단독 사용 시 오디오 트랙 필수).
  - **커버 및 배경**: `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.bmp` (최대 `25 MB`, 래스터 이미지만 허용, SVG 불가).
  - **자막**: `.srt` (최대 `2 MB`, 곡당 언어별 1개씩 최대 6개).
- **SRT 언어 접미사** (곡 추가 / 드래그 앤 드롭 시 필수):
  - **일본어**: `_ja`, `_jp`, `_jpn`, `_ja-JP`
  - **로마자**: `_romaji`, `_ro`, `_rom`
  - **영어**: `_en`, `_eng`, `_en-US`, `_en-GB`
  - **한국어**: `_ko`, `_kr`, `_kor`, `_ko-KR`
  - **중국어**: `_zh`, `_cn`, `_chn`, `_chs`, `_cht`, `_zho`, `_zh-CN`, `_zh-TW`, `_zh-Hans`, `_zh-Hant`
  - **인도네시아어**: `_id`, `_ind`, `_ina`, `_id-ID`
  - `.srt` 앞 구분자: `_`, `-`, `.`, 공백, `[lang]`, `(lang)` (예: `song_ja.srt`, `song [ro].srt`, `song (zh-CN).srt`).
- **SRT 내용 검증**:
  - 유효한 `HH:MM:SS,mmm --> HH:MM:SS,mmm` (또는 `MM:SS,mmm`, `,` / `.` 구분, `end > start`) 필요.
  - **UTF-8** / **UTF-16 (LE/BE)** / **Shift-JIS** 자동 디코딩 지원.
  - `<ruby>漢字<rt>かんじ</rt></ruby>` 루비 및 `[M]`/`[F]`/`[B]`/`[C]`/`[T]` 파트 태그 지원.

### 키보드 단축키 (로컬 브라우저 모드)

| 키 | 동작 |
| :--- | :--- |
| `Space` | 재생 / 일시정지 |
| `,` / `.` | 이전 곡 / 다음 곡 |
| `ArrowLeft` / `ArrowRight` | `-5초` / `+5초` 탐색 (`Shift` + 방향키로 이전 / 다음 곡) |
| `ArrowUp` / `ArrowDown` | 볼륨 `+5%` / `-5%` |
| `M` | 음소거 토글 |
| `S` | 셔플 토글 |
| `R` | 반복 모드 전환 |
| `C` | 자막 표시 토글 |

---

## 라이브 데모 및 스크린샷

![Interactive Walkthrough](media/demo.gif)

상하 2단·좌우 분할 자막, 설정 패널, 프리셋 드롭다운, **Power (Recommended)**(작은 MV 창 + 비주얼라이저), **MV Cinema**(전체 화면 영상) 데모입니다.

[전체 MP4 데모 보기](media/demo.mp4) | [커스텀 기능 및 백업 MP4 보기](media/demo-custom-features.mp4)

| 플레이어 및 상하 일본어 / 로마자 자막 | 좌우 분할 자막 및 재생목록 |
| :---: | :---: |
| ![Player & Stacked Subtitles](media/player-stacked-subtitles.png) | ![Side-by-Side Romaji Subtitles](media/side-by-side-romaji.png) |

| 가라오케 와이프 및 파트별 색상 | Power 프리셋: 작은 MV 창 & 비주얼라이저 |
| :---: | :---: |
| ![Karaoke Wipe and Singer Colors](media/karaoke-singer-colors.jpg) | ![Power preset with small MV window](media/power-small-mv.jpg) |

| MV Cinema 프리셋: 전체 화면 영상 | Efficient 프리셋: 이미지 모드 & 시계 |
| :---: | :---: |
| ![MV Cinema preset](media/mv-cinema.jpg) | ![Efficient Preset and Clock](media/efficient-mode-and-clock.jpg) |

| 커스텀 곡 추가 모달 (오디오 / MV 단독 / 기본 배경 / 자막) | 재생목록 & 내장 화상 키보드 |
| :---: | :---: |
| ![Add Custom Song Modal](media/add-custom-song-modal.jpg) | ![Playlist and On-Screen Keyboard](media/playlist-and-osk.jpg) |

| 휴지통 (복원 또는 영구 삭제) | 5개국어 UI 지원 (일본어 예시) |
| :---: | :---: |
| ![Restore Bin Modal](media/restore-bin.jpg) | ![Multi-Language Japanese UI](media/multi-language-ui.jpg) |

<details>
<summary>설정 패널, 배경 그리드, 프리셋 및 .spbackup 내보내기/가져오기</summary>

![Backup Export and Import in Settings](media/backup-export-import.jpg)

![Settings and Presets](media/settings-and-presets.jpg)

</details>

## 프리셋

설정 패널의 **Presets** 열에서 3가지 기본 프리셋을 선택할 수 있습니다(**Efficient**는 배경 슬라이드쇼도 끕니다). 사용자 저장 프리셋은 레이아웃, 배경, 슬라이드쇼, 시계, 작은 MV 위치까지 함께 저장합니다.

| 프리셋 | 성능 | 배경 | 적용 항목 |
| :--- | :--- | :--- | :--- |
| **고성능 (권장)** | `power` (무제한) | MV (작은 창) | 가라오케 와이프·파트별 색상 ON, 비주얼라이저 ON, 배경 마우스 애니메이션 ON |
| **Efficient (초저전력)** | `efficient` (`15 FPS` 제한) | 이미지 | 가라오케 와이프·파트별 색상·비주얼라이저·배경 슬라이드쇼·배경 마우스 애니메이션 OFF |
| **MV Cinema** | `power` (무제한) | MV (전체 화면) | 비주얼라이저 OFF, 자막 숨김, 플레이어 접기, 설정 닫기, 배경 마우스 애니메이션 ON (영상과 투명 시계만 표시) |

참고:
- **고성능 (권장)**은 최초 설치 시에만 기본값이며 이후에는 마지막으로 선택한 프리셋으로 복원됩니다.
- 자막 언어와 레이아웃(일본어 + 로마자, 상하 2단)도 프리셋에 포함되며 후리가나 표시(Show Ruby)는 변경되지 않습니다.
- 배경 마우스 애니메이션을 켜면 테두리가 보이지 않도록 배경 크기가 최소 `1.05X`로 유지됩니다.
- **MV (전체 화면)** 에서도 어두운 오버레이 및 명도·대비·채도·흐림 필터가 영상에 적용됩니다.
- 사용자 프리셋 저장·덮어쓰기·삭제를 지원합니다.

## 재시작 시 상태 복원

마지막으로 선택한 프리셋뿐 아니라 재생 중이던 곡, 재생 위치, 재생 여부, 창 열림 상태, 모든 토글 및 커스텀 재생목록이 그대로 복원됩니다.

## 아키텍처 및 워크플로

초기 부팅 하이드레이션, 로컬 모드 vs. Wallpaper Engine 업로드, 2단계 삭제 및 동기화된 가라오케·비주얼라이저 파이프라인의 내부 구조입니다.

### 1. 시작 모드 및 부팅 하이드레이션

```mermaid
flowchart TD
    L1["Run_SongPlayer.bat -> scripts/local_setup.js"] --> L2["Steam 창작마당 미디어 자동 탐지 -> 직접 스트리밍 (0 GB)"]
    L2 --> L3["루프백 HTTP 서버 시작 (scripts/local_server.js 127.0.0.1:29170)"]
    L3 -->|"WE Open from URL / 브라우저"| B0["bootApp()"]
    WE["Wallpaper Engine 데스크톱 (file:///)"] -->|"IPC 초기 버퍼: pendingWeProps / pendingWeDirEvents"| B0

    B0 --> B1["hydrateFromDurableStore()"]
    B1 --> P1["fetch data.json (기본 27곡)"]
    B1 --> P2["initBackgrounds(): bg_manifest.json + _thumbs.webp 13x13 스프라이트"]
    B1 --> P3["loadPresetsData(): presets.json"]
    B1 --> P4["hydrateCustomMediaFromDisk(): fetch custom_manifest.json"]
    B1 --> P5["hydrateCustomMediaFromIdb(): IndexedDB wp_player_durable_db"]

    P4 -->|"HTTP 헤더 X-SongPlayer-Disk-Api: 1"| API["localDiskApiAvailable = true"]
    P4 -->|"오프라인 file:/// 모드"| DISK_RO["디스크 custom_manifest.json 직접 로드 (IndexedDB 0)"]

    P1 & P2 & P3 & API & DISK_RO & P5 --> M1["builtin + diskCustom + weDir + idbCustom 병합"]
    M1 --> M2["pendingWeDirEvents 재실행 (Custom BG Folder)"]
    M2 --> M3["loadState() + normalizeLegacyBgUrl() (.png -> .webp 마이그레이션)"]
    M3 --> M4["loadSong() -> 준비 완료"]
```

### 2. 커스텀 업로드·편집 및 오프라인 전환 (`+` 곡 & `+ Add BG`)

```mermaid
flowchart LR
    U["파일 선택 / 드롭 (+ 곡 추가 / + Add BG / 곡 편집)"] --> V1["클라이언트 측 검증"]
    V1 --> V2["오디오/MV단독 WebM: 용량 + 오디오/비디오 스트림 검사"]
    V1 --> V3["이미지: 확장자 + MIME + 비SVG 디코드 검사 (GIF/WebP 원본 유지)"]
    V1 --> V4["자막: UTF-8/UTF-16/Shift-JIS 디코딩 + 타임스탬프 검사 + 자동 로마자"]
    V2 & V3 & V4 --> K["buildCustomKaraokeEntry(): 24구간 보컬 에너지 곡선"]

    K --> D{"localDiskApiAvailable?"}
    D -->|"예 (Run_SongPlayer.bat 서버 활성)"| S1["POST /api/custom/file (CSRF + Origin + 비SVG 헤더 검사)"]
    S1 --> S2["music/, mv/, cover/, subtitle/, background/에 custom_ 접두사로 원자적 저장"]
    S2 --> S3["POST /api/custom/song or /bg -> custom_manifest.json 원자적 갱신"]
    S3 -->|"편집 모드"| S4["변경 없는 파일은 existingPath 재사용, 교체된 custom_* 삭제"]
    S3 -->|"오류 시 롤백"| S5["POST /api/custom/cleanup으로 잔여 파일 정리"]
    S3 -->|"같은 폴더에서 오프라인 WE 전환"| OFF["file:///가 custom_manifest.json을 영구 로드 (IndexedDB 0)"]

    D -->|"아니오 (순수 Steam Workshop WE)"| IDB["폴백: IndexedDB wp_player_durable_db (custom_songs / custom_bgs)"]
```

### 3. 2단계 삭제 및 복원함

```mermaid
flowchart TD
    A["곡 또는 배경 삭제 클릭"] --> ST1["1단계: 소프트 삭제 -> deletedSongKeys / deletedBgUrls에 기록"]
    ST1 --> ST1B["실제 파일·DB는 유지되며 복원함(Restore Bin)으로 이동"]
    ST1B -->|"복원"| RES["재생목록 / 배경 그리드로 즉시 복귀"]
    ST1B -->|"영구 삭제 / 비우기"| ST2{"에셋 소유자"}

    ST2 -->|"기본 내장 (data.json / bg_manifest.json)"| BND["읽기 전용 보호: permanentlyDeleted*로 숨김 처리"]
    ST2 -->|"디스크 커스텀 + .bat 서버 활성"| DSK1["DELETE /api/custom/song or /bg -> SAFE_CUSTOM_REL_RE 검증 후 custom_* 삭제"]
    ST2 -->|"디스크 커스텀 + 오프라인 file:/// WE"| DSK2["쓰기 API 없음: .bat/탐색기 삭제 전까지 permanentlyDeleted*로 숨김"]
    ST2 -->|"IndexedDB 커스텀"| IDBD["purgeIdbSongResources() / purgeIdbBgResources()로 DB 레코드 및 Blob 삭제"]
```

### 4. 재생, 이중 자막 가라오케 및 비주얼라이저

```mermaid
flowchart LR
    T["loadSong()"] --> AUD["오디오 마스터 클럭 + 드리프트 보정 MV 동기화"]
    AUD --> SUB{"자막 소스"}
    SUB -->|"내장 96개 .ass 파일"| ASS["Kara.moe 음절 타이밍 + 다중 가수 색상 [M]/[F]/[B]"]
    SUB -->|"커스텀 .srt / .lrc / .ass"| SRT["인라인 큐 + 24구간 보컬/휴지 가라오케 곡선"]
    ASS & SRT --> REN["새니타이즈된 이중 트랙 DOM 렌더링 (상하 / 좌우 + 루비 후리가나)"]

    AUD --> WA["Web Audio 싱글톤 MediaElementAudioSourceNode + AnalyserNode"]
    WA --> VIS["FPS 제한 스펙트럼 비주얼라이저 (15 / 30 / 무제한)"]
    VIS -->|"pauseSong()"| DEC["프레임률 독립 감쇠로 0 도달 -> 캔버스 초기화 및 RAF 중지"]
    VIS -->|"모든 패널 닫힘"| COL["부드러운 scaleY(0) 자동 접기"]
```

### 5. 매니페스트 및 설정 파일 참조

| 파일 | 용도 | Git 추적 | 사용처 |
| :--- | :--- | :--- | :--- |
| `data.json` | 기본 16곡 메타데이터·경로·자막 언어 매핑 | 예 | 부팅 로드 + 삭제 보호 |
| `karaoke.json` | 기본 곡 다중 가수 색상 및 가라오케 타이밍 곡선 | 예 | 가라오케 와이프 렌더러 |
| `bg_manifest.json` | 167개 `.webp` 배경 경로 + `13x13` 스프라이트 좌표 | 예 | 배경 그리드 및 슬라이드쇼 |
| `background/_thumbs.webp` | 전체 167개 배경 썸네일 통합 스프라이트 (`3120x1755`, `0.93 MB`) | 제외 | `#bg-grid` CSS 타일링 |
| `custom_manifest.json` | `.bat`에서 추가한 `custom_*` 곡·MV·커버·자막·배경 자동 인덱스 | 제외 | `.bat` API + 오프라인 WE |
| `presets.json` | 기본 `Power`, `Efficient`, `MV Cinema` 프리셋 정의 | 예 | 설정 프리셋 로더 |
| `local_config.json` | `Run_SongPlayer.bat`가 기록하는 로컬 설정 및 단축키 | 제외 | `.bat` 실시간 동기화 (`2.5초`) |

## 제외된 미디어 파일

저작권 및 용량 문제로 아래 미디어는 `.gitignore`로 제외되어 저장소에 포함되지 않습니다:
- `music/` (`.flac`, `.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`)
- `mv/` (`.webm`, `.mp4`, `.mkv`, `.avi`, `.mov`)
- `cover/`, `background/`, `preview.jpg` (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`)
- `subtitle/*.srt`

`Run_SongPlayer.bat`(Windows)로 구독 중인 Steam 창작마당 폴더(`3844845621`)에서 추가 디스크 사용 없이(`0 GB`) 직접 스트리밍하거나, 앱 내에서 직접 파일을 가져와 사용할 수 있습니다.

## 출처 및 기여

이 프로젝트는 Steam 창작마당의 [**[16:9] 超かぐや姫 All-in-One**](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549)(원작자: **DACCHI_JP**)을 기반으로 대폭 업그레이드한 다국어 포크입니다.

주요 개선 사항:
- **일본어-로마자 변환 엔진**: 클라이언트 사이드 가나-로마자 변환(`script.js`), `<ruby>`/`<rt>` 정렬 및 로마자 `.srt` 지원.
- **이중 자막 및 가라오케 렌더링**: 상하/좌우 분할 레이아웃, `<ruby>`/`<rt>` 연동 가라오케 와이프 및 파트별 색상(`karaoke.json`).
- **2단계 성능 모드 및 프리셋 관리자**: `efficient` (15 FPS), `power` (무제한), 사용자 프리셋 저장 및 프로토타입 오염 방지.
- **다중 재생목록·검색·커스텀 미디어**: 재생목록 분리, 다국어 통합 검색, 오디오 / MV 단독 `.webm` / 배경 / SRT 업로더 및 편집(로컬 모드에서는 `music/`, `mv/`, `cover/`, `subtitle/`, `background/` 및 `custom_manifest.json`에 직접 저장, 순수 Wallpaper Engine에서는 IndexedDB 사용).
- **로컬 모드·오프라인 아이콘 및 CEF 강화**: 무의존성 로컬 서버(`Run_SongPlayer.bat`), 단축키 커스터마이징, 자체 호스팅 **Font Awesome Free 7.3.1**(`vendor/fontawesome/`, 100% 오프라인), `window.wallpaperPropertyListener` IPC 버퍼링, `MediaElementAudioSourceNode` 싱글톤 보호.
- **가라오케 타이밍 출처 ([Kara.moe](https://kara.moe))**: 포함된 `subtitle/*.ass` 음절 타이밍은 [Kara.moe](https://kara.moe)(Karaoke Mugen 베이스 제작자: `Azurys`, `HayatoKurokami`, `natsumi`, `Nemesise`, `Rinchama`, `Sodachi`, `TACHYON`)의 작업을 이중 자막 재생에 맞게 보정하여 사용했습니다.

## 라이선스

이 포크에서 작성된 코드와 스크립트는 [MIT License](../LICENSE)로 배포됩니다. 포함된 [Font Awesome Free 7.3.1](../vendor/fontawesome/LICENSE.txt)은 CC BY 4.0(아이콘), SIL OFL 1.1(글꼴), MIT(CSS) 라이선스를 따릅니다. 포함된 `subtitle/*.ass` 가라오케 타이밍은 [Kara.moe](https://kara.moe)에서 파생되었으며 [CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 라이선스가 적용됩니다. 원본 배경화면과 에셋의 권리는 [**DACCHI_JP** (`[16:9] 超かぐや姫 All-in-One`)](https://steamcommunity.com/sharedfiles/filedetails/?id=3679122549)에게 있으며, 미디어 및 자막 파일의 저작권 준수는 사용자 책임입니다.
