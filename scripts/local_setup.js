/**
 * One-time local setup, interactive settings prompt, startup manager,
 * cleanup utility, and background server launcher for Windows (Wallpaper Engine).
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const os = require('os');
const crypto = require('crypto');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');

const HOST = '127.0.0.1';
const rawEnvPort = Number(process.env.PORT || 29170);
const PORT = (Number.isInteger(rawEnvPort) && rawEnvPort >= 1 && rawEnvPort <= 65535) ? rawEnvPort : 29170;
const SCRIPT_DIR = path.resolve(__dirname, '..');
const SERVER_SCRIPT = path.join(__dirname, 'local_server.js');
const CONFIG_PATH = path.join(SCRIPT_DIR, 'local_config.json');
const HIGH_PRIORITY_TASK_NAME = 'SongPlayerWallpaper_LocalServer';
const SYSTEM_ROOT = process.env.SystemRoot || 'C:\\Windows';
const POWERSHELL_EXE = path.join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const SCHTASKS_EXE = path.join(SYSTEM_ROOT, 'System32', 'schtasks.exe');
const REG_EXE = path.join(SYSTEM_ROOT, 'System32', 'reg.exe');
const MAX_CONFIG_BYTES = 65536;
const MEDIA_DIRS = ['music', 'mv', 'cover', 'background'];
const ALL_MEDIA_DIRS = ['music', 'mv', 'cover', 'background', 'subtitle'];

const DEFAULT_HOTKEYS = Object.freeze({
    playPause: ' ',
    prevTrack: ',',
    nextTrack: '.',
    seekBack: 'ArrowLeft',
    seekForward: 'ArrowRight',
    volumeUp: 'ArrowUp',
    volumeDown: 'ArrowDown',
    mute: 'm',
    shuffle: 's',
    repeat: 'r',
    subtitles: 'c'
});

const HOTKEY_LABELS = Object.freeze([
    { id: 'playPause', labelKey: 'hk_playPause', label: 'Play / Pause' },
    { id: 'prevTrack', labelKey: 'hk_prevTrack', label: 'Previous Track' },
    { id: 'nextTrack', labelKey: 'hk_nextTrack', label: 'Next Track' },
    { id: 'seekBack', labelKey: 'hk_seekBack', label: 'Seek -5s' },
    { id: 'seekForward', labelKey: 'hk_seekForward', label: 'Seek +5s' },
    { id: 'volumeUp', labelKey: 'hk_volumeUp', label: 'Volume +5%' },
    { id: 'volumeDown', labelKey: 'hk_volumeDown', label: 'Volume -5%' },
    { id: 'mute', labelKey: 'hk_mute', label: 'Mute / Unmute' },
    { id: 'shuffle', labelKey: 'hk_shuffle', label: 'Shuffle' },
    { id: 'repeat', labelKey: 'hk_repeat', label: 'Repeat' },
    { id: 'subtitles', labelKey: 'hk_subtitles', label: 'Subtitles' }
]);

const DEFAULT_LOCAL_CONFIG = Object.freeze({
    ui_language: 'en',
    container_opacity: 45,
    playback_rate: 1,
    text_color: '1 1 1',
    subtitle_color: '1 1 1',
    visualizer_color: '1 1 1',
    bg_mouse_sensitivity: 1,
    hotkeys_enabled: true,
    hotkeys: { ...DEFAULT_HOTKEYS },
    _isDefault: true,
    _customOpacity: false
});

const LANG_OPTIONS = Object.freeze([
    { num: '1', code: 'en', aliases: ['en', 'english'], label: 'English (en)', isDefault: true },
    { num: '2', code: 'ja', aliases: ['ja', 'jp', 'japanese'], label: '日本語 / Japanese (ja)' },
    { num: '3', code: 'ko', aliases: ['ko', 'kr', 'korean'], label: '한국어 / Korean (ko)' },
    { num: '4', code: 'zh', aliases: ['zh', 'cn', 'chinese'], label: '简体中文 / Chinese (zh)' },
    { num: '5', code: 'id', aliases: ['id', 'indonesian'], label: 'Bahasa Indonesia (id)' }
]);

const COLOR_PALETTE = Object.freeze([
    { num: '1', nameKey: 'colorWhite', name: 'White', hex: '#FFFFFF', floats: '1 1 1', isDefault: true },
    { num: '2', nameKey: 'colorCyan', name: 'Soft Cyan', hex: '#4DD9FF', floats: '0.3 0.85 1' },
    { num: '3', nameKey: 'colorPink', name: 'Sakura Pink', hex: '#FF8AC2', floats: '1 0.54 0.76' },
    { num: '4', nameKey: 'colorBlue', name: 'Sky Blue', hex: '#4DA6FF', floats: '0.3 0.65 1' },
    { num: '5', nameKey: 'colorGold', name: 'Warm Gold', hex: '#FFD64D', floats: '1 0.84 0.3' },
    { num: '6', nameKey: 'colorGreen', name: 'Mint Green', hex: '#4ADE80', floats: '0.29 0.87 0.5' },
    { num: '7', nameKey: 'colorLavender', name: 'Lavender', hex: '#BF85FD', floats: '0.75 0.52 0.99' }
]);

const SPEED_PRESETS = Object.freeze([
    { num: '1', val: 0.5, label: '0.50x' },
    { num: '2', val: 0.75, label: '0.75x' },
    { num: '3', val: 1, label: '1.00x', isDefault: true },
    { num: '4', val: 1.25, label: '1.25x' },
    { num: '5', val: 1.5, label: '1.50x' },
    { num: '6', val: 2, label: '2.00x' }
]);

const MOUSE_PRESETS = Object.freeze([
    { num: '1', val: 0.5, labelKey: 'mouseSubtle', label: '0.50x (Subtle)' },
    { num: '2', val: 1, labelKey: 'mouseDefault', label: '1.00x (Default)', isDefault: true },
    { num: '3', val: 1.5, labelKey: 'mouseMedium', label: '1.50x (Medium)' },
    { num: '4', val: 2, labelKey: 'mouseStrong', label: '2.00x (Strong)' },
    { num: '5', val: 3, labelKey: 'mouseMax', label: '3.00x (Max)' }
]);

const CLI_I18N = Object.freeze({
    en: {
        langScreenHeader1: 'SongPlayer Wallpaper - Select Language / 言語選択',
        langScreenHeader2: '언어 선택 / 选择语言 / Pilih Bahasa',
        langExitOption: '  [0] Exit',
        langBackOption: '  [0] Back',
        langPromptExit: 'Choice [1-5, 0=Exit] (Enter = {current}): ',
        langPromptBack: 'Choice [1-5, 0=Back] (Enter = {current}): ',
        langScreenInvalid: '  Invalid choice. Enter 1-5, 0, or press Enter.',
        defaultTag: ' [Default]',
        customColor: 'Custom ({hex})',
        colorWhite: 'White',
        colorCyan: 'Soft Cyan',
        colorPink: 'Sakura Pink',
        colorBlue: 'Sky Blue',
        colorGold: 'Warm Gold',
        colorGreen: 'Mint Green',
        colorLavender: 'Lavender',
        mouseSubtle: '0.50x (Subtle)',
        mouseDefault: '1.00x (Default)',
        mouseMedium: '1.50x (Medium)',
        mouseStrong: '2.00x (Strong)',
        mouseMax: '3.00x (Max)',
        hk_playPause: 'Play / Pause',
        hk_prevTrack: 'Previous Track',
        hk_nextTrack: 'Next Track',
        hk_seekBack: 'Seek -5s',
        hk_seekForward: 'Seek +5s',
        hk_volumeUp: 'Volume +5%',
        hk_volumeDown: 'Volume -5%',
        hk_mute: 'Mute / Unmute',
        hk_shuffle: 'Shuffle',
        hk_repeat: 'Repeat',
        hk_subtitles: 'Subtitles',
        menuTitle: '       SongPlayer Wallpaper - Local Manager',
        statusServer: '  Server Status  : {val}',
        statusOnline: 'ONLINE ({url})',
        statusOffline: 'OFFLINE',
        statusStartup: '  Login Startup  : {val}',
        startupHigh: 'HIGH PRIORITY (Pre-Login Boot)',
        startupStd: 'STANDARD (Startup Folder)',
        startupNone: 'NOT INSTALLED',
        statusMedia: '  Local Media    : {val}',
        statusNode: '  Node.js        : {val}',
        nodeOutdatedWarn: ' (outdated/EOL — press [5] to patch)',
        mediaComplete: 'COMPLETE ({count}/{total} folders)',
        mediaNotCopied: 'NOT COPIED YET',
        mediaPartial: 'PARTIAL ({count}/{total}; missing: {list})',
        mediaMissingCount: '{dir}({count} missing)',
        menuOpt1: '  [1] Install / Start Server & Configure Settings',
        menuOpt2: '  [2] Configure Settings Only (with Default options)',
        menuOpt3: '  [3] Reset All Settings to Default',
        menuOpt4: '  [4] Uninstall Login Startup & Stop Server',
        menuOpt5: '  [5] Update Node.js LTS (Security Patches via winget)',
        nodeUpdStart: 'Checking/upgrading Node.js LTS via Windows winget...',
        nodeUpdUpToDate: '  [OK] Node.js LTS is already up to date.',
        nodeUpdDone: '  [OK] Node.js LTS updated. Restarting setup/server if needed...',
        nodeUpdNoWinget: '  [!] Windows winget not found. Update manually: https://nodejs.org/',
        nodeUpdFail: '  [!] Node.js update failed or was cancelled (exit {code}).',
        menuOptL: '  [L] Change Language',
        menuOpt0: '  [0] Exit',
        menuPrompt: '\nSelect option [1-4, L, 0] (Enter = 1): ',
        menuInvalid: 'Invalid selection. Enter 1-4, L, or 0 to exit.',
        exiting: '\nExiting.',
        settingsSynced: 'Settings updated — open/focused player will sync automatically.',
        settingsSavedNeedStart: 'Settings saved. Choose [1] to start the background server.',
        allReset: 'All settings reset to Default.',
        settingsHeader: '\n--- Current Local Settings ---',
        hkDisabled: 'Disabled',
        hkEnabledDefault: 'Enabled (Space, ,/., Arrows, M/S/R/C)',
        hkEnabledCustom: 'Enabled (Custom)',
        rowLang: '  [1] UI Language              : {val}{tag}',
        rowOpacity: '  [2] Container Opacity        : {val}%{tag}',
        rowSpeed: '  [3] Playback Speed           : {val}x{tag}',
        rowTextColor: '  [4] Text Color               : {val}{tag}',
        rowSubtitleColor: '  [5] Subtitle Color           : {val}{tag}',
        rowVisColor: '  [6] Visualizer Color         : {val}{tag}',
        rowMouse: '  [7] Mouse Anim Sensitivity   : {val}x{tag}',
        rowHotkeys: '  [8] Keyboard Hotkeys         : {val}{tag}',
        settingsFooter: '\n  [1-8] Edit a setting   [A] Walk through all   [D] Reset all to Default   [Enter / B] Save & Continue',
        selectPrompt: 'Select: ',
        settingsSaved: 'Settings saved.',
        settingsUpdated: 'Updated.',
        settingsInvalid: 'Invalid selection. Enter 1-8, A, D, or press Enter.',
        promptLangTitle: '\nSelect UI Language:',
        promptLangAsk: 'Choice [1-5, D=Default, Enter=Keep {cur}]: ',
        promptLangInvalid: '  Invalid choice. Enter 1-5, D for Default, or press Enter to keep current.',
        promptOpacityTitle: '\nContainer Opacity (0 = fully transparent, 100 = solid):',
        promptOpacityAsk: 'Enter 0-100 [D=Default 45%, Enter=Keep {cur}%]: ',
        promptOpacityInvalid: '  Invalid number. Enter a value from 0 to 100, D for Default, or Enter to keep.',
        promptSpeedTitle: '\nSelect Playback Speed:',
        promptSpeedAsk: 'Choice [1-6, custom 0.25-2.0, D=Default, Enter=Keep {cur}x]: ',
        promptSpeedInvalid: '  Invalid speed. Enter 1-6, a number from 0.25 to 2.0, or D for Default.',
        promptTextColorTitle: '\nSelect Text Color:',
        promptSubtitleColorTitle: '\nSelect Default Subtitle Color:',
        promptVisColorTitle: '\nSelect Visualizer Color:',
        promptColorHint: '  Or enter custom hex (example: #FF66AA) or RGB (example: 255,102,170)',
        promptColorAsk: 'Choice [1-7, #hex, D=Default, Enter=Keep {cur}]: ',
        promptColorInvalid: '  Invalid color. Enter 1-7, a hex color like #FF66AA, D for Default, or Enter to keep.',
        promptMouseTitle: '\nSelect Mouse Animation Sensitivity:',
        promptMouseAsk: 'Choice [1-5, custom 0.1-3.0, D=Default, Enter=Keep {cur}x]: ',
        promptMouseInvalid: '  Invalid value. Enter 1-5, a number from 0.1 to 3.0, or D for Default.',
        hkHeader: '\n--- Keyboard Hotkeys (Local Browser Mode) ---',
        hkToggleRow: '  [T] Toggle Hotkeys : {state}',
        hkEnabled: 'ENABLED',
        hkDisabledUpper: 'DISABLED',
        hkFooter: '\n  [T] On/Off   [1-11] Rebind key   [D] Reset hotkeys to Default   [Enter / B] Back',
        hkToggled: '  Hotkeys {state}.',
        hkReset: '  All hotkeys reset to Default.',
        hkRebindAsk: 'New key for {label} [letter/number/Space/ArrowLeft/Right/Up/Down, D=Default, Enter=Cancel]: ',
        hkInvalidKey: '  Invalid key. Enter a single key (e.g. k), Space, or ArrowLeft/ArrowRight/ArrowUp/ArrowDown.',
        hkSwapped: '  Swapped: {label} -> {key}, {conflict} -> {prev}',
        hkUpdated: '  Updated: {label} -> {key}',
        hkInvalidSel: '  Invalid selection. Enter T, 1-11, D, or B.',
        mediaPartialNotice: '\nLocal media is partial ({summary}).',
        mediaFoundNotice: '\nFound Wallpaper Engine media at:\n  {found}',
        mediaOptCopy: '  [1] Copy / repair missing media files into this folder [Default]',
        mediaOptStream: '  [2] Stream directly from Wallpaper Engine folder (0 GB extra disk space)',
        mediaChoosePrompt: 'Choose [1 / 2] (Enter = 1): ',
        mediaChooseInvalid: '  Enter 1 or 2.',
        mediaNotFound: '\n[Notice] Could not auto-detect your subscribed Wallpaper Engine folder.',
        mediaPastePrompt: 'Paste your Wallpaper Engine wallpaper folder path (or press Enter to skip): ',
        mediaCopyOrPlacePrompt: 'Copy files here [1] or use in-place [2] (Enter = 1): ',
        mediaInvalidRoot: '  Could not find music/ inside that path. Try again or press Enter to skip.',
        mediaSyncStart: '\nSyncing all 5 media folders from:\n  {src}\ninto:\n  {dst}',
        mediaSyncDirLine: '  {dir}/: {copied} copied, {skipped} already present',
        mediaSyncSubLine: '  subtitle/*.srt: {copied} copied, {skipped} already present',
        mediaSyncDone: 'Media sync complete.',
        mediaSkipWarn: '  [Warn] Skipped "{name}": {err}',
        mediaIncompleteNotice: '[Notice] Media folders are incomplete and no subscribed Wallpaper Engine folder was detected.',
        mediaSubscribeHint: '         Subscribe on Steam Workshop in Wallpaper Engine or copy your media folders here.',
        regStdDone: 'Registered standard login startup shortcut: {path}',
        regHighDone: 'Registered HIGH PRIORITY pre-login startup task: {name}',
        regFallbackNotice: '[Notice] Admin prompt declined or unavailable; falling back to standard Startup shortcut.',
        uninstRemovedFile: 'Removed startup entry: {path}',
        uninstRemovedTask: 'Removed HIGH PRIORITY startup task: {name}',
        uninstTaskWarn: '[Warning] Could not remove startup task {name} (Admin permission required).',
        uninstDone: 'Startup service uninstalled and background server stopped.',
        srvOnline: '\nBackground server is ONLINE at {url}',
        srvBrowserApp: '  Browser app : chrome --app={url}',
        srvWeUrl: '  WE URL      : {url}  (Hide Desktop Icons for physical keyboard/hotkeys, or {url}?osk=1 for mouse OSK)',
        srvUninstallHint: '  Uninstall   : Run Run_SongPlayer.bat -> [4] before unsubscribing (also auto-cleans within 10s if unsubscribed).',
        srvPortInUse: '\n[Warning] Port {port} on {host} is already in use by another application.',
        srvAlreadyRunning: 'Already running in background at {url}',
        srvNotResponding: '\n[Warning] Background server did not respond yet on {url}'
    },
    ja: {
        langScreenHeader1: 'SongPlayer Wallpaper - Select Language / 言語選択',
        langScreenHeader2: '언어 선택 / 选择语言 / Pilih Bahasa',
        langExitOption: '  [0] 終了',
        langBackOption: '  [0] 戻る',
        langPromptExit: '選択 [1-5, 0=終了] (Enter = {current}): ',
        langPromptBack: '選択 [1-5, 0=戻る] (Enter = {current}): ',
        langScreenInvalid: '  無効な入力です。1-5、0、または Enter を入力してください。',
        defaultTag: ' [既定]',
        customColor: 'カスタム ({hex})',
        colorWhite: 'ホワイト',
        colorCyan: 'ソフトシアン',
        colorPink: 'サクラピンク',
        colorBlue: 'スカイブルー',
        colorGold: 'ウォームゴールド',
        colorGreen: 'ミントグリーン',
        colorLavender: 'ラベンダー',
        mouseSubtle: '0.50x (弱め)',
        mouseDefault: '1.00x (標準)',
        mouseMedium: '1.50x (中)',
        mouseStrong: '2.00x (強め)',
        mouseMax: '3.00x (最大)',
        hk_playPause: '再生 / 一時停止',
        hk_prevTrack: '前の曲',
        hk_nextTrack: '次の曲',
        hk_seekBack: '5秒戻る',
        hk_seekForward: '5秒進む',
        hk_volumeUp: '音量 +5%',
        hk_volumeDown: '音量 -5%',
        hk_mute: 'ミュート切替',
        hk_shuffle: 'シャッフル',
        hk_repeat: 'リピート',
        hk_subtitles: '字幕切替',
        menuTitle: '       SongPlayer Wallpaper - ローカルマネージャー',
        statusServer: '  サーバー状態   : {val}',
        statusOnline: '稼働中 ({url})',
        statusOffline: '停止中',
        statusStartup: '  自動起動設定   : {val}',
        startupHigh: '高優先度 (サインイン前起動)',
        startupStd: '標準 (スタートアップフォルダ)',
        startupNone: '未登録',
        statusMedia: '  ローカルメディア: {val}',
        statusNode: '  Node.js        : {val}',
        nodeOutdatedWarn: ' (旧版/サポート終了 — [5] で更新)',
        mediaComplete: '完了 ({count}/{total} フォルダ)',
        mediaNotCopied: '未コピー',
        mediaPartial: '一部のみ ({count}/{total}; 不足: {list})',
        mediaMissingCount: '{dir}({count}件不足)',
        menuOpt1: '  [1] インストール / サーバー起動＆設定',
        menuOpt2: '  [2] 設定のみ変更 (既定値オプションあり)',
        menuOpt3: '  [3] すべての設定を既定値に戻す',
        menuOpt4: '  [4] 自動起動を解除してサーバーを停止',
        menuOpt5: '  [5] Node.js LTS を更新（winget セキュリティパッチ）',
        nodeUpdStart: 'Windows winget で Node.js LTS の更新を確認中...',
        nodeUpdUpToDate: '  [OK] Node.js LTS はすでに最新版です。',
        nodeUpdDone: '  [OK] Node.js LTS を更新しました。',
        nodeUpdNoWinget: '  [!] winget が見つかりません。手動更新: https://nodejs.org/',
        nodeUpdFail: '  [!] Node.js の更新に失敗またはキャンセルされました（終了コード {code}）。',
        menuOptL: '  [L] 言語を変更',
        menuOpt0: '  [0] 終了',
        menuPrompt: '\n番号を選択 [1-4, L, 0] (Enter = 1): ',
        menuInvalid: '無効な選択です。1-4、L、または終了用の 0 を入力してください。',
        exiting: '\n終了します。',
        settingsSynced: '設定を更新しました。開いているプレーヤーに自動同期されます。',
        settingsSavedNeedStart: '設定を保存しました。[1] を選んでバックグラウンドサーバーを起動してください。',
        allReset: 'すべての設定を既定値に戻しました。',
        settingsHeader: '\n--- 現在のローカル設定 ---',
        hkDisabled: '無効',
        hkEnabledDefault: '有効 (Space, ,/., 矢印, M/S/R/C)',
        hkEnabledCustom: '有効 (カスタム)',
        rowLang: '  [1] UI 言語                  : {val}{tag}',
        rowOpacity: '  [2] コンテナ不透明度         : {val}%{tag}',
        rowSpeed: '  [3] 再生速度                 : {val}x{tag}',
        rowTextColor: '  [4] 文字色                   : {val}{tag}',
        rowSubtitleColor: '  [5] 字幕の色                 : {val}{tag}',
        rowVisColor: '  [6] ビジュアライザー色       : {val}{tag}',
        rowMouse: '  [7] マウスアニメ感度         : {val}x{tag}',
        rowHotkeys: '  [8] キーボードショートカット : {val}{tag}',
        settingsFooter: '\n  [1-8] 項目を編集   [A] すべて順番に設定   [D] すべて既定値に戻す   [Enter / B] 保存して続行',
        selectPrompt: '選択: ',
        settingsSaved: '設定を保存しました。',
        settingsUpdated: '更新しました。',
        settingsInvalid: '無効な選択です。1-8、A、D、または Enter を入力してください。',
        promptLangTitle: '\nUI 言語を選択:',
        promptLangAsk: '選択 [1-5, D=既定, Enter=維持 {cur}]: ',
        promptLangInvalid: '  無効な入力です。1-5、D (既定)、または Enter を入力してください。',
        promptOpacityTitle: '\nコンテナ不透明度 (0 = 完全透過, 100 = 不透明):',
        promptOpacityAsk: '0-100 を入力 [D=既定 45%, Enter=維持 {cur}%]: ',
        promptOpacityInvalid: '  無効な数値です。0〜100、D (既定)、または Enter を入力してください。',
        promptSpeedTitle: '\n再生速度を選択:',
        promptSpeedAsk: '選択 [1-6, 数値 0.25-2.0, D=既定, Enter=維持 {cur}x]: ',
        promptSpeedInvalid: '  無効な速度です。1-6、0.25〜2.0 の数値、または D を入力してください。',
        promptTextColorTitle: '\n文字色を選択:',
        promptSubtitleColorTitle: '\nデフォルト字幕色を選択:',
        promptVisColorTitle: '\nビジュアライザー色を選択:',
        promptColorHint: '  または HEX (#FF66AA) / RGB (255,102,170) を入力',
        promptColorAsk: '選択 [1-7, #hex, D=既定, Enter=維持 {cur}]: ',
        promptColorInvalid: '  無効な色です。1-7、#FF66AA のような HEX、D、または Enter を入力してください。',
        promptMouseTitle: '\nマウスアニメーション感度を選択:',
        promptMouseAsk: '選択 [1-5, 数値 0.1-3.0, D=既定, Enter=維持 {cur}x]: ',
        promptMouseInvalid: '  無効な値です。1-5、0.1〜3.0 の数値、または D を入力してください。',
        hkHeader: '\n--- キーボードショートカット (ローカルブラウザモード) ---',
        hkToggleRow: '  [T] ショートカット切替 : {state}',
        hkEnabled: '有効',
        hkDisabledUpper: '無効',
        hkFooter: '\n  [T] 有効/無効   [1-11] キー変更   [D] 既定値に戻す   [Enter / B] 戻る',
        hkToggled: '  ショートカットを {state} にしました。',
        hkReset: '  すべてのショートカットを既定値に戻しました。',
        hkRebindAsk: '{label} の新しいキー [英数字/Space/ArrowLeft/Right/Up/Down, D=既定, Enter=取消]: ',
        hkInvalidKey: '  無効なキーです。1文字 (例: k)、Space、または ArrowLeft/Right/Up/Down を入力してください。',
        hkSwapped: '  入れ替えました: {label} -> {key}, {conflict} -> {prev}',
        hkUpdated: '  更新しました: {label} -> {key}',
        hkInvalidSel: '  無効な選択です。T、1-11、D、または B を入力してください。',
        mediaPartialNotice: '\nローカルメディアが不完全です ({summary})。',
        mediaFoundNotice: '\nWallpaper Engine メディアが見つかりました:\n  {found}',
        mediaOptCopy: '  [1] 不足しているメディアファイルをこのフォルダへコピー / 修復 [既定]',
        mediaOptStream: '  [2] Wallpaper Engine フォルダから直接ストリーミング (追加容量 0 GB)',
        mediaChoosePrompt: '選択 [1 / 2] (Enter = 1): ',
        mediaChooseInvalid: '  1 または 2 を入力してください。',
        mediaNotFound: '\n[通知] サブスクライブ済みの Wallpaper Engine フォルダを自動検出できませんでした。',
        mediaPastePrompt: 'Wallpaper Engine の壁紙フォルダパスを貼り付け (Enter でスキップ): ',
        mediaCopyOrPlacePrompt: 'ここへコピー [1] またはそのまま使用 [2] (Enter = 1): ',
        mediaInvalidRoot: '  そのパス内に music/ が見つかりません。再試行するか Enter でスキップしてください。',
        mediaSyncStart: '\n5つのメディアフォルダを同期中:\n  {src}\n->\n  {dst}',
        mediaSyncDirLine: '  {dir}/: {copied} 件コピー, {skipped} 件既存',
        mediaSyncSubLine: '  subtitle/*.srt: {copied} 件コピー, {skipped} 件既存',
        mediaSyncDone: 'メディア同期が完了しました。',
        mediaSkipWarn: '  [警告] "{name}" をスキップ: {err}',
        mediaIncompleteNotice: '[通知] メディアフォルダが不完全で、Wallpaper Engine フォルダも検出されませんでした。',
        mediaSubscribeHint: '         Wallpaper Engine でサブスクライブするか、メディアフォルダをここへコピーしてください。',
        regStdDone: '標準のスタートアップショートカットを登録しました: {path}',
        regHighDone: '高優先度のサインイン前起動タスクを登録しました: {name}',
        regFallbackNotice: '[通知] 管理者権限が拒否または利用不可のため、標準スタートアップへ切り替えました。',
        uninstRemovedFile: '自動起動エントリを削除しました: {path}',
        uninstRemovedTask: '高優先度起動タスクを削除しました: {name}',
        uninstTaskWarn: '[警告] 起動タスク {name} を削除できませんでした (管理者権限が必要です)。',
        uninstDone: '自動起動サービスを解除し、バックグラウンドサーバーを停止しました。',
        srvOnline: '\nバックグラウンドサーバーが起動しました: {url}',
        srvBrowserApp: '  ブラウザアプリ : chrome --app={url}',
        srvWeUrl: '  WE 用 URL      : {url}  (物理キーボードはデスクトップアイコン非表示、OSK は {url}?osk=1)',
        srvUninstallHint: '  解除方法       : 登録解除前に Run_SongPlayer.bat -> [4] を実行 (未登録時は10秒以内に自動停止)。',
        srvPortInUse: '\n[警告] {host} のポート {port} は別のアプリで使用中です。',
        srvAlreadyRunning: 'すでにバックグラウンドで稼働中です: {url}',
        srvNotResponding: '\n[警告] バックグラウンドサーバーがまだ応答していません: {url}'
    },
    ko: {
        langScreenHeader1: 'SongPlayer Wallpaper - Select Language / 言語選択',
        langScreenHeader2: '언어 선택 / 选择语言 / Pilih Bahasa',
        langExitOption: '  [0] 종료',
        langBackOption: '  [0] 뒤로',
        langPromptExit: '선택 [1-5, 0=종료] (Enter = {current}): ',
        langPromptBack: '선택 [1-5, 0=뒤로] (Enter = {current}): ',
        langScreenInvalid: '  잘못된 입력입니다. 1-5, 0 또는 Enter를 입력하세요.',
        defaultTag: ' [기본값]',
        customColor: '사용자 지정 ({hex})',
        colorWhite: '화이트',
        colorCyan: '소프트 시안',
        colorPink: '사쿠라 핑크',
        colorBlue: '스카이 블루',
        colorGold: '웜 골드',
        colorGreen: '민트 그린',
        colorLavender: '라벤더',
        mouseSubtle: '0.50x (약하게)',
        mouseDefault: '1.00x (기본)',
        mouseMedium: '1.50x (보통)',
        mouseStrong: '2.00x (강하게)',
        mouseMax: '3.00x (최대)',
        hk_playPause: '재생 / 일시정지',
        hk_prevTrack: '이전 곡',
        hk_nextTrack: '다음 곡',
        hk_seekBack: '5초 뒤로',
        hk_seekForward: '5초 앞으로',
        hk_volumeUp: '볼륨 +5%',
        hk_volumeDown: '볼륨 -5%',
        hk_mute: '음소거 전환',
        hk_shuffle: '셔플',
        hk_repeat: '반복',
        hk_subtitles: '자막 전환',
        menuTitle: '       SongPlayer Wallpaper - 로컬 관리자',
        statusServer: '  서버 상태      : {val}',
        statusOnline: '실행 중 ({url})',
        statusOffline: '오프라인',
        statusStartup: '  로그인 자동시작 : {val}',
        startupHigh: '높은 우선순위 (로그인 전 시작)',
        startupStd: '표준 (시작프로그램 폴더)',
        startupNone: '설치되지 않음',
        statusMedia: '  로컬 미디어    : {val}',
        statusNode: '  Node.js        : {val}',
        nodeOutdatedWarn: ' (구버전/지원종료 — [5]로 보안 패치)',
        mediaComplete: '완료 ({count}/{total} 폴더)',
        mediaNotCopied: '아직 복사 안 됨',
        mediaPartial: '일부 ({count}/{total}; 누락: {list})',
        mediaMissingCount: '{dir}({count}개 누락)',
        menuOpt1: '  [1] 서버 설치 / 시작 및 설정 구성',
        menuOpt2: '  [2] 설정만 구성 (기본값 옵션 포함)',
        menuOpt3: '  [3] 모든 설정을 기본값으로 초기화',
        menuOpt4: '  [4] 로그인 자동시작 제거 및 서버 중지',
        menuOpt5: '  [5] Node.js LTS 업데이트 (winget 보안 패치)',
        nodeUpdStart: 'Windows winget으로 Node.js LTS 업데이트 확인 중...',
        nodeUpdUpToDate: '  [OK] Node.js LTS가 이미 최신 버전입니다.',
        nodeUpdDone: '  [OK] Node.js LTS 업데이트 완료.',
        nodeUpdNoWinget: '  [!] winget을 찾을 수 없습니다. 수동 업데이트: https://nodejs.org/',
        nodeUpdFail: '  [!] Node.js 업데이트 실패 또는 취소됨 (코드 {code}).',
        menuOptL: '  [L] 언어 변경',
        menuOpt0: '  [0] 종료',
        menuPrompt: '\n옵션 선택 [1-4, L, 0] (Enter = 1): ',
        menuInvalid: '잘못된 선택입니다. 1-4, L 또는 종료(0)를 입력하세요.',
        exiting: '\n종료합니다.',
        settingsSynced: '설정이 업데이트되었습니다 — 열려 있는 플레이어에 자동 동기화됩니다.',
        settingsSavedNeedStart: '설정이 저장되었습니다. 백그라운드 서버를 시작하려면 [1]을 선택하세요.',
        allReset: '모든 설정이 기본값으로 초기화되었습니다.',
        settingsHeader: '\n--- 현재 로컬 설정 ---',
        hkDisabled: '비활성화',
        hkEnabledDefault: '활성화 (Space, ,/., 방향키, M/S/R/C)',
        hkEnabledCustom: '활성화 (사용자 지정)',
        rowLang: '  [1] UI 언어                  : {val}{tag}',
        rowOpacity: '  [2] 컨테이너 불투명도        : {val}%{tag}',
        rowSpeed: '  [3] 재생 속도                : {val}x{tag}',
        rowTextColor: '  [4] 텍스트 색상              : {val}{tag}',
        rowSubtitleColor: '  [5] 자막 색상                : {val}{tag}',
        rowVisColor: '  [6] 비주얼라이저 색상        : {val}{tag}',
        rowMouse: '  [7] 마우스 애니메이션 감도   : {val}x{tag}',
        rowHotkeys: '  [8] 키보드 단축키            : {val}{tag}',
        settingsFooter: '\n  [1-8] 항목 편집   [A] 전체 순서대로 설정   [D] 모두 기본값으로   [Enter / B] 저장 후 계속',
        selectPrompt: '선택: ',
        settingsSaved: '설정이 저장되었습니다.',
        settingsUpdated: '업데이트되었습니다.',
        settingsInvalid: '잘못된 선택입니다. 1-8, A, D 또는 Enter를 입력하세요.',
        promptLangTitle: '\nUI 언어 선택:',
        promptLangAsk: '선택 [1-5, D=기본값, Enter=유지 {cur}]: ',
        promptLangInvalid: '  잘못된 입력입니다. 1-5, D(기본값) 또는 Enter를 입력하세요.',
        promptOpacityTitle: '\n컨테이너 불투명도 (0 = 완전 투명, 100 = 불투명):',
        promptOpacityAsk: '0-100 입력 [D=기본값 45%, Enter=유지 {cur}%]: ',
        promptOpacityInvalid: '  잘못된 숫자입니다. 0~100, D(기본값) 또는 Enter를 입력하세요.',
        promptSpeedTitle: '\n재생 속도 선택:',
        promptSpeedAsk: '선택 [1-6, 직접 입력 0.25-2.0, D=기본값, Enter=유지 {cur}x]: ',
        promptSpeedInvalid: '  잘못된 속도입니다. 1-6, 0.25~2.0 숫자 또는 D를 입력하세요.',
        promptTextColorTitle: '\n텍스트 색상 선택:',
        promptSubtitleColorTitle: '\n기본 자막 색상 선택:',
        promptVisColorTitle: '\n비주얼라이저 색상 선택:',
        promptColorHint: '  또는 HEX (#FF66AA) / RGB (255,102,170) 입력',
        promptColorAsk: '선택 [1-7, #hex, D=기본값, Enter=유지 {cur}]: ',
        promptColorInvalid: '  잘못된 색상입니다. 1-7, #FF66AA 같은 HEX, D 또는 Enter를 입력하세요.',
        promptMouseTitle: '\n마우스 애니메이션 감도 선택:',
        promptMouseAsk: '선택 [1-5, 직접 입력 0.1-3.0, D=기본값, Enter=유지 {cur}x]: ',
        promptMouseInvalid: '  잘못된 값입니다. 1-5, 0.1~3.0 숫자 또는 D를 입력하세요.',
        hkHeader: '\n--- 키보드 단축키 (로컬 브라우저 모드) ---',
        hkToggleRow: '  [T] 단축키 켜기/끄기 : {state}',
        hkEnabled: '활성화',
        hkDisabledUpper: '비활성화',
        hkFooter: '\n  [T] 켜기/끄기   [1-11] 키 변경   [D] 기본값 초기화   [Enter / B] 뒤로',
        hkToggled: '  단축키가 {state} 상태로 변경되었습니다.',
        hkReset: '  모든 단축키가 기본값으로 초기화되었습니다.',
        hkRebindAsk: '{label} 새 키 [문자/숫자/Space/ArrowLeft/Right/Up/Down, D=기본값, Enter=취소]: ',
        hkInvalidKey: '  잘못된 키입니다. 단일 키(예: k), Space 또는 ArrowLeft/Right/Up/Down을 입력하세요.',
        hkSwapped: '  교체됨: {label} -> {key}, {conflict} -> {prev}',
        hkUpdated: '  업데이트됨: {label} -> {key}',
        hkInvalidSel: '  잘못된 선택입니다. T, 1-11, D 또는 B를 입력하세요.',
        mediaPartialNotice: '\n로컬 미디어가 일부만 있습니다 ({summary}).',
        mediaFoundNotice: '\nWallpaper Engine 미디어를 찾았습니다:\n  {found}',
        mediaOptCopy: '  [1] 누락된 미디어 파일을 이 폴더로 복사 / 복구 [기본값]',
        mediaOptStream: '  [2] Wallpaper Engine 폴더에서 직접 스트리밍 (추가 디스크 사용 0 GB)',
        mediaChoosePrompt: '선택 [1 / 2] (Enter = 1): ',
        mediaChooseInvalid: '  1 또는 2를 입력하세요.',
        mediaNotFound: '\n[알림] 구독 중인 Wallpaper Engine 폴더를 자동으로 찾지 못했습니다.',
        mediaPastePrompt: 'Wallpaper Engine 배경화면 폴더 경로 붙여넣기 (Enter로 건너뛰기): ',
        mediaCopyOrPlacePrompt: '여기로 복사 [1] 또는 현재 위치 사용 [2] (Enter = 1): ',
        mediaInvalidRoot: '  해당 경로에서 music/ 폴더를 찾을 수 없습니다. 다시 시도하거나 Enter로 건너뛰세요.',
        mediaSyncStart: '\n5개 미디어 폴더 동기화 중:\n  {src}\n->\n  {dst}',
        mediaSyncDirLine: '  {dir}/: {copied}개 복사됨, {skipped}개 이미 있음',
        mediaSyncSubLine: '  subtitle/*.srt: {copied}개 복사됨, {skipped}개 이미 있음',
        mediaSyncDone: '미디어 동기화 완료.',
        mediaSkipWarn: '  [경고] "{name}" 건너뜀: {err}',
        mediaIncompleteNotice: '[알림] 미디어 폴더가 불완전하며 구독 중인 Wallpaper Engine 폴더를 찾지 못했습니다.',
        mediaSubscribeHint: '         Wallpaper Engine에서 구독하거나 미디어 폴더를 이 위치에 복사하세요.',
        regStdDone: '표준 로그인 시작프로그램 바로가기를 등록했습니다: {path}',
        regHighDone: '높은 우선순위 로그인 전 시작 작업을 등록했습니다: {name}',
        regFallbackNotice: '[알림] 관리자 권한이 거부되었거나 사용할 수 없어 표준 시작프로그램으로 대체합니다.',
        uninstRemovedFile: '자동시작 항목을 제거했습니다: {path}',
        uninstRemovedTask: '높은 우선순위 시작 작업을 제거했습니다: {name}',
        uninstTaskWarn: '[경고] 시작 작업 {name}을(를) 제거할 수 없습니다 (관리자 권한 필요).',
        uninstDone: '자동시작 서비스가 제거되었고 백그라운드 서버가 중지되었습니다.',
        srvOnline: '\n백그라운드 서버가 실행 중입니다: {url}',
        srvBrowserApp: '  브라우저 앱 : chrome --app={url}',
        srvWeUrl: '  WE URL      : {url}  (물리 키보드는 바탕화면 아이콘 숨기기, 마우스 OSK는 {url}?osk=1)',
        srvUninstallHint: '  제거 방법   : 구독 해제 전 Run_SongPlayer.bat -> [4] 실행 (구독 해제 시 10초 내 자동 정리).',
        srvPortInUse: '\n[경고] {host}의 포트 {port}이(가) 이미 다른 프로그램에서 사용 중입니다.',
        srvAlreadyRunning: '이미 백그라운드에서 실행 중입니다: {url}',
        srvNotResponding: '\n[경고] 백그라운드 서버가 아직 응답하지 않습니다: {url}'
    },
    zh: {
        langScreenHeader1: 'SongPlayer Wallpaper - Select Language / 言語選択',
        langScreenHeader2: '언어 선택 / 选择语言 / Pilih Bahasa',
        langExitOption: '  [0] 退出',
        langBackOption: '  [0] 返回',
        langPromptExit: '选择 [1-5, 0=退出] (Enter = {current}): ',
        langPromptBack: '选择 [1-5, 0=返回] (Enter = {current}): ',
        langScreenInvalid: '  无效选择，请输入 1-5、0 或按 Enter。',
        defaultTag: ' [默认]',
        customColor: '自定义 ({hex})',
        colorWhite: '纯白',
        colorCyan: '柔青',
        colorPink: '樱花粉',
        colorBlue: '天蓝',
        colorGold: '暖金',
        colorGreen: '薄荷绿',
        colorLavender: '薰衣草紫',
        mouseSubtle: '0.50x (微弱)',
        mouseDefault: '1.00x (默认)',
        mouseMedium: '1.50x (中等)',
        mouseStrong: '2.00x (较强)',
        mouseMax: '3.00x (最大)',
        hk_playPause: '播放 / 暂停',
        hk_prevTrack: '上一首',
        hk_nextTrack: '下一首',
        hk_seekBack: '快退 5 秒',
        hk_seekForward: '快进 5 秒',
        hk_volumeUp: '音量 +5%',
        hk_volumeDown: '音量 -5%',
        hk_mute: '静音切换',
        hk_shuffle: '随机播放',
        hk_repeat: '循环模式',
        hk_subtitles: '字幕开关',
        menuTitle: '       SongPlayer Wallpaper - 本地管理器',
        statusServer: '  服务器状态     : {val}',
        statusOnline: '在线 ({url})',
        statusOffline: '离线',
        statusStartup: '  开机自启       : {val}',
        startupHigh: '高优先级 (登录前启动)',
        startupStd: '标准 (启动文件夹)',
        startupNone: '未安装',
        statusMedia: '  本地媒体       : {val}',
        statusNode: '  Node.js        : {val}',
        nodeOutdatedWarn: ' (旧版本/已停止支持 — 按 [5] 更新)',
        mediaComplete: '完整 ({count}/{total} 个文件夹)',
        mediaNotCopied: '尚未复制',
        mediaPartial: '部分 ({count}/{total}; 缺少: {list})',
        mediaMissingCount: '{dir}(缺 {count} 项)',
        menuOpt1: '  [1] 安装 / 启动服务器并配置设置',
        menuOpt2: '  [2] 仅配置设置 (含默认选项)',
        menuOpt3: '  [3] 重置所有设置为默认',
        menuOpt4: '  [4] 卸载开机自启并停止服务器',
        menuOpt5: '  [5] 更新 Node.js LTS（通过 winget 安装安全补丁）',
        nodeUpdStart: '正在通过 Windows winget 检查/更新 Node.js LTS...',
        nodeUpdUpToDate: '  [OK] Node.js LTS 已是最新版本。',
        nodeUpdDone: '  [OK] Node.js LTS 更新完成。',
        nodeUpdNoWinget: '  [!] 未找到 winget，请手动更新：https://nodejs.org/',
        nodeUpdFail: '  [!] Node.js 更新失败或已取消（退出码 {code}）。',
        menuOptL: '  [L] 切换语言',
        menuOpt0: '  [0] 退出',
        menuPrompt: '\n请选择 [1-4, L, 0] (Enter = 1): ',
        menuInvalid: '无效选择，请输入 1-4、L 或输入 0 退出。',
        exiting: '\n正在退出。',
        settingsSynced: '设置已更新 — 已打开/聚焦的播放器将自动同步。',
        settingsSavedNeedStart: '设置已保存。请选择 [1] 启动后台服务器。',
        allReset: '所有设置已重置为默认值。',
        settingsHeader: '\n--- 当前本地设置 ---',
        hkDisabled: '已禁用',
        hkEnabledDefault: '已启用 (Space, ,/., 方向键, M/S/R/C)',
        hkEnabledCustom: '已启用 (自定义)',
        rowLang: '  [1] 界面语言                 : {val}{tag}',
        rowOpacity: '  [2] 容器不透明度             : {val}%{tag}',
        rowSpeed: '  [3] 播放速度                 : {val}x{tag}',
        rowTextColor: '  [4] 文字颜色                 : {val}{tag}',
        rowSubtitleColor: '  [5] 字幕颜色                 : {val}{tag}',
        rowVisColor: '  [6] 频谱颜色                 : {val}{tag}',
        rowMouse: '  [7] 鼠标动画灵敏度           : {val}x{tag}',
        rowHotkeys: '  [8] 键盘快捷键               : {val}{tag}',
        settingsFooter: '\n  [1-8] 修改设置   [A] 逐项配置   [D] 全部恢复默认   [Enter / B] 保存并继续',
        selectPrompt: '选择: ',
        settingsSaved: '设置已保存。',
        settingsUpdated: '已更新。',
        settingsInvalid: '无效选择，请输入 1-8、A、D 或按 Enter。',
        promptLangTitle: '\n选择界面语言:',
        promptLangAsk: '选择 [1-5, D=默认, Enter=保持 {cur}]: ',
        promptLangInvalid: '  无效选择，请输入 1-5、D (默认) 或按 Enter 保持当前设置。',
        promptOpacityTitle: '\n容器不透明度 (0 = 完全透明, 100 = 不透明):',
        promptOpacityAsk: '输入 0-100 [D=默认 45%, Enter=保持 {cur}%]: ',
        promptOpacityInvalid: '  无效数字，请输入 0 到 100、D (默认) 或按 Enter 保持当前值。',
        promptSpeedTitle: '\n选择播放速度:',
        promptSpeedAsk: '选择 [1-6, 自定义 0.25-2.0, D=默认, Enter=保持 {cur}x]: ',
        promptSpeedInvalid: '  无效速度，请输入 1-6、0.25 到 2.0 的数字或 D。',
        promptTextColorTitle: '\n选择文字颜色:',
        promptSubtitleColorTitle: '\n选择默认字幕颜色:',
        promptVisColorTitle: '\n选择频谱颜色:',
        promptColorHint: '  或输入自定义十六进制 (如 #FF66AA) 或 RGB (如 255,102,170)',
        promptColorAsk: '选择 [1-7, #hex, D=默认, Enter=保持 {cur}]: ',
        promptColorInvalid: '  无效颜色，请输入 1-7、#FF66AA 等颜色值、D 或按 Enter。',
        promptMouseTitle: '\n选择鼠标动画灵敏度:',
        promptMouseAsk: '选择 [1-5, 自定义 0.1-3.0, D=默认, Enter=保持 {cur}x]: ',
        promptMouseInvalid: '  无效值，请输入 1-5、0.1 到 3.0 的数字或 D。',
        hkHeader: '\n--- 键盘快捷键 (本地浏览器模式) ---',
        hkToggleRow: '  [T] 快捷键开关 : {state}',
        hkEnabled: '已启用',
        hkDisabledUpper: '已禁用',
        hkFooter: '\n  [T] 开/关   [1-11] 重绑按键   [D] 恢复默认   [Enter / B] 返回',
        hkToggled: '  快捷键已{state}。',
        hkReset: '  所有快捷键已重置为默认。',
        hkRebindAsk: '{label} 的新按键 [字母/数字/Space/ArrowLeft/Right/Up/Down, D=默认, Enter=取消]: ',
        hkInvalidKey: '  无效按键，请输入单个按键 (如 k)、Space 或 ArrowLeft/Right/Up/Down。',
        hkSwapped: '  已交换: {label} -> {key}, {conflict} -> {prev}',
        hkUpdated: '  已更新: {label} -> {key}',
        hkInvalidSel: '  无效选择，请输入 T、1-11、D 或 B。',
        mediaPartialNotice: '\n本地媒体不完整 ({summary})。',
        mediaFoundNotice: '\n已检测到 Wallpaper Engine 媒体目录:\n  {found}',
        mediaOptCopy: '  [1] 复制 / 修复缺失的媒体文件到此目录 [默认]',
        mediaOptStream: '  [2] 直接从 Wallpaper Engine 目录串流 (不占用额外 0 GB 空间)',
        mediaChoosePrompt: '选择 [1 / 2] (Enter = 1): ',
        mediaChooseInvalid: '  请输入 1 或 2。',
        mediaNotFound: '\n[提示] 未能自动检测到已订阅的 Wallpaper Engine 目录。',
        mediaPastePrompt: '粘贴 Wallpaper Engine 壁纸目录路径 (按 Enter 跳过): ',
        mediaCopyOrPlacePrompt: '复制到此处 [1] 或原地使用 [2] (Enter = 1): ',
        mediaInvalidRoot: '  该路径下未找到 music/ 文件夹，请重试或按 Enter 跳过。',
        mediaSyncStart: '\n正在同步全部 5 个媒体文件夹:\n  {src}\n到:\n  {dst}',
        mediaSyncDirLine: '  {dir}/: 已复制 {copied} 项, 已存在 {skipped} 项',
        mediaSyncSubLine: '  subtitle/*.srt: 已复制 {copied} 项, 已存在 {skipped} 项',
        mediaSyncDone: '媒体同步完成。',
        mediaSkipWarn: '  [警告] 已跳过 "{name}": {err}',
        mediaIncompleteNotice: '[提示] 媒体文件夹不完整，且未检测到已订阅的 Wallpaper Engine 目录。',
        mediaSubscribeHint: '         请在 Wallpaper Engine 中订阅，或将媒体文件夹复制到此处。',
        regStdDone: '已注册标准登录启动快捷方式: {path}',
        regHighDone: '已注册高优先级登录前启动任务: {name}',
        regFallbackNotice: '[提示] 管理员权限被拒绝或不可用，已回退到标准启动快捷方式。',
        uninstRemovedFile: '已移除启动项: {path}',
        uninstRemovedTask: '已移除高优先级启动任务: {name}',
        uninstTaskWarn: '[警告] 无法移除启动任务 {name} (需要管理员权限)。',
        uninstDone: '已卸载开机自启服务并停止后台服务器。',
        srvOnline: '\n后台服务器已在线: {url}',
        srvBrowserApp: '  浏览器应用 : chrome --app={url}',
        srvWeUrl: '  WE 网址    : {url}  (隐藏桌面图标可用物理键盘，鼠标键盘用 {url}?osk=1)',
        srvUninstallHint: '  卸载提示   : 取消订阅前运行 Run_SongPlayer.bat -> [4] (取消订阅后 10 秒内也会自动清理)。',
        srvPortInUse: '\n[警告] {host} 的端口 {port} 已被其他应用占用。',
        srvAlreadyRunning: '后台服务器已在运行: {url}',
        srvNotResponding: '\n[警告] 后台服务器暂未响应: {url}'
    },
    id: {
        langScreenHeader1: 'SongPlayer Wallpaper - Select Language / 言語選択',
        langScreenHeader2: '언어 선택 / 选择语言 / Pilih Bahasa',
        langExitOption: '  [0] Keluar',
        langBackOption: '  [0] Kembali',
        langPromptExit: 'Pilihan [1-5, 0=Keluar] (Enter = {current}): ',
        langPromptBack: 'Pilihan [1-5, 0=Kembali] (Enter = {current}): ',
        langScreenInvalid: '  Pilihan tidak valid. Masukkan 1-5, 0, atau tekan Enter.',
        defaultTag: ' [Default]',
        customColor: 'Kustom ({hex})',
        colorWhite: 'Putih',
        colorCyan: 'Sian Lembut',
        colorPink: 'Merah Muda Sakura',
        colorBlue: 'Biru Langit',
        colorGold: 'Emas Hangat',
        colorGreen: 'Hijau Mint',
        colorLavender: 'Lavender',
        mouseSubtle: '0.50x (Halus)',
        mouseDefault: '1.00x (Default)',
        mouseMedium: '1.50x (Sedang)',
        mouseStrong: '2.00x (Kuat)',
        mouseMax: '3.00x (Maks)',
        hk_playPause: 'Putar / Jeda',
        hk_prevTrack: 'Lagu Sebelumnya',
        hk_nextTrack: 'Lagu Berikutnya',
        hk_seekBack: 'Mundur 5 dtk',
        hk_seekForward: 'Maju 5 dtk',
        hk_volumeUp: 'Volume +5%',
        hk_volumeDown: 'Volume -5%',
        hk_mute: 'Bisu / Bunyikan',
        hk_shuffle: 'Acak',
        hk_repeat: 'Ulangi',
        hk_subtitles: 'Subtitel',
        menuTitle: '       SongPlayer Wallpaper - Pengelola Lokal',
        statusServer: '  Status Server  : {val}',
        statusOnline: 'ONLINE ({url})',
        statusOffline: 'OFFLINE',
        statusStartup: '  Startup Login  : {val}',
        startupHigh: 'PRIORITAS TINGGI (Pra-Login)',
        startupStd: 'STANDAR (Folder Startup)',
        startupNone: 'BELUM TERPASANG',
        statusMedia: '  Media Lokal    : {val}',
        statusNode: '  Node.js        : {val}',
        nodeOutdatedWarn: ' (usang/EOL — tekan [5] untuk patch)',
        mediaComplete: 'LENGKAP ({count}/{total} folder)',
        mediaNotCopied: 'BELUM DISALIN',
        mediaPartial: 'SEBAGIAN ({count}/{total}; kurang: {list})',
        mediaMissingCount: '{dir}({count} kurang)',
        menuOpt1: '  [1] Pasang / Jalankan Server & Atur Setelan',
        menuOpt2: '  [2] Atur Setelan Saja (dengan opsi Default)',
        menuOpt3: '  [3] Reset Semua Setelan ke Default',
        menuOpt4: '  [4] Hapus Startup Login & Hentikan Server',
        menuOpt5: '  [5] Perbarui Node.js LTS (Patch Keamanan via winget)',
        nodeUpdStart: 'Memeriksa/memperbarui Node.js LTS via Windows winget...',
        nodeUpdUpToDate: '  [OK] Node.js LTS sudah versi terbaru.',
        nodeUpdDone: '  [OK] Node.js LTS diperbarui.',
        nodeUpdNoWinget: '  [!] winget tidak ditemukan. Perbarui manual: https://nodejs.org/',
        nodeUpdFail: '  [!] Pembaruan Node.js gagal atau dibatalkan (kode {code}).',
        menuOptL: '  [L] Ganti Bahasa',
        menuOpt0: '  [0] Keluar',
        menuPrompt: '\nPilih opsi [1-4, L, 0] (Enter = 1): ',
        menuInvalid: 'Pilihan tidak valid. Masukkan 1-4, L, atau 0 untuk keluar.',
        exiting: '\nKeluar.',
        settingsSynced: 'Setelan diperbarui — pemutar yang terbuka akan sinkron otomatis.',
        settingsSavedNeedStart: 'Setelan disimpan. Pilih [1] untuk menjalankan server latar belakang.',
        allReset: 'Semua setelan dikembalikan ke Default.',
        settingsHeader: '\n--- Setelan Lokal Saat Ini ---',
        hkDisabled: 'Nonaktif',
        hkEnabledDefault: 'Aktif (Space, ,/., Panah, M/S/R/C)',
        hkEnabledCustom: 'Aktif (Kustom)',
        rowLang: '  [1] Bahasa Antarmuka         : {val}{tag}',
        rowOpacity: '  [2] Opasitas Kontainer       : {val}%{tag}',
        rowSpeed: '  [3] Kecepatan Putar          : {val}x{tag}',
        rowTextColor: '  [4] Warna Teks               : {val}{tag}',
        rowSubtitleColor: '  [5] Warna Subtitel           : {val}{tag}',
        rowVisColor: '  [6] Warna Visualizer         : {val}{tag}',
        rowMouse: '  [7] Sensitivitas Gerak Mouse : {val}x{tag}',
        rowHotkeys: '  [8] Pintasan Keyboard        : {val}{tag}',
        settingsFooter: '\n  [1-8] Ubah setelan   [A] Atur semua   [D] Reset semua ke Default   [Enter / B] Simpan & Lanjut',
        selectPrompt: 'Pilih: ',
        settingsSaved: 'Setelan disimpan.',
        settingsUpdated: 'Diperbarui.',
        settingsInvalid: 'Pilihan tidak valid. Masukkan 1-8, A, D, atau tekan Enter.',
        promptLangTitle: '\nPilih Bahasa Antarmuka:',
        promptLangAsk: 'Pilihan [1-5, D=Default, Enter=Pertahankan {cur}]: ',
        promptLangInvalid: '  Pilihan tidak valid. Masukkan 1-5, D untuk Default, atau Enter.',
        promptOpacityTitle: '\nOpasitas Kontainer (0 = transparan penuh, 100 = solid):',
        promptOpacityAsk: 'Masukkan 0-100 [D=Default 45%, Enter=Pertahankan {cur}%]: ',
        promptOpacityInvalid: '  Angka tidak valid. Masukkan 0-100, D untuk Default, atau Enter.',
        promptSpeedTitle: '\nPilih Kecepatan Putar:',
        promptSpeedAsk: 'Pilihan [1-6, kustom 0.25-2.0, D=Default, Enter=Pertahankan {cur}x]: ',
        promptSpeedInvalid: '  Kecepatan tidak valid. Masukkan 1-6, angka 0.25-2.0, atau D.',
        promptTextColorTitle: '\nPilih Warna Teks:',
        promptSubtitleColorTitle: '\nPilih Warna Subtitel Bawaan:',
        promptVisColorTitle: '\nPilih Warna Visualizer:',
        promptColorHint: '  Atau masukkan hex kustom (contoh: #FF66AA) atau RGB (contoh: 255,102,170)',
        promptColorAsk: 'Pilihan [1-7, #hex, D=Default, Enter=Pertahankan {cur}]: ',
        promptColorInvalid: '  Warna tidak valid. Masukkan 1-7, hex seperti #FF66AA, D, atau Enter.',
        promptMouseTitle: '\nPilih Sensitivitas Animasi Mouse:',
        promptMouseAsk: 'Pilihan [1-5, kustom 0.1-3.0, D=Default, Enter=Pertahankan {cur}x]: ',
        promptMouseInvalid: '  Nilai tidak valid. Masukkan 1-5, angka 0.1-3.0, atau D.',
        hkHeader: '\n--- Pintasan Keyboard (Mode Browser Lokal) ---',
        hkToggleRow: '  [T] Aktif/Nonaktifkan Pintasan : {state}',
        hkEnabled: 'AKTIF',
        hkDisabledUpper: 'NONAKTIF',
        hkFooter: '\n  [T] Hidup/Mati   [1-11] Ubah tombol   [D] Reset pintasan ke Default   [Enter / B] Kembali',
        hkToggled: '  Pintasan {state}.',
        hkReset: '  Semua pintasan dikembalikan ke Default.',
        hkRebindAsk: 'Tombol baru untuk {label} [huruf/angka/Space/ArrowLeft/Right/Up/Down, D=Default, Enter=Batal]: ',
        hkInvalidKey: '  Tombol tidak valid. Masukkan satu tombol (mis. k), Space, atau ArrowLeft/Right/Up/Down.',
        hkSwapped: '  Ditukar: {label} -> {key}, {conflict} -> {prev}',
        hkUpdated: '  Diperbarui: {label} -> {key}',
        hkInvalidSel: '  Pilihan tidak valid. Masukkan T, 1-11, D, atau B.',
        mediaPartialNotice: '\nMedia lokal belum lengkap ({summary}).',
        mediaFoundNotice: '\nMedia Wallpaper Engine ditemukan di:\n  {found}',
        mediaOptCopy: '  [1] Salin / perbaiki file media yang kurang ke folder ini [Default]',
        mediaOptStream: '  [2] Stream langsung dari folder Wallpaper Engine (0 GB ruang disk tambahan)',
        mediaChoosePrompt: 'Pilih [1 / 2] (Enter = 1): ',
        mediaChooseInvalid: '  Masukkan 1 atau 2.',
        mediaNotFound: '\n[Info] Tidak dapat mendeteksi folder Wallpaper Engine secara otomatis.',
        mediaPastePrompt: 'Tempel path folder wallpaper Wallpaper Engine Anda (atau tekan Enter untuk lewati): ',
        mediaCopyOrPlacePrompt: 'Salin ke sini [1] atau gunakan langsung [2] (Enter = 1): ',
        mediaInvalidRoot: '  Folder music/ tidak ditemukan di path tersebut. Coba lagi atau Enter untuk lewati.',
        mediaSyncStart: '\nMenyinkronkan seluruh 5 folder media dari:\n  {src}\nke:\n  {dst}',
        mediaSyncDirLine: '  {dir}/: {copied} disalin, {skipped} sudah ada',
        mediaSyncSubLine: '  subtitle/*.srt: {copied} disalin, {skipped} sudah ada',
        mediaSyncDone: 'Sinkronisasi media selesai.',
        mediaSkipWarn: '  [Peringatan] Melewati "{name}": {err}',
        mediaIncompleteNotice: '[Info] Folder media belum lengkap dan folder Wallpaper Engine tidak terdeteksi.',
        mediaSubscribeHint: '         Berlangganan di Steam Workshop melalui Wallpaper Engine atau salin folder media ke sini.',
        regStdDone: 'Pintasan startup login standar terdaftar: {path}',
        regHighDone: 'Tugas startup pra-login PRIORITAS TINGGI terdaftar: {name}',
        regFallbackNotice: '[Info] Izin Admin ditolak atau tidak tersedia; beralih ke pintasan Startup standar.',
        uninstRemovedFile: 'Entri startup dihapus: {path}',
        uninstRemovedTask: 'Tugas startup PRIORITAS TINGGI dihapus: {name}',
        uninstTaskWarn: '[Peringatan] Tidak dapat menghapus tugas startup {name} (perlu izin Admin).',
        uninstDone: 'Layanan startup dihapus dan server latar belakang dihentikan.',
        srvOnline: '\nServer latar belakang ONLINE di {url}',
        srvBrowserApp: '  Aplikasi browser : chrome --app={url}',
        srvWeUrl: '  URL WE           : {url}  (Sembunyikan ikon desktop untuk keyboard fisik, atau {url}?osk=1 untuk OSK mouse)',
        srvUninstallHint: '  Hapus pemasangan : Jalankan Run_SongPlayer.bat -> [4] sebelum berhenti berlangganan.',
        srvPortInUse: '\n[Peringatan] Port {port} di {host} sudah dipakai aplikasi lain.',
        srvAlreadyRunning: 'Sudah berjalan di latar belakang pada {url}',
        srvNotResponding: '\n[Peringatan] Server latar belakang belum merespons di {url}'
    }
});

let cliLang = 'en';

function setCliLang(code) {
    const norm = String(code || '').toLowerCase();
    cliLang = LANG_OPTIONS.some((l) => l.code === norm) ? norm : 'en';
    return cliLang;
}

function getCliLang() {
    return cliLang;
}

function t(key, vars = null) {
    const dict = CLI_I18N[cliLang] || CLI_I18N.en;
    let str = Object.prototype.hasOwnProperty.call(dict, key)
        ? dict[key]
        : (Object.prototype.hasOwnProperty.call(CLI_I18N.en, key) ? CLI_I18N.en[key] : key);
    if (vars) {
        str = str.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));
    }
    return str;
}

const rawArgs = process.argv.slice(2);
const flags = new Set(rawArgs.map((a) => a.toLowerCase()));
const doUninstall = flags.has('--uninstall');
const isAutostart = flags.has('--autostart');
const noCopy = flags.has('--no-copy');
const doResetDefaults = flags.has('--reset-defaults');
const hasCliAction = doUninstall || isAutostart || noCopy || doResetDefaults;

function weFloatsToHex(weStr) {
    const parts = String(weStr || '').trim().split(/\s+/).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return '#FFFFFF';
    const hex = parts.slice(0, 3).map((n) => {
        const byte = Math.max(0, Math.min(255, Math.round(n * 255)));
        return byte.toString(16).padStart(2, '0').toUpperCase();
    }).join('');
    return `#${hex}`;
}

function formatColorDisplay(weStr) {
    const hex = weFloatsToHex(weStr);
    const match = COLOR_PALETTE.find((c) => c.hex === hex);
    if (match) return `${t(match.nameKey)} (${match.hex})`;
    return t('customColor', { hex });
}

function formatLangDisplay(code) {
    const found = LANG_OPTIONS.find((l) => l.code === String(code).toLowerCase());
    return found ? found.label : 'English (en)';
}

function tryParseColorToWeFloats(raw) {
    const trimmed = String(raw ?? '').trim().toLowerCase();
    if (!trimmed) return null;
    if (trimmed === 'default' || trimmed === 'd' || trimmed === '0') return DEFAULT_LOCAL_CONFIG.text_color;

    const pal = COLOR_PALETTE.find(
        (c) => c.num === trimmed || c.name.toLowerCase() === trimmed || c.name.toLowerCase().replace(/\s+/g, '') === trimmed.replace(/\s+/g, '')
    );
    if (pal) return pal.floats;
    if (trimmed === 'cyan') return COLOR_PALETTE[1].floats;
    if (trimmed === 'pink') return COLOR_PALETTE[2].floats;
    if (trimmed === 'blue') return COLOR_PALETTE[3].floats;
    if (trimmed === 'gold') return COLOR_PALETTE[4].floats;
    if (trimmed === 'green') return COLOR_PALETTE[5].floats;
    if (trimmed === 'purple') return COLOR_PALETTE[6].floats;

    const hexMatch = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
    if (hexMatch) {
        let h = hexMatch[1];
        if (h.length === 3) h = h.split('').map((c) => c + c).join('');
        const rgb = [0, 2, 4].map((i) => Number((parseInt(h.slice(i, i + 2), 16) / 255).toFixed(4)));
        return rgb.join(' ');
    }

    const parts = trimmed.split(/[\s,]+/).filter(Boolean).map(Number);
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n) && n >= 0 && n <= 255)) {
        const use255 = parts.some((n) => n > 1);
        const rgb = parts.map((n) => Number((use255 ? n / 255 : n).toFixed(4)));
        return rgb.join(' ');
    }
    return null;
}

function clampNum(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
}

function normalizeHotkeyInput(raw) {
    const s = String(raw ?? '');
    if (s === ' ') return ' ';
    const trimmed = s.trim().slice(0, 24);
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    if (lower === 'space' || lower === 'spacebar') return ' ';
    if (lower === 'left' || lower === 'arrowleft') return 'ArrowLeft';
    if (lower === 'right' || lower === 'arrowright') return 'ArrowRight';
    if (lower === 'up' || lower === 'arrowup') return 'ArrowUp';
    if (lower === 'down' || lower === 'arrowdown') return 'ArrowDown';
    if (trimmed.length === 1) return lower;
    return null;
}

function formatHotkeyDisplay(k) {
    if (k === ' ') return 'Space';
    if (typeof k === 'string' && k.length === 1) return k.toUpperCase();
    return String(k || '');
}

function sanitizeHotkeys(raw) {
    const clean = { ...DEFAULT_HOTKEYS };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    for (const h of HOTKEY_LABELS) {
        const norm = normalizeHotkeyInput(raw[h.id]);
        if (norm) clean[h.id] = norm;
    }
    return clean;
}

function loadLocalConfig() {
    try {
        const st = fs.lstatSync(CONFIG_PATH);
        if (!st.isSymbolicLink() && st.isFile() && st.size <= MAX_CONFIG_BYTES) {
            const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return {
                    ...DEFAULT_LOCAL_CONFIG,
                    ...parsed,
                    hotkeys_enabled: parsed.hotkeys_enabled !== false,
                    hotkeys: sanitizeHotkeys(parsed.hotkeys)
                };
            }
        }
    } catch {}
    return { ...DEFAULT_LOCAL_CONFIG, hotkeys: { ...DEFAULT_HOTKEYS } };
}

function saveLocalConfig(cfg, { isDefault = false, customOpacity = null } = {}) {
    const cleanOpacity = Math.round(clampNum(cfg.container_opacity, 0, 100, DEFAULT_LOCAL_CONFIG.container_opacity));
    const parsedText = tryParseColorToWeFloats(cfg.text_color) || DEFAULT_LOCAL_CONFIG.text_color;
    const parsedSub = tryParseColorToWeFloats(cfg.subtitle_color) || DEFAULT_LOCAL_CONFIG.subtitle_color;
    const parsedVis = tryParseColorToWeFloats(cfg.visualizer_color) || DEFAULT_LOCAL_CONFIG.visualizer_color;
    const prevCustomOp = customOpacity !== null ? Boolean(customOpacity) : (cleanOpacity !== DEFAULT_LOCAL_CONFIG.container_opacity || Boolean(cfg._customOpacity));
    const cleanHotkeys = isDefault ? { ...DEFAULT_HOTKEYS } : sanitizeHotkeys(cfg.hotkeys);
    const hkEnabled = isDefault ? true : (cfg.hotkeys_enabled !== false);

    const clean = {
        ui_language: LANG_OPTIONS.some((l) => l.code === String(cfg.ui_language).toLowerCase())
            ? String(cfg.ui_language).toLowerCase()
            : DEFAULT_LOCAL_CONFIG.ui_language,
        container_opacity: cleanOpacity,
        playback_rate: Number(clampNum(cfg.playback_rate, 0.25, 2, DEFAULT_LOCAL_CONFIG.playback_rate).toFixed(2)),
        text_color: parsedText,
        subtitle_color: parsedSub,
        visualizer_color: parsedVis,
        bg_mouse_sensitivity: Number(clampNum(cfg.bg_mouse_sensitivity, 0.1, 3, DEFAULT_LOCAL_CONFIG.bg_mouse_sensitivity).toFixed(2)),
        hotkeys_enabled: hkEnabled,
        hotkeys: cleanHotkeys,
        _isDefault: Boolean(isDefault),
        _customOpacity: isDefault ? false : prevCustomOp,
        _updatedAt: new Date().toISOString()
    };

    const tmpPath = `${CONFIG_PATH}.tmp.${crypto.randomBytes(8).toString('hex')}`;
    try {
        fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2) + '\n', 'utf8');
        renameSyncWithRetry(tmpPath, CONFIG_PATH);
    } catch (err) {
        try { fs.unlinkSync(tmpPath); } catch {}
        throw err;
    }
    return clean;
}

function renameSyncWithRetry(src, dst) {
    let lastErr = null;
    for (let attempt = 0; attempt < 5; attempt++) {
        try {
            fs.renameSync(src, dst);
            return;
        } catch (err) {
            lastErr = err;
            const code = err && err.code;
            if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err;
            try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } catch {}
        }
    }
    throw lastErr;
}

function isHotkeysDefault(cfg) {
    if (cfg.hotkeys_enabled === false) return false;
    const hk = cfg.hotkeys || DEFAULT_HOTKEYS;
    return HOTKEY_LABELS.every((h) => hk[h.id] === DEFAULT_HOTKEYS[h.id]);
}

function printSettingsTable(cfg) {
    const isDef = (k) => {
        if (k === 'container_opacity') return !cfg._customOpacity && cfg.container_opacity === DEFAULT_LOCAL_CONFIG.container_opacity;
        if (k === 'hotkeys') return isHotkeysDefault(cfg);
        return String(cfg[k]) === String(DEFAULT_LOCAL_CONFIG[k]);
    };
    const tag = (k) => (isDef(k) ? t('defaultTag') : '');
    const hkSummary = cfg.hotkeys_enabled === false
        ? t('hkDisabled')
        : (isHotkeysDefault(cfg) ? t('hkEnabledDefault') : t('hkEnabledCustom'));
    console.log(t('settingsHeader'));
    console.log(t('rowLang', { val: formatLangDisplay(cfg.ui_language), tag: tag('ui_language') }));
    console.log(t('rowOpacity', { val: cfg.container_opacity, tag: tag('container_opacity') }));
    console.log(t('rowSpeed', { val: Number(cfg.playback_rate).toFixed(2), tag: tag('playback_rate') }));
    console.log(t('rowTextColor', { val: formatColorDisplay(cfg.text_color), tag: tag('text_color') }));
    console.log(t('rowSubtitleColor', { val: formatColorDisplay(cfg.subtitle_color), tag: tag('subtitle_color') }));
    console.log(t('rowVisColor', { val: formatColorDisplay(cfg.visualizer_color), tag: tag('visualizer_color') }));
    console.log(t('rowMouse', { val: Number(cfg.bg_mouse_sensitivity).toFixed(2), tag: tag('bg_mouse_sensitivity') }));
    console.log(t('rowHotkeys', { val: hkSummary, tag: tag('hotkeys') }));
}

function getStartupDir() {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

function getWindowsStartupLnkPath() {
    return path.join(getStartupDir(), 'SongPlayerWallpaper_LocalServer.lnk');
}

function isHighPriorityTaskInstalled() {
    if (process.platform !== 'win32') return false;
    const taskFile = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'Tasks', HIGH_PRIORITY_TASK_NAME);
    if (fs.existsSync(taskFile)) return true;
    try {
        execFileSync(SCHTASKS_EXE, ['/query', '/tn', HIGH_PRIORITY_TASK_NAME], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

function getStartupMode() {
    if (process.platform !== 'win32') return 'none';
    if (isHighPriorityTaskInstalled()) return 'high-priority';
    if (fs.existsSync(getWindowsStartupLnkPath())) return 'standard';
    return 'none';
}

function isStartupInstalled() {
    return getStartupMode() !== 'none';
}

function isPortListening(host, port) {
    return new Promise((resolve) => {
        const sock = net.createConnection({ host, port });
        sock.setTimeout(400);
        sock.on('connect', () => { sock.destroy(); resolve(true); });
        sock.on('timeout', () => { sock.destroy(); resolve(false); });
        sock.on('error', () => { sock.destroy(); resolve(false); });
    });
}

function isSongPlayerServerRunning(host, port) {
    return new Promise((resolve) => {
        const req = http.request({ host, port, path: '/local_config.json', method: 'HEAD', timeout: 500 }, (res) => {
            const ok = res.headers['x-songplayer-server'] === '1';
            res.resume();
            resolve(ok);
        });
        req.on('timeout', () => { req.destroy(); resolve(false); });
        req.on('error', () => { resolve(false); });
        req.end();
    });
}

function isValidMediaRoot(dirPath) {
    if (typeof dirPath !== 'string' || !dirPath || /[\r\n\0"]/.test(dirPath) || /^(?:\\\\|\/\/)/.test(dirPath.trim())) return false;
    if (!fs.existsSync(dirPath)) return false;
    const hasKnownAssets = fs.existsSync(path.join(dirPath, 'music', 'Remember.flac'))
        || (fs.existsSync(path.join(dirPath, 'music')) && fs.existsSync(path.join(dirPath, 'karaoke.json')));
    if (hasKnownAssets) return true;
    return fs.existsSync(path.join(dirPath, 'data.json'))
        && fs.existsSync(path.join(dirPath, 'music'))
        && fs.existsSync(path.join(dirPath, 'background'));
}

const SUBTITLE_EXTS = new Set(['.ass', '.srt', '.lrc']);

function matchesOnlyExt(fileName, onlyExt) {
    if (!onlyExt) return true;
    if (onlyExt && typeof onlyExt.has === 'function') return onlyExt.has(path.extname(fileName).toLowerCase());
    return fileName.toLowerCase().endsWith(onlyExt);
}

function listRelativeFiles(dirPath, onlyExt = null, excludePrefix = null, baseRel = '') {
    if (!fs.existsSync(dirPath)) return [];
    const out = [];
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name;
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            if (!onlyExt) out.push(...listRelativeFiles(full, null, excludePrefix, rel));
        } else if (entry.isFile()) {
            if (entry.name.endsWith('.songplayer_tmp') || entry.name.startsWith('.')) continue;
            if (!matchesOnlyExt(entry.name, onlyExt)) continue;
            if (excludePrefix && entry.name.startsWith(excludePrefix)) continue;
            out.push(rel);
        }
    }
    return out;
}

function inspectMediaStatus(targetRoot, srcRoot = '') {
    const missingDirs = [];
    let completeCount = 0;

    for (const dir of ALL_MEDIA_DIRS) {
        const isSub = dir === 'subtitle';
        const tDir = path.join(targetRoot, dir);
        const sDir = srcRoot ? path.join(srcRoot, dir) : '';
        const targetFiles = listRelativeFiles(tDir, isSub ? SUBTITLE_EXTS : null, isSub ? 'sample_' : null);

        if (sDir && fs.existsSync(sDir)) {
            const srcFiles = listRelativeFiles(sDir, isSub ? SUBTITLE_EXTS : null, isSub ? 'sample_' : null);
            const tSet = new Set(targetFiles);
            const missingCount = srcFiles.filter((f) => !tSet.has(f)).length;
            if (missingCount > 0 || (srcFiles.length > 0 && targetFiles.length === 0)) {
                missingDirs.push(t('mediaMissingCount', { dir, count: missingCount }));
                continue;
            }
        } else if (targetFiles.length === 0) {
            missingDirs.push(dir);
            continue;
        }
        completeCount++;
    }

    const complete = missingDirs.length === 0;
    const summaryText = complete
        ? t('mediaComplete', { count: completeCount, total: ALL_MEDIA_DIRS.length })
        : (completeCount === 0
            ? t('mediaNotCopied')
            : t('mediaPartial', { count: completeCount, total: ALL_MEDIA_DIRS.length, list: missingDirs.join(', ') }));

    return { complete, completeCount, totalDirs: ALL_MEDIA_DIRS.length, missingDirs, summaryText };
}

function findWorkshopSource() {
    const candidates = [];
    if (process.env.WE_WORKSHOP_DIR) candidates.push(process.env.WE_WORKSHOP_DIR);

    const steamRoots = [];
    if (process.platform === 'win32') {
        const pf86 = process.env['ProgramFiles(x86)'];
        const pf = process.env.ProgramFiles;
        if (pf86) steamRoots.push(path.join(pf86, 'Steam'));
        if (pf) steamRoots.push(path.join(pf, 'Steam'));
        try {
            const out = execFileSync(REG_EXE, ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
            const m = /SteamPath\s+REG_SZ\s+(.+)/i.exec(out);
            if (m && m[1]) steamRoots.push(m[1].trim().replace(/\//g, '\\'));
        } catch {}
    }

    const libraries = new Set();
    for (const r of steamRoots) {
        if (!r || !fs.existsSync(r)) continue;
        libraries.add(path.resolve(r));
        const vdf = path.join(r, 'steamapps', 'libraryfolders.vdf');
        try {
            const vdfStat = fs.lstatSync(vdf);
            if (!vdfStat.isSymbolicLink() && vdfStat.isFile() && vdfStat.size <= 524288) {
                const txt = fs.readFileSync(vdf, 'utf8');
                const re = /"path"\s+"([^"]+)"/g;
                let match;
                while ((match = re.exec(txt)) !== null) {
                    libraries.add(path.resolve(match[1].replace(/\\\\/g, '\\')));
                }
            }
        } catch {}
    }

    for (const lib of libraries) {
        const wsBase = path.join(lib, 'steamapps', 'workshop', 'content', '431960');
        if (fs.existsSync(wsBase)) {
            try {
                for (const entry of fs.readdirSync(wsBase, { withFileTypes: true })) {
                    if (entry.isDirectory()) candidates.push(path.join(wsBase, entry.name));
                }
            } catch {}
        }
        candidates.push(path.join(lib, 'steamapps', 'common', 'wallpaper_engine', 'projects', 'myprojects', 'songplayer_wallpaper'));
    }

    const valid = candidates.filter((c) => isValidMediaRoot(c)).map((c) => path.resolve(c));
    const exactFork = valid.find((c) => path.basename(c) === '3844845621');
    if (exactFork) return exactFork;
    const withKaraoke = valid.find((c) => fs.existsSync(path.join(c, 'karaoke.json')));
    if (withKaraoke) return withKaraoke;
    return valid[0] || '';
}

function copyDirRecursive(srcDir, dstDir, onlyExt = null, skipExisting = false, depth = 0, maxDepth = 16) {
    if (depth > maxDepth || !fs.existsSync(srcDir)) return { copied: 0, skipped: 0 };
    fs.mkdirSync(dstDir, { recursive: true });
    let copied = 0;
    let skipped = 0;
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        const s = path.join(srcDir, entry.name);
        const d = path.join(dstDir, entry.name);
        if (entry.isDirectory()) {
            if (!onlyExt) {
                const sub = copyDirRecursive(s, d, null, skipExisting, depth + 1, maxDepth);
                copied += sub.copied;
                skipped += sub.skipped;
            }
        } else if (entry.isFile()) {
            if (entry.name.endsWith('.songplayer_tmp') || entry.name.startsWith('.')) continue;
            if (!matchesOnlyExt(entry.name, onlyExt)) continue;
            if (skipExisting && fs.existsSync(d)) {
                try {
                    if (fs.statSync(s).size === fs.statSync(d).size) {
                        skipped++;
                        continue;
                    }
                } catch {}
            }
            const tmp = `${d}.songplayer_tmp`;
            try {
                fs.copyFileSync(s, tmp);
                renameSyncWithRetry(tmp, d);
                copied++;
            } catch (err) {
                try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
                console.warn(t('mediaSkipWarn', { name: entry.name, err: err && err.message ? err.message : err }));
            }
        }
    }
    return { copied, skipped };
}

function copyMediaWithProgress(srcRoot) {
    console.log(t('mediaSyncStart', { src: srcRoot, dst: SCRIPT_DIR }));
    for (const dir of MEDIA_DIRS) {
        const s = path.join(srcRoot, dir);
        if (!fs.existsSync(s)) continue;
        const { copied, skipped } = copyDirRecursive(s, path.join(SCRIPT_DIR, dir), null, true);
        console.log(t('mediaSyncDirLine', { dir, copied, skipped }));
    }
    const subSrc = path.join(srcRoot, 'subtitle');
    if (fs.existsSync(subSrc)) {
        const { copied, skipped } = copyDirRecursive(subSrc, path.join(SCRIPT_DIR, 'subtitle'), SUBTITLE_EXTS, true);
        console.log(t('mediaSyncSubLine', { copied, skipped }));
    }
    console.log(t('mediaSyncDone'));
}

function getCurrentWindowsUserId() {
    const rawUser = String(process.env.USERNAME || os.userInfo().username || '').replace(/[\r\n\0"]/g, '').trim();
    const rawDomain = String(process.env.USERDOMAIN || '').replace(/[\r\n\0"]/g, '').trim();
    if (!rawUser) throw new Error('Unable to determine Windows username.');
    return rawDomain ? `${rawDomain}\\${rawUser}` : rawUser;
}

function sanitizeArgPath(val, label = 'path') {
    const str = String(val ?? '');
    if (!str || /[\r\n\0"]/.test(str)) {
        throw new Error(`Invalid ${label}: contains forbidden control or quote characters.`);
    }
    return str;
}

function encodePowerShellCommand(scriptBody) {
    return Buffer.from(String(scriptBody), 'utf16le').toString('base64');
}

function quoteWinArg(val) {
    const s = String(val || '');
    return `"${s.replace(/(\\+)$/, '$1$1')}"`;
}

function buildStartupShortcutSpec(
    nodePath,
    serverScriptPath,
    serveRoot = SCRIPT_DIR,
    host = HOST,
    port = PORT,
    lnkPath = getWindowsStartupLnkPath()
) {
    const safeNode = sanitizeArgPath(nodePath, 'nodePath');
    const safeServer = sanitizeArgPath(serverScriptPath, 'serverScriptPath');
    const safeRoot = sanitizeArgPath(serveRoot, 'serveRoot');
    const safeHost = String(host).replace(/[^a-zA-Z0-9.:-]/g, '') || HOST;
    const safePort = Number.isInteger(Number(port)) ? Number(port) : PORT;
    sanitizeArgPath(lnkPath, 'lnkPath');
    return {
        targetPath: safeNode,
        arguments: `${quoteWinArg(safeServer)} ${quoteWinArg(safeRoot)} ${safeHost} ${safePort}`,
        workingDirectory: path.dirname(safeNode)
    };
}

function psSingleQuote(val) {
    return "'" + String(val).replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&') + "'";
}

function buildHighPriorityTaskScript({
    taskName = HIGH_PRIORITY_TASK_NAME,
    nodePath = process.execPath,
    serverScript = SERVER_SCRIPT,
    serveRoot = SCRIPT_DIR,
    host = HOST,
    port = PORT,
    userId = getCurrentWindowsUserId(),
    startNow = false
} = {}) {
    const safeNode = sanitizeArgPath(nodePath, 'nodePath');
    const safeServer = sanitizeArgPath(serverScript, 'serverScript');
    const safeRoot = sanitizeArgPath(serveRoot, 'serveRoot');
    const safeHost = String(host).replace(/[^a-zA-Z0-9.:-]/g, '') || HOST;
    const safePort = Number.isInteger(Number(port)) ? Number(port) : PORT;
    const safeTask = /^[A-Za-z0-9_-]{1,64}$/.test(String(taskName || '')) ? String(taskName) : HIGH_PRIORITY_TASK_NAME;
    const safeUser = String(userId || '').replace(/[\r\n\0"]/g, '').trim() || getCurrentWindowsUserId();
    const safeNodeDir = path.dirname(safeNode);
    const nodeArgs = `${quoteWinArg(safeServer)} ${quoteWinArg(safeRoot)} ${safeHost} ${safePort}`;
    const innerLaunchPs = `& ${psSingleQuote(safeNode)} ${psSingleQuote(safeServer)} ${psSingleQuote(safeRoot)} ${psSingleQuote(safeHost)} ${psSingleQuote(String(safePort))}`;
    const innerEncoded = encodePowerShellCommand(innerLaunchPs);
    const fallbackArgs = `-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${innerEncoded}`;

    const lines = [
        `$taskName = ${psSingleQuote(safeTask)}`,
        `$taskUser = ${psSingleQuote(safeUser)}`,
        `$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -Priority 4 -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)`,
        `try {`,
        `    $action = New-ScheduledTaskAction -Execute ${psSingleQuote(safeNode)} -Argument ${psSingleQuote(nodeArgs)} -WorkingDirectory ${psSingleQuote(safeNodeDir)}`,
        `    $trigger = New-ScheduledTaskTrigger -AtStartup`,
        `    $principal = New-ScheduledTaskPrincipal -UserId $taskUser -LogonType S4U -RunLevel Limited`,
        `    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force -ErrorAction Stop | Out-Null`,
        `} catch {`,
        `    $action = New-ScheduledTaskAction -Execute ${psSingleQuote(POWERSHELL_EXE)} -Argument ${psSingleQuote(fallbackArgs)} -WorkingDirectory ${psSingleQuote(safeNodeDir)}`,
        `    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $taskUser`,
        `    $principal = New-ScheduledTaskPrincipal -UserId $taskUser -LogonType Interactive -RunLevel Limited`,
        `    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force -ErrorAction Stop | Out-Null`,
        `}`
    ];
    if (startNow) {
        lines.unshift(buildStopServerPsCommand());
        lines.push(`Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue | Out-Null`);
        lines.push(`Start-ScheduledTask -TaskName $taskName | Out-Null`);
    }
    return lines.join('\r\n');
}

function isProcessElevated() {
    if (process.platform !== 'win32') return false;
    try {
        const out = execFileSync(POWERSHELL_EXE, [
            '-NoProfile',
            '-Command',
            '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'
        ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return out.trim().toLowerCase() === 'true';
    } catch {
        return false;
    }
}

function runElevatedPowerShellScript(scriptBody) {
    const encoded = encodePowerShellCommand(scriptBody);
    if (!/^[A-Za-z0-9+/=]+$/.test(encoded)) {
        throw new Error('Invalid encoded PowerShell payload.');
    }
    if (isProcessElevated()) {
        execFileSync(POWERSHELL_EXE, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { stdio: 'ignore' });
    } else {
        execFileSync(POWERSHELL_EXE, [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$p = Start-Process -FilePath ${psSingleQuote(POWERSHELL_EXE)} -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'; if ($p) { exit $p.ExitCode } else { exit 1 }`
        ], { stdio: 'ignore' });
    }
}

function removeStartupShortcutFiles() {
    if (process.platform !== 'win32') return [];
    const removed = [];
    const startupDir = getStartupDir();
    for (const name of ['SongPlayerWallpaper_LocalServer.lnk', 'SongPlayerWallpaper_LocalServer.vbs']) {
        const p = path.join(startupDir, name);
        if (fs.existsSync(p)) {
            fs.unlinkSync(p);
            removed.push(p);
        }
    }
    return removed;
}

function registerStartupShortcut(serveRoot = SCRIPT_DIR) {
    const startupDir = getStartupDir();
    fs.mkdirSync(startupDir, { recursive: true });
    const legacyVbs = path.join(startupDir, 'SongPlayerWallpaper_LocalServer.vbs');
    if (fs.existsSync(legacyVbs)) fs.unlinkSync(legacyVbs);

    const lnkPath = getWindowsStartupLnkPath();
    const spec = buildStartupShortcutSpec(process.execPath, SERVER_SCRIPT, serveRoot, HOST, PORT, lnkPath);
    const ps = [
        '$sh = New-Object -ComObject WScript.Shell;',
        '$sc = $sh.CreateShortcut($env:WE_LNK);',
        '$sc.TargetPath = $env:WE_TARGET;',
        '$sc.Arguments = $env:WE_ARGS;',
        '$sc.WorkingDirectory = $env:WE_WORKDIR;',
        '$sc.WindowStyle = 7;',
        '$sc.Description = "SongPlayer Wallpaper Local Server";',
        '$sc.Save();'
    ].join(' ');
    execFileSync(POWERSHELL_EXE, ['-NoProfile', '-Command', ps], {
        env: {
            ...process.env,
            WE_LNK: lnkPath,
            WE_TARGET: spec.targetPath,
            WE_ARGS: spec.arguments,
            WE_WORKDIR: spec.workingDirectory
        },
        stdio: 'ignore'
    });
    console.log(t('regStdDone', { path: lnkPath }));
    return 'standard';
}

function registerStartup(serveRoot = SCRIPT_DIR, { highPriority = true, startNow = false } = {}) {
    if (process.platform !== 'win32') return 'none';
    if (highPriority) {
        let elevatedOk = false;
        try {
            const psScript = buildHighPriorityTaskScript({
                taskName: HIGH_PRIORITY_TASK_NAME,
                nodePath: process.execPath,
                serverScript: SERVER_SCRIPT,
                serveRoot,
                host: HOST,
                port: PORT,
                startNow
            });
            runElevatedPowerShellScript(psScript);
            elevatedOk = true;
        } catch {}

        if (elevatedOk && isHighPriorityTaskInstalled()) {
            removeStartupShortcutFiles();
            console.log(t('regHighDone', { name: HIGH_PRIORITY_TASK_NAME }));
            return 'high-priority';
        }
        if (isHighPriorityTaskInstalled()) {
            console.log(t('regFallbackNotice'));
            return 'high-priority';
        }
        console.log(t('regFallbackNotice'));
    }
    return registerStartupShortcut(serveRoot);
}

function buildStopServerPsCommand() {
    return `$c = Get-NetTCPConnection -LocalAddress '${HOST}' -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue; foreach ($x in $c) { $proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $x.OwningProcess) -ErrorAction SilentlyContinue; if ($proc -and $proc.Name -ieq 'node.exe' -and $proc.CommandLine -match 'local_server\\.js') { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host ('Stopped background server PID ' + $proc.ProcessId + ' (port ' + $x.LocalPort + ')') } }`;
}

function isLocalServerProcessListening() {
    if (process.platform !== 'win32') return false;
    try {
        const ps = `$c = Get-NetTCPConnection -LocalAddress '${HOST}' -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue; $hit = $false; foreach ($x in $c) { $proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $x.OwningProcess) -ErrorAction SilentlyContinue; if ($proc -and $proc.Name -ieq 'node.exe' -and ([string]::IsNullOrEmpty($proc.CommandLine) -or $proc.CommandLine -match 'local_server\\.js')) { $hit = $true } }; if ($hit) { '1' } else { '0' }`;
        const out = execFileSync(POWERSHELL_EXE, ['-NoProfile', '-Command', ps], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return out.trim() === '1';
    } catch {
        return false;
    }
}

function stopBackgroundServer() {
    if (process.platform !== 'win32') return;
    const stopCmd = buildStopServerPsCommand();
    try {
        execFileSync(POWERSHELL_EXE, ['-NoProfile', '-Command', stopCmd], { stdio: 'inherit' });
    } catch {}
    if (isLocalServerProcessListening()) {
        try {
            runElevatedPowerShellScript(stopCmd);
        } catch {}
    }
}

function uninstallStartupAndStopServer() {
    let taskStillInstalled = false;
    let elevatedPromptFailed = false;
    if (process.platform === 'win32') {
        for (const p of removeStartupShortcutFiles()) {
            console.log(t('uninstRemovedFile', { path: p }));
        }
        const hadTask = isHighPriorityTaskInstalled();
        if (hadTask) {
            let deleted = false;
            try {
                execFileSync(SCHTASKS_EXE, ['/delete', '/tn', HIGH_PRIORITY_TASK_NAME, '/f'], { stdio: 'ignore' });
                deleted = !isHighPriorityTaskInstalled();
            } catch {}
            if (!deleted) {
                try {
                    const elevatedCleanup = [
                        buildStopServerPsCommand(),
                        `& ${psSingleQuote(SCHTASKS_EXE)} /delete /tn ${psSingleQuote(HIGH_PRIORITY_TASK_NAME)} /f | Out-Null`
                    ].join('\r\n');
                    runElevatedPowerShellScript(elevatedCleanup);
                } catch {
                    elevatedPromptFailed = true;
                }
            }
            taskStillInstalled = isHighPriorityTaskInstalled();
            if (!taskStillInstalled) {
                console.log(t('uninstRemovedTask', { name: HIGH_PRIORITY_TASK_NAME }));
            } else {
                console.log(t('uninstTaskWarn', { name: HIGH_PRIORITY_TASK_NAME }));
            }
        }
    }
    if (!elevatedPromptFailed) {
        stopBackgroundServer();
    } else {
        try {
            execFileSync(POWERSHELL_EXE, ['-NoProfile', '-Command', buildStopServerPsCommand()], { stdio: 'inherit' });
        } catch {}
    }
    const serverStillListening = isLocalServerProcessListening();
    if (taskStillInstalled || serverStillListening) {
        if (serverStillListening) {
            console.log(t('uninstTaskWarn', { name: `Local Server (port ${PORT})` }));
        }
        return false;
    }
    console.log(t('uninstDone'));
    return true;
}

async function promptSingleSetting(ask, key, cur) {
    if (key === 'ui_language') {
        console.log(t('promptLangTitle'));
        for (const l of LANG_OPTIONS) {
            console.log(`  [${l.num}] ${l.label}${l.isDefault ? t('defaultTag') : ''}`);
        }
        while (true) {
            const ans = (await ask(t('promptLangAsk', { cur: formatLangDisplay(cur.ui_language) }))).toLowerCase();
            if (!ans) return cur.ui_language;
            if (ans === 'd' || ans === 'default' || ans === '0') return DEFAULT_LOCAL_CONFIG.ui_language;
            const hit = LANG_OPTIONS.find((l) => l.num === ans || l.aliases.includes(ans));
            if (hit) return hit.code;
            console.log(t('promptLangInvalid'));
        }
    }

    if (key === 'container_opacity') {
        console.log(t('promptOpacityTitle'));
        while (true) {
            const raw = (await ask(t('promptOpacityAsk', { cur: cur.container_opacity }))).toLowerCase();
            if (!raw) return cur.container_opacity;
            if (raw === 'd' || raw === 'default') return DEFAULT_LOCAL_CONFIG.container_opacity;
            const cleaned = raw.replace(/%$/, '').trim();
            const n = Number(cleaned);
            if (cleaned !== '' && Number.isFinite(n) && n >= 0 && n <= 100) return Math.round(n);
            console.log(t('promptOpacityInvalid'));
        }
    }

    if (key === 'playback_rate') {
        console.log(t('promptSpeedTitle'));
        for (const s of SPEED_PRESETS) {
            console.log(`  [${s.num}] ${s.label}${s.isDefault ? t('defaultTag') : ''}`);
        }
        while (true) {
            const raw = (await ask(t('promptSpeedAsk', { cur: Number(cur.playback_rate).toFixed(2) }))).toLowerCase();
            if (!raw) return cur.playback_rate;
            if (raw === 'd' || raw === 'default' || raw === '0') return DEFAULT_LOCAL_CONFIG.playback_rate;
            const preset = SPEED_PRESETS.find((s) => s.num === raw);
            if (preset) return preset.val;
            const cleaned = raw.replace(/x$/, '').trim();
            const n = Number(cleaned);
            if (cleaned !== '' && Number.isFinite(n) && n >= 0.25 && n <= 2) return Number(n.toFixed(2));
            console.log(t('promptSpeedInvalid'));
        }
    }

    if (key === 'text_color' || key === 'subtitle_color' || key === 'visualizer_color') {
        const titleKey = key === 'text_color'
            ? 'promptTextColorTitle'
            : (key === 'subtitle_color' ? 'promptSubtitleColorTitle' : 'promptVisColorTitle');
        console.log(t(titleKey));
        for (const c of COLOR_PALETTE) {
            console.log(`  [${c.num}] ${t(c.nameKey).padEnd(14)} (${c.hex})${c.isDefault ? t('defaultTag') : ''}`);
        }
        console.log(t('promptColorHint'));
        while (true) {
            const raw = await ask(t('promptColorAsk', { cur: formatColorDisplay(cur[key]) }));
            if (!raw) return cur[key];
            const parsed = tryParseColorToWeFloats(raw);
            if (parsed) return parsed;
            console.log(t('promptColorInvalid'));
        }
    }

    if (key === 'bg_mouse_sensitivity') {
        console.log(t('promptMouseTitle'));
        for (const m of MOUSE_PRESETS) {
            console.log(`  [${m.num}] ${t(m.labelKey)}`);
        }
        while (true) {
            const raw = (await ask(t('promptMouseAsk', { cur: Number(cur.bg_mouse_sensitivity).toFixed(2) }))).toLowerCase();
            if (!raw) return cur.bg_mouse_sensitivity;
            if (raw === 'd' || raw === 'default' || raw === '0') return DEFAULT_LOCAL_CONFIG.bg_mouse_sensitivity;
            const preset = MOUSE_PRESETS.find((m) => m.num === raw);
            if (preset) return preset.val;
            const cleaned = raw.replace(/x$/, '').trim();
            const n = Number(cleaned);
            if (cleaned !== '' && Number.isFinite(n) && n >= 0.1 && n <= 3) return Number(n.toFixed(2));
            console.log(t('promptMouseInvalid'));
        }
    }
    return cur[key];
}

async function promptHotkeysSubmenu(ask, cur) {
    let next = {
        ...cur,
        hotkeys_enabled: cur.hotkeys_enabled !== false,
        hotkeys: sanitizeHotkeys(cur.hotkeys)
    };
    while (true) {
        console.log(t('hkHeader'));
        console.log(t('hkToggleRow', { state: next.hotkeys_enabled ? t('hkEnabled') : t('hkDisabledUpper') }));
        HOTKEY_LABELS.forEach((h, i) => {
            const keyDisp = formatHotkeyDisplay(next.hotkeys[h.id]);
            const defTag = next.hotkeys[h.id] === DEFAULT_HOTKEYS[h.id] ? t('defaultTag') : '';
            console.log(`  [${String(i + 1).padStart(2)}] ${t(h.labelKey).padEnd(16)} : ${keyDisp}${defTag}`);
        });
        console.log(t('hkFooter'));
        const sel = (await ask(t('selectPrompt'))).toLowerCase();
        if (ask.isClosed?.()) return next;
        if (!sel || sel === 'b' || sel === '0' || sel === 'done') return next;
        if (sel === 't' || sel === 'toggle') {
            next.hotkeys_enabled = !next.hotkeys_enabled;
            console.log(t('hkToggled', { state: next.hotkeys_enabled ? t('hkEnabled') : t('hkDisabledUpper') }));
            continue;
        }
        if (sel === 'd' || sel === 'default') {
            next.hotkeys_enabled = true;
            next.hotkeys = { ...DEFAULT_HOTKEYS };
            console.log(t('hkReset'));
            continue;
        }
        const idx = Number(sel) - 1;
        if (Number.isInteger(idx) && idx >= 0 && idx < HOTKEY_LABELS.length) {
            const target = HOTKEY_LABELS[idx];
            const targetLabel = t(target.labelKey);
            while (true) {
                const rawKey = await ask(t('hkRebindAsk', { label: targetLabel }));
                if (ask.isClosed?.() || !rawKey) break;
                const low = rawKey.trim().toLowerCase();
                const parsed = (low === 'd' || low === 'default') ? DEFAULT_HOTKEYS[target.id] : normalizeHotkeyInput(rawKey);
                if (!parsed) {
                    console.log(t('hkInvalidKey'));
                    continue;
                }
                const prevKey = next.hotkeys[target.id];
                const conflict = HOTKEY_LABELS.find((h) => h.id !== target.id && next.hotkeys[h.id] === parsed);
                next.hotkeys[target.id] = parsed;
                if (conflict) {
                    next.hotkeys[conflict.id] = prevKey;
                    console.log(t('hkSwapped', { label: targetLabel, key: formatHotkeyDisplay(parsed), conflict: t(conflict.labelKey), prev: formatHotkeyDisplay(prevKey) }));
                } else {
                    console.log(t('hkUpdated', { label: targetLabel, key: formatHotkeyDisplay(parsed) }));
                }
                break;
            }
            continue;
        }
        console.log(t('hkInvalidSel'));
    }
}

async function promptSettingsInteractive(ask) {
    let cur = loadLocalConfig();
    while (true) {
        printSettingsTable(cur);
        console.log(t('settingsFooter'));
        const choice = (await ask(t('selectPrompt'))).toLowerCase();
        if (ask.isClosed?.()) return cur;
        if (!choice || choice === 'b' || choice === '0' || choice === 'done') {
            return saveLocalConfig(cur, {
                isDefault: cur._isDefault,
                customOpacity: cur._customOpacity
            });
        }
        if (choice === 'd' || choice === 'default') {
            cur = saveLocalConfig(DEFAULT_LOCAL_CONFIG, { isDefault: true, customOpacity: false });
            console.log(t('allReset'));
            continue;
        }
        if (choice === '8') {
            const nextHotkeys = await promptHotkeysSubmenu(ask, cur);
            const changedHotkeys = (
                nextHotkeys.hotkeys_enabled !== cur.hotkeys_enabled ||
                JSON.stringify(nextHotkeys.hotkeys) !== JSON.stringify(cur.hotkeys)
            );
            cur = saveLocalConfig(nextHotkeys, { isDefault: cur._isDefault && !changedHotkeys, customOpacity: cur._customOpacity });
            continue;
        }
        if (choice === 'a' || choice === 'all') {
            const next = { ...cur };
            next.ui_language = await promptSingleSetting(ask, 'ui_language', next);
            setCliLang(next.ui_language);
            next.container_opacity = await promptSingleSetting(ask, 'container_opacity', next);
            next.playback_rate = await promptSingleSetting(ask, 'playback_rate', next);
            next.text_color = await promptSingleSetting(ask, 'text_color', next);
            next.subtitle_color = await promptSingleSetting(ask, 'subtitle_color', next);
            next.visualizer_color = await promptSingleSetting(ask, 'visualizer_color', next);
            next.bg_mouse_sensitivity = await promptSingleSetting(ask, 'bg_mouse_sensitivity', next);
            cur = saveLocalConfig(next, { isDefault: false, customOpacity: next.container_opacity !== DEFAULT_LOCAL_CONFIG.container_opacity });
            console.log(t('settingsSaved'));
            continue;
        }
        const keys = ['ui_language', 'container_opacity', 'playback_rate', 'text_color', 'subtitle_color', 'visualizer_color', 'bg_mouse_sensitivity'];
        const idx = Number(choice) - 1;
        if (Number.isInteger(idx) && idx >= 0 && idx < keys.length) {
            const k = keys[idx];
            const val = await promptSingleSetting(ask, k, cur);
            if (k === 'ui_language') setCliLang(val);
            const customOp = k === 'container_opacity'
                ? (val !== DEFAULT_LOCAL_CONFIG.container_opacity)
                : cur._customOpacity;
            cur = saveLocalConfig({ ...cur, [k]: val }, { isDefault: false, customOpacity: customOp });
            console.log(t('settingsUpdated'));
            continue;
        }
        console.log(t('settingsInvalid'));
    }
}

async function resolveInteractiveMediaRoot(ask) {
    const found = findWorkshopSource();
    const status = inspectMediaStatus(SCRIPT_DIR, found);
    if (status.complete) return SCRIPT_DIR;

    if (found) {
        if (status.completeCount > 0) {
            console.log(t('mediaPartialNotice', { summary: status.summaryText }));
        } else {
            console.log(t('mediaFoundNotice', { found }));
        }
        console.log(t('mediaOptCopy'));
        console.log(t('mediaOptStream'));
        while (true) {
            const ans = (await ask(t('mediaChoosePrompt'))).trim();
            if (ask.isClosed()) return SCRIPT_DIR;
            if (!ans || ans === '1') {
                copyMediaWithProgress(found);
                return SCRIPT_DIR;
            }
            if (ans === '2') {
                return found;
            }
            console.log(t('mediaChooseInvalid'));
        }
    }

    console.log(t('mediaNotFound'));
    while (true) {
        const raw = await ask(t('mediaPastePrompt'));
        if (!raw) return SCRIPT_DIR;
        let clean = path.resolve(raw.replace(/^["']|["']$/g, '').trim());
        if (path.basename(clean).toLowerCase() === 'music' && fs.existsSync(clean)) {
            clean = path.dirname(clean);
        }
        if (isValidMediaRoot(clean)) {
            const copyChoice = (await ask(t('mediaCopyOrPlacePrompt'))).trim();
            if (copyChoice === '2') return clean;
            copyMediaWithProgress(clean);
            return SCRIPT_DIR;
        }
        console.log(t('mediaInvalidRoot'));
    }
}

async function ensureMediaAndStartServer({ skipCopy = false, restartIfRunning = false, customRoot = null } = {}) {
    let serveRoot = customRoot || SCRIPT_DIR;
    const skipScanOnAutostart = isAutostart && !customRoot && isValidMediaRoot(SCRIPT_DIR);
    if (!customRoot && !skipScanOnAutostart) {
        const found = findWorkshopSource();
        const status = inspectMediaStatus(SCRIPT_DIR, found);
        if (!status.complete) {
            if (found) {
                if (!isAutostart && !skipCopy) {
                    copyMediaWithProgress(found);
                } else {
                    serveRoot = found;
                }
            } else if (!isAutostart) {
                console.log(t('mediaIncompleteNotice'));
                console.log(t('mediaSubscribeHint'));
            }
        }
    }

    const url = `http://${HOST}:${PORT}/`;
    const portBusyAtStart = await isPortListening(HOST, PORT);
    if (portBusyAtStart) {
        const isSongPlayer = await isSongPlayerServerRunning(HOST, PORT);
        if (!isSongPlayer) {
            console.log(t('srvPortInUse', { port: PORT, host: HOST }));
            return;
        }
    }

    let startupMode = 'none';
    if (!isAutostart) {
        startupMode = registerStartup(serveRoot, { highPriority: true, startNow: true });
    }

    if (startupMode === 'high-priority') {
        for (let i = 0; i < 80; i++) {
            if (await isSongPlayerServerRunning(HOST, PORT)) {
                console.log(t('srvOnline', { url }));
                console.log(t('srvBrowserApp', { url }));
                console.log(t('srvWeUrl', { url }));
                console.log(t('srvUninstallHint'));
                return;
            }
            await new Promise((r) => setTimeout(r, 50));
        }
    }

    if (await isPortListening(HOST, PORT)) {
        const isSongPlayer = await isSongPlayerServerRunning(HOST, PORT);
        if (!isSongPlayer) {
            console.log(t('srvPortInUse', { port: PORT, host: HOST }));
            return;
        }
        if (restartIfRunning) {
            stopBackgroundServer();
            await new Promise((r) => setTimeout(r, 300));
            if (await isPortListening(HOST, PORT)) {
                console.log(t('srvPortInUse', { port: PORT, host: HOST }));
                return;
            }
        } else {
            console.log(t('srvAlreadyRunning', { url }));
            return;
        }
    }

    const safeCwd = process.platform === 'win32' ? path.dirname(process.execPath) : SCRIPT_DIR;
    const child = spawn(process.execPath, [SERVER_SCRIPT, serveRoot, HOST, String(PORT)], {
        cwd: safeCwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: true
    });
    child.unref();
    let ready = false;
    for (let i = 0; i < 30; i++) {
        if (await isSongPlayerServerRunning(HOST, PORT)) {
            ready = true;
            break;
        }
        await new Promise((r) => setTimeout(r, 50));
    }
    if (!ready) {
        console.log(t('srvNotResponding', { url }));
        return;
    }
    console.log(t('srvOnline', { url }));
    console.log(t('srvBrowserApp', { url }));
    console.log(t('srvWeUrl', { url }));
    console.log(t('srvUninstallHint'));
}

function createLineAsker() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const queue = [];
    const waiters = [];
    let closed = false;
    rl.on('SIGINT', () => {
        closed = true;
        rl.close();
        console.log(t('exiting'));
        process.exit(0);
    });
    rl.on('line', (line) => {
        if (waiters.length > 0) waiters.shift()(line.trim());
        else queue.push(line.trim());
    });
    rl.on('close', () => {
        closed = true;
        while (waiters.length > 0) waiters.shift()('');
    });
    const ask = (prompt) => new Promise((resolve) => {
        if (queue.length > 0) {
            process.stdout.write(prompt + '\n');
            return resolve(queue.shift());
        }
        if (closed) {
            return resolve('');
        }
        rl.setPrompt(prompt);
        rl.prompt();
        waiters.push((ans) => {
            rl.setPrompt('');
            resolve(ans);
        });
    });
    ask.isClosed = () => closed && queue.length === 0;
    return { ask, close: () => rl.close() };
}

async function promptLanguageScreen(ask, { allowExit = true } = {}) {
    console.log('\n=======================================================');
    console.log(`  ${t('langScreenHeader1')}`);
    console.log(`  ${t('langScreenHeader2')}`);
    console.log('=======================================================');
    for (const l of LANG_OPTIONS) {
        console.log(`  [${l.num}] ${l.label}${l.code === cliLang ? ' *' : ''}`);
    }
    console.log(allowExit ? t('langExitOption') : t('langBackOption'));

    const promptKey = allowExit ? 'langPromptExit' : 'langPromptBack';
    while (true) {
        const ans = (await ask(`\n${t(promptKey, { current: formatLangDisplay(cliLang) })}`)).toLowerCase();
        if (ask.isClosed()) return !allowExit;
        if (ans === '0' || (allowExit && (ans === 'q' || ans === 'exit')) || (!allowExit && (ans === 'b' || ans === 'back'))) {
            return !allowExit;
        }
        if (!ans) return true;
        const hit = LANG_OPTIONS.find((l) => l.num === ans || l.aliases.includes(ans));
        if (hit) {
            setCliLang(hit.code);
            const cur = loadLocalConfig();
            if (hit.code !== cur.ui_language) {
                saveLocalConfig(
                    { ...cur, ui_language: hit.code },
                    {
                        isDefault: cur._isDefault && hit.code === DEFAULT_LOCAL_CONFIG.ui_language,
                        customOpacity: cur._customOpacity
                    }
                );
            }
            return true;
        }
        console.log(t('langScreenInvalid'));
    }
}

function findWingetExe() {
    if (process.platform !== 'win32') return '';
    const appDataLocal = process.env.LOCALAPPDATA || '';
    if (appDataLocal) {
        const direct = path.join(appDataLocal, 'Microsoft', 'WindowsApps', 'winget.exe');
        if (fs.existsSync(direct)) return direct;
    }
    const whereExe = path.join(SYSTEM_ROOT, 'System32', 'where.exe');
    try {
        const out = execFileSync(whereExe, ['winget'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const first = out.split(/\r?\n/)[0];
        if (first && fs.existsSync(first.trim())) return first.trim();
    } catch {}
    return '';
}

async function updateNodeJsLts() {
    const wingetExe = findWingetExe();
    if (!wingetExe) {
        console.log(t('nodeUpdNoWinget'));
        return false;
    }
    console.log(t('nodeUpdStart'));
    try {
        execFileSync(wingetExe, ['upgrade', '--id', 'OpenJS.NodeJS.LTS', '-e', '--accept-package-agreements', '--accept-source-agreements'], { stdio: 'inherit' });
        console.log(t('nodeUpdDone'));
        if (await isSongPlayerServerRunning(HOST, PORT)) {
            await ensureMediaAndStartServer({ skipCopy: true, restartIfRunning: true });
        }
        return true;
    } catch (err) {
        const code = err && typeof err.status === 'number' ? err.status : 1;
        // winget APPINSTALLER_CLI_ERROR_UPDATE_NOT_APPLICABLE = -1978335189 (0x8A15002B / 2316632107)
        if (code === -1978335189 || code === 2316632107) {
            console.log(t('nodeUpdUpToDate'));
            return true;
        }
        console.log(t('nodeUpdFail', { code }));
        return false;
    }
}

async function runInteractiveMenu() {
    const { ask, close } = createLineAsker();

    try {
        const proceed = await promptLanguageScreen(ask, { allowExit: true });
        if (!proceed) return;

        while (true) {
            if (ask.isClosed()) break;
            const online = await isSongPlayerServerRunning(HOST, PORT);
            const startupMode = getStartupMode();
            const startupLabel = startupMode === 'high-priority'
                ? t('startupHigh')
                : (startupMode === 'standard' ? t('startupStd') : t('startupNone'));
            const mediaStatus = inspectMediaStatus(SCRIPT_DIR);
            const serverStatusVal = online
                ? t('statusOnline', { url: `http://${HOST}:${PORT}/` })
                : t('statusOffline');
            const nodeMajor = Number(String(process.versions.node || '0').split('.')[0]) || 0;
            const nodeVal = process.version + (nodeMajor < 20 ? t('nodeOutdatedWarn') : '');

            console.log('\n=======================================================');
            console.log(t('menuTitle'));
            console.log('=======================================================');
            console.log(t('statusServer', { val: serverStatusVal }));
            console.log(t('statusStartup', { val: startupLabel }));
            console.log(t('statusMedia', { val: mediaStatus.summaryText }));
            console.log(t('statusNode', { val: nodeVal }));
            console.log('-------------------------------------------------------');
            console.log(t('menuOpt1'));
            console.log(t('menuOpt2'));
            console.log(t('menuOpt3'));
            console.log(t('menuOpt4'));
            console.log(t('menuOpt5'));
            console.log(t('menuOptL'));
            console.log(t('menuOpt0'));

            const choice = (await ask(t('menuPrompt'))).toLowerCase();
            if (ask.isClosed() || choice === '0' || choice === 'q' || choice === 'exit') break;

            if (choice === 'l' || choice === 'lang') {
                await promptLanguageScreen(ask, { allowExit: false });
                continue;
            }
            if (choice === '' || choice === '1') {
                await promptSettingsInteractive(ask);
                if (ask.isClosed()) break;
                const serveRoot = await resolveInteractiveMediaRoot(ask);
                if (ask.isClosed()) break;
                await ensureMediaAndStartServer({ skipCopy: true, restartIfRunning: true, customRoot: serveRoot });
                continue;
            }
            if (choice === '2') {
                await promptSettingsInteractive(ask);
                if (await isSongPlayerServerRunning(HOST, PORT)) {
                    console.log(t('settingsSynced'));
                } else {
                    console.log(t('settingsSavedNeedStart'));
                }
                continue;
            }
            if (choice === '3') {
                const def = saveLocalConfig(DEFAULT_LOCAL_CONFIG, { isDefault: true, customOpacity: false });
                printSettingsTable(def);
                console.log(t('allReset'));
                continue;
            }
            if (choice === '4') {
                uninstallStartupAndStopServer();
                continue;
            }
            if (choice === '5') {
                await updateNodeJsLts();
                continue;
            }
            console.log(t('menuInvalid'));
        }
    } finally {
        close();
    }
}

async function main() {
    setCliLang(loadLocalConfig().ui_language);
    if (doUninstall) {
        const ok = uninstallStartupAndStopServer();
        if (!ok) process.exitCode = 1;
        return;
    }
    if (doResetDefaults) {
        const def = saveLocalConfig(DEFAULT_LOCAL_CONFIG, { isDefault: true, customOpacity: false });
        printSettingsTable(def);
        return;
    }
    if (!hasCliAction && (process.stdin.isTTY || process.env.WE_FORCE_INTERACTIVE === '1')) {
        await runInteractiveMenu();
        return;
    }
    await ensureMediaAndStartServer({ skipCopy: noCopy });
}

function logSetupError(scope, err) {
    const raw = err && typeof err === 'object' && typeof err.message === 'string'
        ? err.message
        : String(err == null ? '' : err);
    const clean = raw
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[A-Za-z]:\\Users\\[^\\/\s]+/gi, '<USER_DIR>')
        .replace(/(token|key|secret)=[^&\s]+/gi, '$1=<REDACTED>')
        .trim()
        .slice(0, 240);
    const code = (err && typeof err === 'object' && err.code != null) ? String(err.code).slice(0, 32) : '';
    const line = `[${new Date().toISOString()}] [setup:${String(scope || 'cli').slice(0, 32)}]${code ? ` [${code}]` : ''} ${clean}`;
    console.error(line);
    try {
        const logPath = path.join(os.tmpdir(), 'songplayer_server_errors.log');
        if (fs.existsSync(logPath) && fs.statSync(logPath).size >= 128 * 1024) {
            const buf = fs.readFileSync(logPath);
            fs.writeFileSync(logPath, buf.subarray(Math.max(0, buf.length - 32 * 1024)));
        }
        fs.appendFileSync(logPath, line + '\n', 'utf8');
    } catch {}
}

if (require.main === module) {
    process.on('unhandledRejection', (reason) => {
        logSetupError('unhandledRejection', reason);
        process.exit(1);
    });
    process.on('uncaughtException', (err) => {
        logSetupError('uncaughtException', err);
        process.exit(1);
    });
    main().catch((err) => {
        logSetupError('main', err);
        process.exit(1);
    });
}

module.exports = {
    DEFAULT_LOCAL_CONFIG,
    CLI_I18N,
    setCliLang,
    getCliLang,
    t,
    weFloatsToHex,
    formatColorDisplay,
    formatLangDisplay,
    tryParseColorToWeFloats,
    inspectMediaStatus,
    copyMediaWithProgress,
    saveLocalConfig,
    loadLocalConfig,
    buildStartupShortcutSpec,
    buildHighPriorityTaskScript,
    getStartupMode,
    psSingleQuote
};
